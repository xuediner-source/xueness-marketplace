/** The files Ensemble keeps: one for bots, routines and what happened, one per bot for what it remembers. */
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AREAS, type Bot, EnsembleError, FIRST_RIGHTS, isDict, LEVELS, type Lost, type Memory, type Rights, type Routine, type Skill, type State } from "./types.ts";

export const newId = (): string => randomBytes(16).toString("hex");
export const ID = /^[0-9a-f]{32}$/;
const MAX_BYTES = 24_000_000;

/** Whole or not at all: a neighbouring file that then takes the name. The previous one stays beside it. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.${process.pid}.tmp`;
  writeFileSync(next, JSON.stringify(value), { mode: 0o600 });
  try { if (existsSync(path)) copyFileSync(path, `${path}.last`); } catch { /* the copy is a convenience */ }
  // Windows refuses for a moment while a scanner has the file open.
  for (let tries = 0; ; tries += 1) {
    try { renameSync(next, path); return; } catch (error) { if (tries >= 4 || !["EPERM", "EACCES", "EBUSY"].includes(String((error as NodeJS.ErrnoException).code))) { rmSync(next, { force: true }); throw error; } }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (tries + 1));
  }
}
/** The file, or its previous copy when it is damaged, or null. A damaged one is put aside and told about, never just written over. */
export function readJson(path: string, damaged: (file: string, kept: string, saved: boolean) => void = () => undefined): unknown {
  let bad: string | null = null;
  for (const file of [path, `${path}.last`]) {
    try {
      const info = lstatSync(file); if (!info.isFile() || info.size > MAX_BYTES) continue;
      const value: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (bad) damaged(path, bad, true);
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || bad) continue;
      bad = `${path}.broken`; try { copyFileSync(file, bad); } catch { /* it cannot even be copied */ }
    }
  }
  if (bad) damaged(path, bad, false);
  return null;
}
/** A skill's short name from its title, in its own script: 核对账单, check-it. */
export const slugOf = (title: string): string => [...title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "")].slice(0, 24).join("").replace(/-+$/, "");
/** Short names given before 1.1 to titles without Latin letters said nothing: skill-3fa9c1. */
function readable(skills: Skill[]): Skill[] {
  for (const skill of skills) if (/^skill-[0-9a-f]{6}$/.test(skill.slug)) { const better = slugOf(skill.title); if (better && !skills.some((row) => row.slug === better)) skill.slug = better; }
  return skills;
}

/** Of several Xueness processes on the same data, one looks after the routines; when it is gone for a minute, another does. */
export class Lease {
  private readonly path: string;
  private readonly id = newId();
  constructor(directory: string) { this.path = join(directory, "routines.lock"); }
  private holder(): { id: string; at: number } | null { try { const read: unknown = JSON.parse(readFileSync(this.path, "utf8")); return isDict(read) && typeof read.id === "string" && typeof read.at === "number" ? read as { id: string; at: number } : null; } catch { return null; } }
  hold(): boolean {
    const now = Date.now(), held = this.holder();
    if (held && held.id !== this.id && Math.abs(now - held.at) < 60_000) return false;
    try { mkdirSync(dirname(this.path), { recursive: true }); writeFileSync(this.path, JSON.stringify({ id: this.id, at: now })); } catch { return false; }
    return this.holder()?.id === this.id;
  }
  release(): void { if (this.holder()?.id === this.id) rmSync(this.path, { force: true }); }
}

const rows = <T>(value: unknown, whole: (row: Record<string, unknown>) => boolean): T[] => Array.isArray(value) ? value.filter((row) => isDict(row) && typeof row.id === "string" && whole(row)) as T[] : [];
export function wholeRights(value: unknown): Rights {
  const given = isDict(value) ? value : {}, out = { ...FIRST_RIGHTS };
  for (const area of AREAS) if (LEVELS[area].includes(given[area] as never)) out[area] = given[area] as Rights[typeof area];
  return out;
}

