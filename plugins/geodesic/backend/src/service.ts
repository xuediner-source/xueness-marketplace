/** The plugin as the page sees it: settings, the request under way, the question it asks, and what came before. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { warmGate } from "./gate.ts";
import { InstantError, match, plan } from "./instant.ts";
import { wishesOf } from "./named.ts";
import { isProgram } from "./names.ts";
import type { Mode } from "./prompt.ts";
import { type Outcome, type Question, Run } from "./run.ts";
import { known, type Seen, type Sight, test as testSight, type Tested } from "./sight.ts";
import { chooseWindow, seenWindows } from "./screen.ts";
import { type Desktop, type Dict, GeodesicError, type GeodesicOptions, isDict, type ModelChoice, type ModelRow, programOf, type Step } from "./types.ts";

export interface Settings {
  model: ModelChoice | null;
  /** From 1.0: "off" is still never a picture, for models nothing else is said about. */
  pictures: "auto" | "on" | "off";
  /** How a model is shown the window when the person chose that, by provider and model. */
  sights: Record<string, Sight>;
  /** What a model hit when it was tested. */
  tests: Record<string, Tested>;
  maxTurns: number;
  /** Everything on the screen, or only the window in front. */
  scope: "screen" | "window";
  /** "quick": the model thinks as short as it lets one choose; "model": as it does by itself. */
  thinking: "quick" | "model";
  /** The first-use words were read. */
  welcomed: boolean;
}
export interface Past { id: string; at: number; request: string; mode: Mode; ending: Outcome["ending"]; text: string; turns: number; seconds: number; /** The bot that asked for it. */ by?: string }
const DEFAULTS: Settings = { model: null, pictures: "auto", sights: {}, tests: {}, maxTurns: 30, scope: "screen", thinking: "quick", welcomed: false }, HOWS: readonly Sight[] = ["names", "pixels", "grid"], MOST_KEPT = 60;
export const keyOf = (model: ModelChoice): string => `${model.providerId}/${model.model ?? ""}`;
const KEEP = 60, WARM_MS = 4 * 60_000, WAIT_MS = 5 * 60_000, LIVE_MS = 20_000, MAX_REQUEST = 4000;

export function readChoice(value: unknown): ModelChoice | null {
  if (!isDict(value) || typeof value.providerId !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(value.providerId)) return null;
  return { providerId: value.providerId, model: typeof value.model === "string" && value.model && value.model.length <= 200 ? value.model : null };
}
/** The newest entries of a table of models, those that are whole. */
const table = <T>(value: unknown, whole: (row: unknown) => boolean): Record<string, T> => Object.fromEntries(Object.entries(isDict(value) ? value : {}).filter(([key, row]) => key.length <= 300 && whole(row)).slice(-MOST_KEPT)) as Record<string, T>;
function readSettings(value: unknown): Settings {
  const row = isDict(value) ? value : {}, turns = Number(row.maxTurns);
  return { model: readChoice(row.model), pictures: row.pictures === "on" || row.pictures === "off" ? row.pictures : "auto",
    sights: table<Sight>(row.sights, (how) => HOWS.includes(how as Sight)), tests: table<Tested>(row.tests, (entry) => isDict(entry) && HOWS.includes(entry.how as Sight) && typeof entry.hits === "number" && typeof entry.at === "number"), maxTurns: Number.isInteger(turns) && turns >= 3 && turns <= 100 ? turns : DEFAULTS.maxTurns, scope: row.scope === "window" ? "window" : "screen", thinking: row.thinking === "model" ? "model" : "quick", welcomed: row.welcomed === true };
}
function readPast(value: unknown): Past[] {
  return (Array.isArray(value) ? value : []).filter((row): row is Past => isDict(row) && typeof row.id === "string" && typeof row.request === "string" && typeof row.at === "number" && typeof row.ending === "string").slice(-KEEP);
}

export class Geodesic {
  private readonly file: string;
  private settings: Settings;
  private past: Past[];
  private run: Run | null = null;
  private answer: { id: number; give(yes: boolean): void } | null = null;
  private lastScroll: { at: number; dx: number; dy: number } | null = null;
  private revision = 1;
  private readonly waiting = new Set<() => void>();
  private closed = false;
  private warm = -Infinity;
  /** Browser windows whose controls were read before: the first time a browser is asked, it answers before it has them all. */
  private readonly primed = new Set<string>();
  readonly options: GeodesicOptions;

  constructor(options: GeodesicOptions) {
    this.options = options; this.file = join(options.stateDir, "geodesic", "state.json");
    let saved: unknown = null;
    try { saved = JSON.parse(readFileSync(this.file, "utf8")); } catch { /* the first start, or a damaged file: begin anew */ }
    this.settings = readSettings(isDict(saved) ? saved.settings : null); this.past = readPast(isDict(saved) ? saved.past : null);
  }

