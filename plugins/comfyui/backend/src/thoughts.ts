/**
 * What the text model is asked, and what it thinks and answers meanwhile. The service owns every such piece of work:
 * the page that asked for it may be left, reloaded or closed, and what came out is there when somebody looks again.
 *
 * Whatever the studio asks a text model inside `begin` belongs to that piece of work without being told so, however
 * deep in the code the question is asked. So there is no place that thinks unseen, and none that can not be stopped.
 */
import type { Job } from "./store.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Store } from "./store.ts";
import { ComfyError, isDict, text, type Dict, type Text } from "./types.ts";

export const KINDS = ["plan", "edit", "repair", "reverse", "review", "caption"] as const;
export type ThoughtKind = typeof KINDS[number];
export const isKind = (value: unknown): value is ThoughtKind => (KINDS as readonly unknown[]).includes(value);

/** What a host that can do it reports while the model still writes. An older one ignores it and only gives the answer. */
export interface Watch { signal: AbortSignal; onThinking(piece: string): void; onText(piece: string): void }
/** One question and its answer; a piece of work may need several. */
export interface Turn { about: Text; startedAt: number; endedAt: number | null; thinking: string; answer: string }
export interface Picture { mime: string; data: string }
interface Kept {
  id: string; kind: ThoughtKind;
  /** The place that asked; a new question from there takes the place of the old one. */
  slot: string;
  title: string; state: "running" | "done" | "failed" | "stopped"; startedAt: number; endedAt: number | null; model: string;
  turns: Turn[];
  /** What was asked for, to put it back into a form. Pictures and workflows are left out. */
  ask: Dict;
  result: unknown; error: Dict | null;
  /** Its result has not been used or put away yet. */
  open: boolean;
}
interface Thought extends Kept { abort: AbortController; /** Only in memory, never on the disk. */ picture: Picture | null; rev: number }

const KEEP = 24, CAPTIONS = 4, MOST = 60_000, WAIT_MS = 25_000, COALESCE_MS = 140, FILE = "thoughts.json";
export const stopped = (): ComfyError => new ComfyError(409, "stopped", "已经停下", "Stopped");
export const isStopped = (error: unknown): boolean => error instanceof ComfyError && error.code === "stopped";
const interrupted = (): ComfyError => new ComfyError(503, "interrupted", "Xueness 中途重新启动过，这一次没有想完", "Xueness was restarted meanwhile, so this one was not finished");
const failure = (error: unknown): Dict => { const why = error instanceof Error ? error.message.slice(0, 300) : String(error); return (error instanceof ComfyError ? error : new ComfyError(500, "failed", `没有做成：${why}`, `It did not work out: ${why}`)).reply()[1]; };
const slim = (ask: Dict): Dict => Object.fromEntries(Object.entries(ask).filter(([key]) => !["picture", "graph"].includes(key)));
const readKept = (value: unknown): Kept | null => isDict(value) && typeof value.id === "string" && isKind(value.kind) && Array.isArray(value.turns) && value.turns.every((row) => isDict(row) && typeof row.thinking === "string" && typeof row.answer === "string") ? value as unknown as Kept : null;

export class Thoughts {
  private readonly store: Store;
  private readonly changed: () => void;
  private readonly scope = new AsyncLocalStorage<Thought>();
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private rowsCache: Thought[] | null = null;

  constructor(store: Store, changed: () => void) { this.store = store; this.changed = changed; }

  private get rows(): Thought[] {
    if (!this.rowsCache) {
      const raw = this.store.recall(FILE), kept = raw && Array.isArray(raw.rows) ? raw.rows.flatMap((row) => readKept(row) ?? []) : [];
      this.rowsCache = kept.map((row) => ({ ...row, ...(row.state === "running" ? { state: "failed" as const, endedAt: row.startedAt, error: failure(interrupted()) } : {}), abort: new AbortController(), picture: null, rev: 1 }));
    }
    return this.rowsCache;
  }
  private save(): void {
    const rows = this.rows.map(({ abort: _abort, picture: _picture, rev: _rev, ...row }) => row);
    try { this.store.note(FILE, { rows }); } catch { /* a full disk only costs the record */ }
  }
  private need(id: string): Thought { const found = this.rows.find((row) => row.id === id); if (!found) throw new ComfyError(404, "unknown_thought", "找不到这次思考的记录", "There is no record of this one"); return found; }

