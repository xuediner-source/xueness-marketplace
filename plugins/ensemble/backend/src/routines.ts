/**
 * Work on a schedule. A routine belongs to one bot and runs in its conversations, where anything Xueness asks about waits
 * for the person. Limits as in OpenBot: no closer than 15 minutes, twenty switched on, off after ten failures in a row.
 */
import { firingText, isNothing } from "./prompt.ts";
import { Lease, newId, type Store } from "./store.ts";
import { type Bot, EnsembleError, type EventKind, type HostPorts, isDict, type Routine, type RoutineRun, type RunEnd, type RunState } from "./types.ts";

export const LEAST_SECONDS = 900, MOST_ON = 20, MOST_KEPT = 60, MOST_FAILURES = 10, MOST_RUNS = 40, AT_ONCE = 2;
/** A run missed while Xueness was closed is made up for within this time; after it, the next one is soon enough. */
export const LATE_SECONDS = 12 * 3600;
/** While the person talks with the bot, its routine waits this long for the conversation before it takes one of its own. */
const POLITE_SECONDS = 1800;
const TICK_MS = 15_000, SHOWN = 1500;

const wrong = (code: string, zh: string, en: string): EnsembleError => new EnsembleError(400, code, zh, en);
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export interface RoutineParts { store: Store; host: HostPorts; folderOf(bot: Bot): string; now(): number; changed(): void; note(botId: string, kind: EventKind, text: string, talk: string | null, state?: RunState): void }
export class Routines {
  /** Conversations a routine is working in right now. */
  readonly firing = new Map<string, Routine>();
  private readonly busy = new Set<string>();
  private readonly parts: RoutineParts;
  private timer: NodeJS.Timeout | null = null;
  private readonly lease: Lease;
  constructor(parts: RoutineParts) {
    this.parts = parts; this.lease = new Lease(parts.store.directory);
    // What was under way when Xueness closed did not end.
    for (const routine of parts.store.state.routines) for (const run of routine.runs) if (run.state === "running") { run.state = "stopped"; run.endedAt = parts.now(); }
  }
  start(on: () => boolean): void {
    this.timer = setInterval(() => { if (on()) this.tick(); }, TICK_MS); this.timer.unref();
    setTimeout(() => { if (on() && this.timer) this.tick(); }, 3000).unref();
  }
  close(): void { if (this.timer) clearInterval(this.timer); this.timer = null; this.lease.release(); }

  private next(cron: string, zone: string, after: number): number {
    try { return this.parts.host.nextRun(cron, zone, after); }
    catch { throw wrong("bad_schedule", "这个时间看不懂。用五段的 cron，比如 30 8 * * 1-5，和像 Asia/Singapore 这样的时区。", "That schedule is not valid. Use five cron fields, such as 30 8 * * 1-5, and a time zone such as Asia/Singapore."); }
  }
  /** Checks a schedule by its next runs, and answers when the first is. */
  private schedule(cron: string, zone: string): number {
    const first = this.next(cron, zone, this.parts.now());
    for (let at = first, count = 0; count < 24; count += 1) {
      const then = this.next(cron, zone, at);
      if (then - at < LEAST_SECONDS - 1) throw wrong("too_often", "最快每 15 分钟一次。", "Every 15 minutes is as often as a routine can run.");
      at = then;
    }
    return first;
  }
  find(id: unknown, botId?: string): Routine {
    const found = this.parts.store.state.routines.find((row) => row.id === id && (!botId || row.botId === botId));
    if (!found) throw new EnsembleError(404, "no_routine", "没有这个定时任务。", "There is no such routine.");
    return found;
  }
  save(input: unknown, by: Routine["createdBy"], botId?: string): Routine {
    const { store } = this.parts, data = isDict(input) ? input : {}, old = data.id === undefined ? null : this.find(data.id, botId), bot = store.bot(botId ?? old?.botId ?? data.botId);
    const instruction = data.instruction === undefined && old ? old.instruction : text(data.instruction), cron = data.cron === undefined && old ? old.cron : text(data.cron).replace(/\s+/g, " "), timeZone = text(data.timeZone) || old?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const title = text(data.title) || old?.title || [...instruction.split("\n")[0]!].slice(0, 30).join(""), enabled = typeof data.enabled === "boolean" ? data.enabled : old?.enabled ?? true;
    if (!instruction) throw wrong("empty", "写下到时间要做什么。", "Write what to do when the time comes.");
    if (instruction.length > 6000) throw wrong("too_long", "要做的事最多 6000 个字符。", "Keep what to do to 6,000 characters.");
    if ([...title].length > 100) throw wrong("long_title", "名字最多 100 个字。", "Keep the name to 100 characters.");
    const nextAt = this.schedule(cron, timeZone);
    if (enabled && !old?.enabled && store.state.routines.filter((row) => row.enabled).length >= MOST_ON) throw new EnsembleError(409, "too_many", `最多同时开着 ${MOST_ON} 个定时任务，先关掉一个。`, `At most ${MOST_ON} routines can be on; switch one off first.`);
    if (!old && store.state.routines.length >= MOST_KEPT) throw new EnsembleError(409, "too_many", `最多保存 ${MOST_KEPT} 个定时任务，先删掉一个。`, `At most ${MOST_KEPT} routines are kept; delete one first.`);
    const keep = data.keep === "new" || data.keep === "same" ? data.keep : old?.keep ?? "same", quiet = typeof data.quiet === "boolean" ? data.quiet : old?.quiet ?? false;
    const routine: Routine = old ?? { id: newId().slice(0, 12), botId: bot.id, title, instruction, cron, timeZone, enabled, keep, quiet, talk: null, nextAt, failures: 0, runs: [], createdBy: by, createdAt: this.parts.now() };
    if (old) Object.assign(old, { title, instruction, cron, timeZone, enabled, keep, quiet, nextAt, ...(enabled && !old.enabled ? { failures: 0 } : {}) }); else store.state.routines.push(routine);
    store.save(); this.parts.changed();
    return routine;
  }
  remove(id: unknown, botId?: string): Routine {
    const { store } = this.parts, routine = this.find(id, botId);
    store.state.routines = store.state.routines.filter((row) => row !== routine); store.save(); this.parts.changed();
    return routine;
  }