  private save(): void {
    mkdirSync(join(this.options.stateDir, "geodesic"), { recursive: true });
    const next = `${this.file}.${process.pid}.tmp`;
    writeFileSync(next, JSON.stringify({ settings: this.settings, past: this.past }), { mode: 0o600 }); renameSync(next, this.file);
  }
  private readonly changed = (): void => { this.revision += 1; for (const wake of [...this.waiting]) wake(); };

  private models(): ModelRow[] { try { return this.options.models(); } catch { return []; } }
  private chosen(): ModelRow | null {
    const rows = this.models(), want = this.settings.model;
    return (want ? rows.find((row) => row.providerId === want.providerId && row.model === want.model) : undefined) ?? rows[0] ?? null;
  }
  private desk(): { desktop: Desktop | null; problem: { code: string; message: string } | null } {
    const desktop = this.options.desktop();
    return { desktop, problem: desktop ? desktop.problem() : { code: "no_desktop", message: "OS Computer Use needs the Xueness desktop app" } };
  }

  /** How this model is shown the window, and who says so; null when it has to be tested first. */
  private sightOf(row: ModelRow): Seen | null {
    const own = this.settings.sights[keyOf(row)], tested = this.settings.tests[keyOf(row)], written = known(row.model ?? row.name);
    if (own) return { how: own, by: "person" };
    if (row.image === false) return { how: "names", by: "blind" };
    if (this.settings.pictures === "off") return { how: "names", by: "person" };
    return written ? { how: written, by: "known" } : tested ? { how: tested.how, by: "test" } : null;
  }
  /** Asks a model to point at five squares, once; what it hits is kept. */
  private async tryOut(row: ModelRow, signal: AbortSignal): Promise<Sight> {
    const found = this.options.ask ? await testSight((messages, options) => this.options.ask!({ providerId: row.providerId, model: row.model }, messages, options), signal) : null;
    // No answer says nothing about its eyes: the names always work.
    if (!found) return "names";
    this.settings.tests = { ...this.settings.tests, [keyOf(row)]: { ...found, at: Date.now() } }; this.save(); this.changed();
    return found.how;
  }
  /** The same test when the person asks for it, for the model in use. */
  async retest(): Promise<void> {
    const chosen = this.chosen();
    if (!chosen || !this.options.ask) throw new GeodesicError(503, "no_model", "还没有可以用的模型，先在设置里加一个", "There is no model to use yet; add one in Settings");
    if (this.busy) throw new GeodesicError(409, "busy", "先等它把手上的事做完", "Wait until it has finished what it is doing");
    const { [keyOf(chosen)]: _own, ...sights } = this.settings.sights; this.settings.sights = sights;
    if (await this.tryOut(chosen, AbortSignal.timeout(90_000)) === "names" && !this.settings.tests[keyOf(chosen)]) throw new GeodesicError(502, "no_answer", "这个模型没有回答，过一会儿再试", "This model did not answer; try again in a moment");
  }

  view(): Dict {
    const { problem, desktop } = this.desk(), run = this.run, chosen = this.chosen(), models = this.models();
    return {
      revision: this.revision, settings: this.settings, problem, platform: desktop?.platform ?? process.platform, shortcut: desktop?.shortcut?.() ?? null, canAsk: !!this.options.ask, canSeeAll: !!desktop?.displays, models, model: chosen, sight: chosen ? this.sightOf(chosen) : null, tested: chosen ? this.settings.tests[keyOf(chosen)] ?? null : null,
      run: run ? { request: run.options.request, by: run.options.by ?? null, mode: run.options.mode, phase: run.phase, listening: run.listening, turn: run.turn, maxTurns: run.options.maxTurns, startedAt: run.startedAt, log: run.log, question: run.question, outcome: run.outcome, marks: run.marks, timing: run.timing,
        screen: run.screen ? { window: { id: run.screen.window.id, title: run.screen.window.title, app: programOf(run.screen.window) }, dialog: !!run.screen.dialogOf, whole: !!run.screen.display, width: run.screen.width, height: run.screen.height, elements: run.screen.elements.length, picture: !!run.screen.picture, at: run.screen.at } : null } : null,
      past: [...this.past].reverse(),
    };
  }
  /** The next view that differs from `revision`, or the same one after a while. */
  async live(revision: number): Promise<Dict> {
    if (revision === this.revision && !this.closed) await new Promise<void>((resolve) => {
      const end = (): void => { clearTimeout(timer); this.waiting.delete(end); resolve(); }, timer = setTimeout(end, LIVE_MS);
      timer.unref(); this.waiting.add(end);
    });
    return this.view();
  }
  picture(): Buffer | null { const base64 = this.run?.screen?.picture?.pngBase64; return base64 ? Buffer.from(base64, "base64") : null; }

