/** The files Ensemble keeps: one for bots, routines and what happened, one per bot for what it remembers. */
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AREAS, type Bot, EnsembleError, FIRST_RIGHTS, isDict, LEVELS, type Memory, type Rights, type Routine, type State } from "./types.ts";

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
/** The file, or its previous copy when it is damaged, or null. */
export function readJson(path: string): unknown {
  for (const file of [path, `${path}.last`]) {
    try { const info = lstatSync(file); if (!info.isFile() || info.size > MAX_BYTES) continue; return JSON.parse(readFileSync(file, "utf8")); } catch { /* the next one */ }
  }
  return null;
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
  readonly directory: string;
  readonly state: State;
  private readonly memories = new Map<string, Memory[]>();
  constructor(stateDir: string) {
    this.directory = join(stateDir, "ensemble");
    const read = readJson(join(this.directory, "state.json")), saved = isDict(read) ? read : {};
    const bots = rows<Bot>(saved.bots, (row) => ID.test(String(row.id)) && typeof row.name === "string" && typeof row.instructions === "string" && isDict(row.look));
    for (const bot of bots) { bot.rights = wholeRights(bot.rights); bot.skills = Array.isArray(bot.skills) ? bot.skills.filter(isDict) as never : []; bot.servers = Array.isArray(bot.servers) ? bot.servers.filter((id) => typeof id === "string") : null; bot.home = typeof bot.home === "string" ? bot.home : null; bot.main = typeof bot.main === "string" ? bot.main : null; bot.last = isDict(bot.last) && typeof bot.last.text === "string" ? bot.last : null; }
    const known = new Set(bots.map((bot) => bot.id));
    this.state = {
      version: 1, bots,
      routines: rows<Routine>(saved.routines, (row) => known.has(String(row.botId)) && typeof row.cron === "string" && typeof row.instruction === "string" && Array.isArray(row.runs)),
      talks: rows(saved.talks, (row) => ID.test(String(row.id)) && typeof row.botId === "string"),
      events: rows(saved.events, (row) => typeof row.at === "number" && typeof row.botId === "string"),
    };
  }
  save(): void { writeJson(join(this.directory, "state.json"), this.state); }
  bot(id: unknown): Bot {
    const found = this.state.bots.find((bot) => bot.id === id);
    if (!found) throw new EnsembleError(404, "no_bot", "没有这个机器人，可能已经删掉了。", "There is no such bot; it may have been deleted.");
    return found;
  }
  private memoryFile(botId: string): string { return join(this.directory, "memory", `${botId}.json`); }
  memory(botId: string): Memory[] {
    let list = this.memories.get(botId);
    if (!list) { list = rows<Memory>(readJson(this.memoryFile(botId)), (row) => typeof row.text === "string"); this.memories.set(botId, list); }
    return list;
  }
  saveMemory(botId: string): void { writeJson(this.memoryFile(botId), this.memory(botId)); }
  forgetBot(botId: string): void { this.memories.delete(botId); for (const file of [this.memoryFile(botId), `${this.memoryFile(botId)}.last`]) rmSync(file, { force: true }); }
}
