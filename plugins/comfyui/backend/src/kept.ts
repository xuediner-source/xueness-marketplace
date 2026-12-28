/**
 * Lists that change all the time: read again when they are old, and kept on disk, so that the studio still knows the
 * last ones when a site does not answer.
 */
import type { Store } from "./store.ts";

/** `live`: the site said so within the time the list counts as new; otherwise it is what the site said last time. */
export interface Told<T> { value: T; at: number; live: boolean }
/** `tag`: the site's mark for this version, to ask "anything newer?" with. */
export interface Answer<T> { value: T; tag?: string }
interface Saved<T> { at: number; tag: string; value: T }

const PATIENCE_MS = 20_000, REST_MS = 60_000;

export class Kept<T> {
  private readonly store: Store;
  private readonly file: string;
  private readonly fresh: number;
  private readonly read: (signal: AbortSignal, tag: string) => Promise<Answer<T> | "same">;
  /** What was read from the disk has to pass this: an older version of the studio may have written it. */
  private readonly sound: (value: unknown) => value is T;
  private saved: Saved<T> | null | undefined;
  private asking: Promise<Told<T> | null> | null = null;
  private failedAt = 0;

  constructor(store: Store, name: string, hours: number, read: Kept<T>["read"], sound: Kept<T>["sound"]) {
    this.store = store; this.file = `known-${name}.json`; this.fresh = hours * 3_600_000; this.read = read; this.sound = sound;
  }

  private last(): Saved<T> | null {
    if (this.saved === undefined) {
      const raw = this.store.recall(this.file);
      this.saved = raw && typeof raw.at === "number" && raw.at <= Date.now() && this.sound(raw.value) ? { at: raw.at, tag: typeof raw.tag === "string" ? raw.tag : "", value: raw.value } : null;
    }
    return this.saved;
  }
  /** What was read last, without asking anybody. */
  known(): T | null { return this.last()?.value ?? null; }
  /** Null only when the site has never answered. `again`: ask now, however new the list is. */
  async get(again = false): Promise<Told<T> | null> {
    const last = this.last();
    if (last && !again && Date.now() - last.at < this.fresh) return { value: last.value, at: last.at, live: true };
    // A site that was away a moment ago is left in peace, and nobody waits for it again.
    if (!again && Date.now() - this.failedAt < REST_MS) return last && { value: last.value, at: last.at, live: false };
    this.asking ??= this.ask(last).finally(() => { this.asking = null; });
    return this.asking;
  }
  private async ask(last: Saved<T> | null): Promise<Told<T> | null> {
    try {
      const answer = await this.read(AbortSignal.timeout(PATIENCE_MS), last?.tag ?? ""), at = Date.now();
      const next = answer === "same" ? last && { ...last, at } : { at, tag: answer.tag ?? "", value: answer.value };
      if (!next) throw new Error("nothing to compare with");
      this.saved = next; this.failedAt = 0;
      try { this.store.note(this.file, { ...next }); } catch { /* a full disk only means asking again next time */ }
      return { value: next.value, at, live: true };
    } catch {
      this.failedAt = Date.now();
      return last && { value: last.value, at: last.at, live: false };
    }
  }
}