  updateSettings(body: Dict): void {
    const { sight, ...rest } = body, chosen = this.chosen(), next: Dict = { ...this.settings, ...Object.fromEntries(Object.entries(rest).filter(([key]) => key in DEFAULTS && key !== "sights" && key !== "tests")) };
    // How the model in use is shown the window: one of the three, or null for what is known of it.
    if (sight !== undefined && chosen) { const { [keyOf(chosen)]: _old, ...others } = this.settings.sights; next.sights = HOWS.includes(sight as Sight) ? { ...others, [keyOf(chosen)]: sight } : others; if (this.settings.pictures !== "auto") next.pictures = "auto"; }
    this.settings = readSettings(next);
    this.save(); this.changed();
  }
  /**
   * The rules are compiled and the helper is started before the first request needs them: together that is a second or two,
   * which the person would otherwise wait for after their first words. Nothing but the list of windows is read, and it is
   * thrown away. Again after a while, because an idle helper ends itself.
   */
  prepare(): void {
    if (!this.options.enabled() || Date.now() - this.warm < WARM_MS) return;
    this.warm = Date.now(); warmGate();
    const { desktop, problem } = this.desk();
    if (desktop && !problem && !this.busy) void desktop.windows().catch(() => undefined);
  }
  /**
   * Somebody has begun to speak, so in a moment there will be something to do. The first time it is asked, a browser needs a
   * second until it tells of its page; that second passes while they speak. What is read here stays here and is thrown away.
   */
  private async prime(): Promise<void> {
    const { desktop, problem } = this.desk();
    if (!desktop || problem || this.busy) return;
    try { const front = chooseWindow(seenWindows(await desktop.windows()), null); if (front && !this.busy && !this.primed.has(front.id)) { await desktop.look(front.id); } } catch { /* it is read again when there is something to do */ }
  }
  async windows(): Promise<Dict> {
    const { desktop, problem } = this.desk();
    this.prepare();
    return { windows: desktop && !problem ? seenWindows(await desktop.windows()).filter((win) => !win.minimized).map((win) => ({ id: win.id, title: win.title, app: programOf(win), focused: win.focused })) : [] };
  }

  get busy(): boolean { return !!this.run && !this.run.outcome; }
  /** The person began to speak, or stopped without a word: the hands rest meanwhile. */
  listen(on: unknown): void { if (on === true) { this.prepare(); void this.prime(); } if (this.busy) { this.run!.listen(on === true); this.changed(); } }
  /**
   * A bot of the person's asks for something and waits for how it ends. It is one request at a time: whoever comes second is
   * told so. Every question of the gate goes to the person, as always.
   */
  async work(text: string, by: string, signal: AbortSignal): Promise<Outcome> {
    if (this.busy) throw new GeodesicError(409, "busy", "测地线正忙着别的事，等它做完再来。", "Geodesic is busy with something else; wait until it has finished.");
    const run = await this.start({ text }, by);
    if (!run) throw new GeodesicError(409, "busy", "测地线正忙着别的事，等它做完再来。", "Geodesic is busy with something else; wait until it has finished.");
    const stop = (): void => run.stop();
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    try { while (!run.outcome) await new Promise<void>((resolve) => { const wake = (): void => { this.waiting.delete(wake); resolve(); }; this.waiting.add(wake); }); return run.outcome; } finally { signal.removeEventListener("abort", stop); }
  }
  /** What the last request said it found or did, for whoever asked. */
  get words(): string { return this.run ? this.run.log.filter((row) => row.kind === "say" || row.kind === "answer").map((row) => row.text).join("\n") : ""; }