  /** Starts a piece of work and comes back at once. What the same place asked before is stopped. */
  begin(what: { kind: ThoughtKind; slot: string; title: string; ask: Dict; picture?: Picture | null }, work: () => Promise<unknown>): Thought {
    for (const row of this.rows) if (row.slot === what.slot) { if (row.state === "running") this.stop(row.id); row.open = false; }
    const thought: Thought = { id: randomUUID(), kind: what.kind, slot: what.slot, title: what.title, state: "running", startedAt: Date.now(), endedAt: null, model: "", turns: [], ask: slim(what.ask), result: null, error: null, open: true, abort: new AbortController(), picture: what.picture ?? null, rev: 1 };
    this.rows.unshift(thought);
    // A collection has a caption for every picture; those must not push out what somebody still wants to read.
    if (what.kind === "caption") for (const old of this.rows.filter((row) => row.kind === "caption" && row.state !== "running").slice(CAPTIONS)) this.rows.splice(this.rows.indexOf(old), 1);
    while (this.rows.length > KEEP) { const used = this.rows.findLastIndex((row) => row.state !== "running" && !row.open), old = used >= 0 ? used : this.rows.findLastIndex((row) => row.state !== "running"); if (old < 0) break; this.rows.splice(old, 1); }
    this.save(); this.changed();
    const end = (state: Kept["state"], patch: Partial<Kept>): void => {
      if (thought.state !== "running") return;
      Object.assign(thought, patch, { state, endedAt: Date.now() });
      this.save(); this.touch(thought, true); this.changed();
    };
    void this.scope.run(thought, async () => { try { end("done", { result: await work() ?? null }); } catch (error) { end("failed", { error: failure(error) }); } });
    return thought;
  }
  stop(id: string): void {
    const thought = this.need(id);
    if (thought.state !== "running") return;
    Object.assign(thought, { state: "stopped", endedAt: Date.now() });
    thought.abort.abort(stopped());
    this.save(); this.touch(thought, true); this.changed();
  }
  /** Its result was used or put away: nobody is reminded of it any more, but it can still be read. */
  settle(id: string): void { const thought = this.need(id); if (!thought.open) return; thought.open = false; this.save(); this.changed(); }
  forget(id: string): void { this.stop(id); this.rows.splice(this.rows.indexOf(this.need(id)), 1); this.save(); this.changed(); }
  close(): void { for (const row of this.rowsCache ?? []) if (row.state === "running") { Object.assign(row, { state: "failed", endedAt: Date.now(), error: failure(interrupted()) }); row.abort.abort(stopped()); } if (this.rowsCache) this.save(); for (const timer of this.timers.values()) clearTimeout(timer); for (const id of this.waiters.keys()) this.wake(id); }

  /** Who wrote it and how long it took, for what is made of it. Without an id: the work this is asked from. */
  credit(id: string): Job["wrote"] | null {
    const row = id ? this.rows.find((item) => item.id === id) : this.scope.getStore();
    const made = row && isDict(row.result) && isDict(row.result.plan) && Array.isArray(row.result.plan.decided) ? row.result.plan.decided.slice(0, 12) as NonNullable<Job["wrote"]>["did"] : null;
    return row && row.model ? { thought: row.id, model: row.model, ms: (row.endedAt ?? Date.now()) - row.startedAt, ...(made?.length ? { did: made } : {}) } : null;
  }

  /** Whether the work in progress was called off; long steps that ask no text model look here. */
  get signal(): AbortSignal | null { return this.scope.getStore()?.abort.signal ?? null; }