  tick(): void {
    const { store, host } = this.parts, now = this.parts.now();
    if (!host.canRun || !store.state.routines.some((row) => row.enabled) || !this.lease.hold()) return;
    for (const routine of store.state.routines) {
      if (!routine.enabled || routine.nextAt === null || routine.nextAt > now) continue;
      const bot = store.state.bots.find((row) => row.id === routine.botId);
      if (!bot) continue;
      const late = now - routine.nextAt;
      const forward = (state?: RunState): void => { try { routine.nextAt = this.next(routine.cron, routine.timeZone, now); } catch { routine.enabled = false; routine.nextAt = null; } if (state) this.record(routine, { id: newId().slice(0, 12), at: now, endedAt: now, talk: null, state, text: "", byHand: false }); store.save(); this.parts.changed(); };
      if (bot.paused) { forward(); continue; }
      if (late > LATE_SECONDS) { forward("missed"); continue; }
      if (this.busy.has(routine.id)) { forward(routine.runs.at(-1)?.state === "skipped" ? undefined : "skipped"); continue; }
      if (routine.keep === "same" && bot.main && host.busy(bot.main) && late < POLITE_SECONDS) continue;
      // One that waits for the person holds up only itself.
      if (this.busy.size - [...this.firing.keys()].filter((talk) => host.waits(talk)).length >= AT_ONCE) return; // Still due at the next look.
      forward(); void this.fire(routine, bot, false);
    }
  }
  private record(routine: Routine, run: RoutineRun): void { routine.runs.push(run); if (routine.runs.length > MOST_RUNS) routine.runs.splice(0, routine.runs.length - MOST_RUNS); }

  /** Runs one now; the promise ends with the run. */
  async fire(routine: Routine, bot: Bot, byHand: boolean): Promise<void> {
    const { store, host } = this.parts;
    if (this.busy.has(routine.id)) throw new EnsembleError(409, "running", "它正在跑，等这一次结束。", "It is running; wait for this run to end.");
    if (!host.canRun) throw new EnsembleError(409, "no_model", "这里还不能调用模型。先添加一个模型。", "No model can be called here yet. Add one first.");
    this.busy.add(routine.id);
    const run: RoutineRun = { id: newId().slice(0, 12), at: this.parts.now(), endedAt: null, talk: null, state: "running", text: "", byHand }; this.record(routine, run); store.save(); this.parts.changed();
    let end: RunEnd;
    try {
      const words = firingText(routine), old = routine.keep === "same" ? bot.main : null;
      let talk = old && !host.busy(old) && await host.send(old, words) ? old : null;
      if (!talk) {
        talk = await host.create({ botId: bot.id, text: words, root: this.parts.folderOf(bot), title: routine.title, model: bot.model });
        store.state.talks.push({ id: talk, botId: bot.id, routineId: routine.id, from: null, at: this.parts.now() });
        if (routine.keep === "same" && !bot.main) bot.main = talk;
      }
      routine.talk = talk; run.talk = talk; this.firing.set(talk, routine); store.save(); this.parts.changed();
      end = await host.run(talk, { rights: bot.rights, model: bot.model });
    } catch (error) { end = { state: "failed", text: error instanceof Error ? error.message : String(error) }; }
    finally { if (run.talk) this.firing.delete(run.talk); this.busy.delete(routine.id); }
    this.settle(routine, run, end);
  }
  private settle(routine: Routine, run: RoutineRun, end: RunEnd): void {
    const { store } = this.parts, nothing = end.state === "done" && routine.quiet && isNothing(end.text);
    run.state = nothing ? "quiet" : end.state; run.text = nothing ? "" : [...end.text.trim()].slice(0, SHOWN).join(""); run.endedAt = this.parts.now();
    if (end.state === "failed") routine.failures += 1; else if (end.state === "done") routine.failures = 0;
    if (!nothing) this.parts.note(routine.botId, "routine", routine.title, run.talk, run.state);
    if (routine.failures >= MOST_FAILURES && routine.enabled) { routine.enabled = false; this.parts.note(routine.botId, "routine-off", routine.title, run.talk); }
    store.save(); this.parts.changed();
  }
  /** A conversation went on after the person answered: the run that waited in it has its result now. */
  answered(talk: string, said: string): boolean {
    for (const routine of this.parts.store.state.routines) {
      const run = routine.runs.at(-1);
      if (run?.talk === talk && run.state === "waiting" && !this.busy.has(routine.id)) { this.settle(routine, run, { state: "done", text: said }); return true; }
    }
    return false;
  }
}