  /** A new request, or words for the one under way. */
  async start(body: Dict, by?: string): Promise<Run | null> {
    const request = typeof body.text === "string" ? body.text.trim().slice(0, MAX_REQUEST) : "", mode: Mode = body.mode === "show" ? "show" : "do";
    if (!request) throw new GeodesicError(400, "empty", "先说要做什么", "Say what to do first");
    if (this.busy) {
      if (by) return null;
      // Said aloud, "stop" has to be enough.
      if (/^(?:停|停下(?:来)?|停止|别动(?:了)?|不要动(?:了)?|取消|算了|住手|stop|cancel|never mind)[。.!！\s]*$/iu.test(request)) { this.run!.stop(); return null; }
      this.run!.add(request); return null;
    }
    const { desktop, problem } = this.desk();
    if (!desktop || problem) throw new GeodesicError(409, problem?.code ?? "no_desktop", "这里控制不了电脑", problem?.message ?? "This computer cannot be worked from here");
    const chosen = this.chosen(), window = typeof body.window === "string" && body.window.length <= 256 ? body.window : null, windows = seenWindows(await desktop.windows().catch(() => [])), front = chooseWindow(windows, window);
    const instant = mode === "do" ? this.instantLines(request, desktop, front) : undefined;
    // "打开设置" is a program or the button in front of the person; the screen is asked first, except for names that are always programs.
    const opens = /^open "((?:[^"\\]|\\.)*)"$/.exec(instant?.[0] ?? "")?.[1], { wishes, rest } = mode === "do" && (!instant || opens && !/^https?:/.test(opens) && !isProgram(opens)) ? wishesOf(request) : { wishes: [], rest: "" };
    if (!instant && !wishes.length && (!this.options.ask || !chosen)) throw new GeodesicError(503, "no_model", "还没有可以用的模型，先在设置里加一个", "There is no model to use yet; add one in Settings");
    const before = this.past.slice(-3).filter((row) => Date.now() - row.at < 30 * 60_000).map((row) => `the user asked "${row.request.slice(0, 200)}" and it ended ${row.ending}${row.text ? `: ${row.text.slice(0, 300)}` : ""}`);
    const run = new Run({ desktop, ...(this.options.ask && chosen ? { ask: this.options.ask } : {}), changed: this.changed, primed: this.primed, confirm: (question, signal) => this.confirm(question, signal) },
      { request, mode, model: chosen ? { providerId: chosen.providerId, model: chosen.model } : null, sight: async (signal) => !chosen ? "names" : this.sightOf(chosen)?.how ?? await this.tryOut(chosen, signal), ...(by ? { by } : {}), maxTurns: this.settings.maxTurns, quick: this.settings.thinking === "quick", window, whole: this.settings.scope === "screen" && !window && !!desktop.displays, before, ...(instant ? { instant } : {}), ...(wishes.length ? { wishes, rest } : {}) });
    this.run = run; this.changed();
    void run.go().then((outcome) => {
      const scroll = [...run.log].reverse().find((row) => row.kind === "line" && row.state === "done" && row.text.startsWith("scroll ")), parts = scroll?.text.split(" ").map(Number);
      if (scroll && parts) this.lastScroll = { at: scroll.at / 1000, dx: parts[3] ?? 0, dy: parts[4] ?? 0 };
      this.past.push({ id: `${run.startedAt}`, at: run.startedAt, request, mode, ending: outcome.ending, text: outcome.text.slice(0, 2000), turns: run.turn, seconds: Math.round((Date.now() - run.startedAt) / 1000), ...(by ? { by } : {}) });
      this.past = this.past.slice(-KEEP);
      try { this.save(); } catch { /* the list is only a convenience */ }
      this.changed();
    });
    return run;
  }
  private instantLines(request: string, desktop: Desktop, front: { app: string; exe?: string; bounds: { w: number; h: number } } | null): string[] | undefined {
    const intent = match(request, { platform: desktop.platform === "darwin" ? "macos" : "windows", app: front?.exe || front?.app || null, lastScroll: this.lastScroll, now: Date.now() / 1000 });
    if (!intent || !front) return undefined;
    try { return plan(intent, Math.max(1, front.bounds.w), Math.max(1, front.bounds.h)); } catch (error) { if (error instanceof InstantError) return undefined; throw error; }
  }

  private confirm(question: Question, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const end = (yes: boolean): void => { clearTimeout(timer); signal.removeEventListener("abort", off); if (this.answer?.id === question.id) this.answer = null; resolve(yes); };
      // Nobody answered: that is no.
      const timer = setTimeout(() => end(false), WAIT_MS), off = (): void => { clearTimeout(timer); this.answer = null; reject(signal.reason); };
      signal.addEventListener("abort", off, { once: true });
      this.answer = { id: question.id, give: end };
    });
  }
  /** The person answers a question; an answer to another one is refused, so a late click never says yes to something new. */
  reply(id: unknown, yes: unknown): void {
    if (!this.answer || this.answer.id !== id || typeof yes !== "boolean") throw new GeodesicError(409, "no_question", "这个问题已经过去了", "That question is no longer open");
    this.answer.give(yes);
  }
  get title(): string { return this.run?.options.request ?? ""; }
  get by(): string | null { return this.run?.options.by ?? null; }
  get step(): Step | null { return this.run?.step ?? null; }
  get asking(): Question | null { return this.answer ? this.run?.question ?? null : null; }
  stop(): void { this.run?.stop(); }
  async dictate(): Promise<void> {
    const { desktop, problem } = this.desk();
    if (!desktop?.dictate || problem) throw new GeodesicError(409, "no_dictation", "这里没有系统自带的语音输入", "There is no voice typing of the system here");
    await desktop.dictate();
  }
  clear(): void { if (this.busy) return; this.run = null; this.past = []; this.save(); this.changed(); }
  async close(): Promise<void> { this.closed = true; this.run?.stop(); this.changed(); }
}
