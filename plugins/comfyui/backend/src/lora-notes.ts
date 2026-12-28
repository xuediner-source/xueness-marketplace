/** What the LoRA market keeps on disk: where each file came from, what was said about it, and what was turned down. */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { isSource, type LoraRecord } from "./lora-types.ts";
import type { Store, TextModel } from "./store.ts";
import { isDict, type Dict } from "./types.ts";

/** `root`: the loras folder the file is in, so a record survives switching to another ComfyUI and back. */
export interface Noted { root: string; record: LoraRecord; /** When the file was last written: another file under its name is not the one that was reviewed. */ mtime?: number }
interface Book { kept: Noted[]; rejected: string[]; /** Which text models turned a file down: asking the same one until it gives in is no second opinion. */ by: Record<string, string[]> }

const FILE = "loras.json", KEEP_REJECTED = 5000;
/** Counted up when the text model is told something else: it may then be asked about a file again that it turned down. */
const RULES = 2;
export const flat = (file: string): string => file.replaceAll("\\", "/");
export const sizeOf = (path: string): number | null => { try { return statSync(path).size; } catch { return null; } };
export const mtimeOf = (path: string): number | undefined => { try { return Math.round(statSync(path).mtimeMs); } catch { return undefined; } };
const idOf = (model: TextModel): string => JSON.stringify([model.providerId, model.model ?? null]);

function readNoted(value: unknown): Noted | null {
  if (!isDict(value) || !isDict(value.record) || typeof value.root !== "string") return null;
  const row = value.record as unknown as LoraRecord;
  const sound = typeof row.file === "string" && !row.file.split(/[\\/]/u).includes("..") && typeof row.name === "string" && typeof row.sha256 === "string" && Array.isArray(row.families) && Array.isArray(row.triggers) && isDict(row.licence) && ["reviewed", "signed", "unchecked", "own"].includes(row.trust) && (row.source === "local" || row.source === "own" || isSource(row.source));
  return sound ? { root: value.root, record: { ...row, base: typeof row.base === "string" ? row.base : "" }, ...(typeof value.mtime === "number" ? { mtime: value.mtime } : {}) } : null;
}
function readBook(raw: Dict | null): Book {
  return {
    kept: Array.isArray(raw?.records) ? raw.records.flatMap((row) => readNoted(row) ?? []) : [], rejected: Array.isArray(raw?.rejected) ? raw.rejected.filter((id): id is string => typeof id === "string") : [],
    by: raw?.rules === RULES && isDict(raw.by) ? Object.fromEntries(Object.entries(raw.by).flatMap(([id, who]) => Array.isArray(who) ? [[id, who.map(String)]] : [])) : {},
  };
}

export class LoraNotes {
  private readonly store: Store;
  private read: Book | null = null;
  constructor(store: Store) { this.store = store; }

  private book(): Book {
    if (!this.read) {
      const raw = this.store.recall(FILE);
      if (!raw) this.store.setAside(FILE);
      this.read = readBook(raw);
    }
    return this.read;
  }
  private save(): void { const { kept, rejected, by } = this.book(), left = rejected.slice(-KEEP_REJECTED), still = new Set(left); this.store.note(FILE, { rules: RULES, records: kept, rejected: left, by: Object.fromEntries(Object.entries(by).filter(([id]) => still.has(id))) }); }

  all(): readonly Noted[] { return this.book().kept; }
  find(roots: readonly string[], file: string): Noted | undefined { return this.book().kept.find((row) => roots.includes(row.root) && flat(row.record.file) === flat(file)); }
  /** Whichever ComfyUI it was put into; the latest note counts. */
  recordOf(file: string): LoraRecord | null { return this.book().kept.findLast((row) => flat(row.record.file) === flat(file))?.record ?? null; }
  /** Our record of a file, unless something else lies under its name now. */
  known(roots: readonly string[], file: string): LoraRecord | null {
    const row = this.find(roots, file);
    if (!row) return null;
    const path = join(row.root, row.record.file), mtime = mtimeOf(path);
    return [null, row.record.bytes].includes(sizeOf(path)) && (row.mtime === undefined || mtime === undefined || mtime === row.mtime) ? { ...row.record, file } : null;
  }
  keep(noted: Noted): void {
    const book = this.book();
    book.kept = [...book.kept.filter((row) => row.root !== noted.root || flat(row.record.file) !== flat(noted.record.file)), { ...noted, mtime: mtimeOf(join(noted.root, noted.record.file)) }];
    this.save();
  }
  drop(noted: Noted): void { const book = this.book(); book.kept = book.kept.filter((row) => row !== noted); this.save(); }
  /** Forgets files that are gone. A folder that is away, such as on another drive, takes nothing with it. */
  tidy(): void {
    const book = this.book(), left = book.kept.filter((row) => !existsSync(row.root) || existsSync(join(row.root, row.record.file)));
    if (left.length !== book.kept.length) { book.kept = left; this.save(); }
  }

  /** A model's no holds for the file everywhere; a rule's stop only for the model it was checked against. */
  standing(ids: readonly string[], target: string): boolean { const { rejected } = this.book(); return ids.some((id) => rejected.includes(id) || rejected.includes(`${id}|${target}`)); }
  reject(ids: readonly string[], target: string | null, who: TextModel | null = null): void {
    const book = this.book(), rows = ids.map((id) => target === null ? id : `${id}|${target}`);
    if (who) for (const id of ids) book.by[id] = [...new Set([...(book.by[id] ?? []), idOf(who)])];
    // One that is installed already loses its good name as well.
    if (who) book.kept = book.kept.map((row) => ids.includes(row.record.sha256) || row.record.key !== null && ids.includes(row.record.key) ? { ...row, record: { ...row.record, trust: "unchecked", review: null, signed: null } } : row);
    book.rejected = [...book.rejected.filter((id) => !rows.includes(id)), ...rows];
    this.save();
  }
  /** Forget every remembered rejection for these ids (used when a file passes malware-only review). */
  clearRejections(ids: readonly string[]): void {
    const book = this.book(), keep = (entry: string): boolean => !ids.some((id) => entry === id || entry.startsWith(`${id}|`)), left = book.rejected.filter(keep);
    const by = Object.fromEntries(Object.entries(book.by).filter(([id]) => !ids.includes(id)));
    book.rejected = left; book.by = by; this.save();
  }
  forgive(ids: readonly string[], target: string): void {
    const book = this.book(), left = book.rejected.filter((id) => !ids.some((own) => id === own || id === `${own}|${target}`));
    if (left.length !== book.rejected.length) { book.rejected = left; for (const id of ids) delete book.by[id]; this.save(); }
  }
  refusedBy(ids: readonly string[]): TextModel[] {
    const { by } = this.book();
    return [...new Set(ids.flatMap((id) => by[id] ?? []))].flatMap((row) => { try { const [providerId, model] = JSON.parse(row) as [string, string | null]; return [{ providerId, model }]; } catch { return []; } });
  }
  hasRefused(ids: readonly string[], who: TextModel): boolean { const { by } = this.book(); return ids.some((id) => by[id]?.includes(idOf(who))); }
}