export class Store {
  /** What could not be read at this start. Kept in full in `lost.json` until the person has seen it. */
  lost: Lost[] = [];
  readonly directory: string;
  readonly state: State;
  private readonly memories = new Map<string, Memory[]>();
  constructor(stateDir: string) {
    this.directory = join(stateDir, "ensemble");
    const earlier = readJson(this.lostFile), read = readJson(join(this.directory, "state.json"), (_file, kept, back) => this.lose("file", 1, kept, back)), saved = isDict(read) ? read : {};
    this.lost.unshift(...rows<Lost>(isDict(earlier) ? earlier.seen : null, (row) => typeof row.kind === "string" && typeof row.count === "number"));
    const bots = this.whole<Bot>("bots", saved.bots, (row) => ID.test(String(row.id)) && typeof row.name === "string" && typeof row.instructions === "string" && isDict(row.look));
    for (const bot of bots) { bot.rights = wholeRights(bot.rights); bot.geodesic = bot.geodesic === true; bot.skills = readable(Array.isArray(bot.skills) ? (bot.skills as unknown[]).filter((row) => isDict(row) && typeof row.slug === "string" && typeof row.title === "string") as never : []); bot.servers = Array.isArray(bot.servers) ? bot.servers.filter((id) => typeof id === "string") : null; bot.home = typeof bot.home === "string" ? bot.home : null; bot.main = typeof bot.main === "string" ? bot.main : null; bot.last = isDict(bot.last) && typeof bot.last.text === "string" ? bot.last : null; }
    const known = new Set(bots.map((bot) => bot.id));
    this.state = {
      version: 1, bots,
      routines: this.whole<Routine>("routines", saved.routines, (row) => known.has(String(row.botId)) && typeof row.cron === "string" && typeof row.instruction === "string" && Array.isArray(row.runs)),
      talks: this.whole("talks", saved.talks, (row) => ID.test(String(row.id)) && typeof row.botId === "string"),
      events: rows(saved.events, (row) => typeof row.at === "number" && typeof row.botId === "string"),
    };
  }
  private get lostFile(): string { return join(this.directory, "lost.json"); }
  private lose(kind: Lost["kind"], count: number, file: string, saved: boolean): void { this.lost.push({ id: newId().slice(0, 12), kind, count, file, saved, at: Math.floor(Date.now() / 1000) }); }
  /** The rows that are whole. The others are written down as they were, with the number of them for the person. */
  private whole<T>(kind: Lost["kind"], value: unknown, fits: (row: Record<string, unknown>) => boolean): T[] {
    const good = rows<T>(value, fits), odd = (Array.isArray(value) ? value : []).filter((row) => !good.includes(row as T));
    if (!odd.length) return good;
    // An earlier copy of the file may bring back what was told about before.
    const old = readJson(this.lostFile), had = isDict(old) && Array.isArray(old.rows) ? old.rows : [], known = new Set(had.filter(isDict).map((entry) => JSON.stringify(entry.row))), bad = odd.filter((row) => !known.has(JSON.stringify(row)));
    if (!bad.length) return good;
    this.lose(kind, bad.length, this.lostFile, true);
    try { writeJson(this.lostFile, { seen: this.lost, rows: [...had, ...bad.map((row) => ({ kind, at: Date.now(), row }))].slice(-2000) }); } catch { /* told about all the same */ }
    return good;
  }
  /** The person has read it; the rows stay in the file. */
  seen(): void { this.lost = []; const old = readJson(this.lostFile); if (isDict(old)) writeJson(this.lostFile, { ...old, seen: [] }); }
  save(): void { writeJson(join(this.directory, "state.json"), this.state); }
  bot(id: unknown): Bot {
    const found = this.state.bots.find((bot) => bot.id === id);
    if (!found) throw new EnsembleError(404, "no_bot", "没有这个机器人，可能已经删掉了。", "There is no such bot; it may have been deleted.");
    return found;
  }
  private memoryFile(botId: string): string { return join(this.directory, "memory", `${botId}.json`); }
  memory(botId: string): Memory[] {
    let list = this.memories.get(botId);
    if (!list) { list = this.whole<Memory>("memories", readJson(this.memoryFile(botId), (_file, kept, back) => this.lose("file", 1, kept, back)), (row) => typeof row.text === "string"); this.memories.set(botId, list); }
    return list;
  }
  saveMemory(botId: string): void { writeJson(this.memoryFile(botId), this.memory(botId)); }
  forgetBot(botId: string): void { this.memories.delete(botId); for (const file of [this.memoryFile(botId), `${this.memoryFile(botId)}.last`]) rmSync(file, { force: true }); }
}