  /** One question to the text model. Outside of any piece of work it is simply asked. */
  async question(about: Text, model: string, ask: (watch?: Watch) => Promise<string | null>): Promise<string | null> {
    const thought = this.scope.getStore();
    if (!thought) return ask();
    const { signal } = thought.abort;
    if (signal.aborted) throw stopped();
    const turn: Turn = { about, startedAt: Date.now(), endedAt: null, thinking: "", answer: "" };
    thought.turns.push(turn); thought.model = model; this.touch(thought);
    const add = (key: "thinking" | "answer", piece: string): void => { if (typeof piece !== "string" || !piece || signal.aborted || turn[key].length >= MOST) return; turn[key] = (turn[key] + piece).slice(0, MOST); this.touch(thought); };
    let leave = (): void => undefined;
    try {
      // A host that knows nothing of stopping goes on by itself; nobody waits for it.
      const answer = await Promise.race([ask({ signal, onThinking: (piece) => add("thinking", piece), onText: (piece) => add("answer", piece) }), new Promise<never>((_done, fail) => { leave = () => { fail(stopped()); }; signal.addEventListener("abort", leave, { once: true }); })]);
      if (answer !== null && !turn.answer) {
        const [, inside = "", rest = answer] = /^\s*<think(?:ing)?>([\s\S]*?)<\/think(?:ing)?>([\s\S]*)$/iu.exec(answer) ?? [];
        if (!turn.thinking) add("thinking", inside.trim());
        add("answer", rest.trim());
      }
      return answer;
    } catch (error) { if (signal.aborted) throw stopped(); throw error; }
    finally { signal.removeEventListener("abort", leave); turn.endedAt = Date.now(); this.touch(thought); }
  }

  // -- looking on ---------------------------------------------------------------------------------------------
  private wake(id: string): void { for (const wake of [...this.waiters.get(id) ?? []]) wake(); }
  private touch(thought: Thought, now = false): void {
    thought.rev += 1;
    if (now) { clearTimeout(this.timers.get(thought.id)); this.timers.delete(thought.id); this.wake(thought.id); return; }
    if (this.timers.has(thought.id) || !this.waiters.get(thought.id)?.size) return;
    const timer = setTimeout(() => { this.timers.delete(thought.id); this.wake(thought.id); }, COALESCE_MS);
    timer.unref(); this.timers.set(thought.id, timer);
  }
  private short(row: Thought): Dict {
    const last = row.turns.at(-1);
    return { id: row.id, kind: row.kind, slot: row.slot, title: row.title, state: row.state, startedAt: row.startedAt, endedAt: row.endedAt, model: row.model, open: row.open, turns: row.turns.length, about: last?.about ?? null, picture: row.picture !== null, error: row.error };
  }
  /** Everything for the lists; the words themselves are asked for one by one. */
  view(): Dict[] { return this.rows.map((row) => this.short(row)); }
  picture(id: string): Picture { const { picture } = this.need(id); if (!picture) throw new ComfyError(404, "no_picture", "这张图片没有留下来", "The picture was not kept"); return picture; }

  /**
   * The words after what was already `seen` (turn, thinking and answer lengths). With nothing new it answers when there
   * is, when the work ends, or after a while.
   */
  async follow(id: string, seen: string, wait: boolean, signal?: AbortSignal): Promise<Dict> {
    const thought = this.need(id), [turn = 0, thinking = 0, answer = 0] = seen.split(".").map((part) => Math.max(0, Number.parseInt(part, 10) || 0));
    const fresh = (): boolean => thought.state !== "running" || thought.turns.length > turn + 1 || (thought.turns[turn]?.thinking.length ?? 0) > thinking || (thought.turns[turn]?.answer.length ?? 0) > answer;
    if (wait && !fresh()) await new Promise<void>((done) => {
      const all = this.waiters.get(id) ?? new Set(), finish = (): void => { clearTimeout(timer); all.delete(finish); if (!all.size) this.waiters.delete(id); signal?.removeEventListener("abort", finish); done(); };
      const timer = setTimeout(finish, WAIT_MS);
      all.add(finish); this.waiters.set(id, all); signal?.addEventListener("abort", finish, { once: true });
    });
    const rows = thought.turns.slice(turn).map((row, index) => { const from = index === 0 ? [thinking, answer] as const : [0, 0] as const; return { at: turn + index, about: row.about, startedAt: row.startedAt, endedAt: row.endedAt, thinkingFrom: from[0], thinking: row.thinking.slice(from[0]), answerFrom: from[1], answer: row.answer.slice(from[1]) }; });
    const at = Math.max(0, thought.turns.length - 1), last = thought.turns[at];
    return { thought: this.short(thought), turns: rows, seen: `${at}.${last?.thinking.length ?? 0}.${last?.answer.length ?? 0}`, ask: thought.ask, ...(thought.state === "running" ? {} : { result: thought.result }) };
  }
}

/** What a question is about when nobody says it better. */
export const ASKING = text("想一想", "Thinking it over");
