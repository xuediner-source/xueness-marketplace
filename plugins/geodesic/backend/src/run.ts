/**
 * One request, from its words to its end: look at the window, let the model write lines, carry each one out as soon as it is
 * complete, look again. Every line passes the gate at the moment it would run, against what is on the screen by then.
 */
import { createHash } from "node:crypto";
import { perform, sameElement } from "./act.ts";
import { genericConfirm } from "./asks.ts";
import { type Changes, changesOf, describeChanges, loading, unchanged as nothingChanged } from "./changes.ts";
import { ALL_DRAW_VERBS } from "./draw.ts";
import { type Command, describeCommand, type Element, elementName, GUIDE_VERBS, isRejected, LineParser, MUTATING, type Parsed, parseLine, quote, SHOW_VERBS } from "./lines.ts";
import { explain, Gate, isAddressBar, isBrowserApp, type Scene, type Verdict } from "./gate.ts";
import { choiceIn, plainName, stepsFor, type Wish } from "./named.ts";
import { isAnyBrowser, type Target, targetsOf } from "./names.ts";
import { follows, missing, type Ran, ranOf, told } from "./proof.ts";
import { MAX_LINES_PER_TURN, type Mode, systemPrompt, turnMessage } from "./prompt.ts";
import { chooseWindow, displayOf, elementsAt, fingerprint, focusOf, readScreen, screenOf, seenWindows, tableOf, toPicture, toWindow, unseenPage, whereabouts, windowAt, withPicture } from "./screen.ts";
import { MAX_OUTPUT, type Sight, spaceOf } from "./sight.ts";
import { type Desktop, type Dict, type Display, GeodesicError, type HostPorts, isDict, type ModelChoice, type Picture, programOf, type Screen, type Step, type Win } from "./types.ts";

export type LineState = "running" | "done" | "failed" | "asking" | "refused" | "declined" | "skipped";
export interface LogRow { id: number; at: number; kind: "line" | "say" | "answer" | "you" | "problem"; text: string; what?: string; state?: LineState; why?: Verdict["why"]; detail?: string; turn: number }
export interface Question { id: number; line: string; why: Verdict["why"]; what: string; app: string; window: string; at: number }
export type Phase = "trying" | "reading" | "thinking" | "acting" | "waiting" | "over";
export type Ending = "done" | "answered" | "asks" | "stopped" | "stuck" | "limit" | "failed";
export interface Outcome { ending: Ending; text: string; /** Stuck: the line that changed nothing, and how often it was written. */ line?: string; times?: number; /** That line was not allowed, and it came again all the same. */ refused?: boolean; /** Nothing here has the name it wanted to open. */ missing?: boolean; /** Different lines, and the window came back to the same state every time. */ circling?: boolean }
export interface Mark { verb: string; args: Dict }

export interface RunPorts {
  desktop: Desktop;
  ask?: HostPorts["ask"];
  /** Something the page shows has changed. */
  changed(): void;
  /** Windows that were read before. */
  primed: Set<string>;
  confirm(question: Question, signal: AbortSignal): Promise<boolean>;
}
export interface RunOptions { request: string; mode: Mode; model: ModelChoice | null; /** How this model is shown the window; for a new one that takes a request of its own. */ sight(signal: AbortSignal): Promise<Sight>; maxTurns: number; /** Think short, where the model lets one choose. */ quick?: boolean; /** The bot that asked for it, not the person. */ by?: string; window: string | null; /** The model sees the whole screen and may go from window to window. */ whole?: boolean; before: readonly string[]; instant?: readonly string[]; /** Steps that name what is on the screen, and the words that are left for the model. */ wishes?: readonly Wish[]; rest?: string }

const SETTLE_MS = 90, STILL_MS = 160, STILL_TRIES = 12, LOADING_MS = 4000, PAGE_MS = 6000, CALM = 2, NAMED_MS = 5000, UNTIL_MS = 15_000, POLL_MS = 120, MAX_LINES = MAX_LINES_PER_TURN + 4, MAX_STUCK = 2, MAX_STUCK_MOVING = 4, MAX_EMPTY = 2, MAX_REFUSED = 3, MAX_SAME_PLACE = 6, HOLD_MS = 20_000;
/** Carried out again only when something else has changed meanwhile. A button may be meant to be pressed twice, so it gets one more try. */
const STEADY: Readonly<Record<string, number>> = { open: 1, scroll: 1, el_press: 2, click: 2, double: 2 };
/** For a line that can never work: no such program. */
const ALWAYS = "*";
/** After these nothing on the screen decides what the next line means: no need to look again first. */
const RESTFUL = new Set(["el_type", "el_focus", "move", "scroll", "open"]);
/** They say themselves what they are for, or are for nothing on the screen: they hold on the next screen too. */
const ANYWHERE = new Set(["named", "until", "wait", "say", "answer", "note", "done", "open", "type", "press"]);
/** They leave the keyboard where it is. */
const KEEPS_FOCUS = new Set(["type", "el_type", "el_focus", "move", "scroll"]);
const FREE = new Set(["move", "drag", "hold", "release"]);
const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  const end = (): void => { clearTimeout(timer); reject(signal.reason); }, timer = setTimeout(() => { signal.removeEventListener("abort", end); resolve(); }, ms);
  signal.addEventListener("abort", end, { once: true });
});
const codeOf = (error: unknown): string => isDict(error) || error instanceof Error ? String((error as { code?: unknown }).code ?? "") : "";
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

export class Run {
  readonly log: LogRow[] = [];
  readonly marks: Mark[] = [];
  readonly startedAt = Date.now();
  phase: Phase = "reading";
  turn = 0;
  screen: Screen | null = null;
  question: Question | null = null;
  outcome: Outcome | null = null;
  /** Measured, for the page: how long the last look, the first line and the whole reply took. */
  timing: { look: number; firstLine: number | null; reply: number | null; /** How long the model took for its first line, on average, and how often. */ waited: number; asked: number } = { look: 0, firstLine: null, reply: null, waited: 0, asked: 0 };
  /** What is done this moment. */
  step: Step | null = null;
  private readonly gate = new Gate();
  private readonly control = new AbortController();
  private readonly said: string[] = [];
  private readonly ran: string[] = [];
  private readonly declined = new Set<string>();
  private feedback: string[] = [];
  private notes: string[] = [];
  private zoom: { base64: string; what: string } | null = null;
  private pointer: [number, number] | null = null;
  private wanted: string | null;
  /** The field this turn put the caret into, while nothing since can have taken it elsewhere. */
  private caret: Element | null = null;
  private follow = false;
  private dirty = false;
  /** When the last line was carried out. The program has until SETTLE_MS after it to answer; time the model spends writing counts. */
  private actedAt = -Infinity;
  private big = false;
  private failed = false;
  /** Every line that ran, where the last turn began in it, and the screen before that turn's first one. */
  private readonly did: Ran[] = [];
  private from = 0;
  private base: Screen | null = null;
  /** What the last turn did to the screen. */
  private effect: { before: Screen; after: Screen; changes: Changes; last: readonly Ran[] } | null = null;
  /** Pages that stayed without anything to read. */
  private readonly empty = new Set<string>();
  /** Nothing was refused, asked or failed so far. */
  private clean = true;
  /** Another program, page or dialog came up in the middle of a turn: what the model numbered is not in front any more. */
  private turned = false;
  private foreign = false;
  /** This turn went on by names, and every step was found. */
  private byNames = 0;
  /** The model wrote done before it could see the result. */
  private claimed: string | null = null;
  private next = 1;
  private readonly ports: RunPorts;
  readonly options: RunOptions;
  private how: Sight = "names";
  /** Lines that left the screen as it was, by what they do: on which screen, and how often. */
  private readonly idle = new Map<string, { print: string; times: number }>();
  /** How often something came that may not be done. */
  private readonly refusals = new Map<string, number>();
  /** What this turn wrote, and its rows. */
  private wrote: { key: string; row: LogRow }[] = [];
  /** Ends the model's reply, or the question under way, because the person said something else. */
  private cut: AbortController | null = null;
  /** The person is speaking: nothing new is begun until they have finished. */
  private hush: { until: Promise<void>; end(): void } | null = null;

  constructor(ports: RunPorts, options: RunOptions) { this.ports = ports; this.options = options; this.wanted = options.window; }

  stop(): void { this.listen(false); this.control.abort(new GeodesicError(499, "stopped", "已停止", "Stopped")); }
  get stopped(): boolean { return this.control.signal.aborted; }
  /** The person adds or corrects something while it runs: what the model was still writing is dropped, and it plans again with that. */
  add(text: string): void { this.said.push(text); this.row({ kind: "you", text }); this.cut?.abort(new Error("the person said something")); this.listen(false); }
  /** While somebody speaks the hands rest. It ends with their words, or by itself. */
  listen(on: boolean): void {
    if (!on) { this.hush?.end(); this.hush = null; return; }
    if (this.hush || this.outcome) return;
    let end = (): void => {};
    const until = new Promise<void>((resolve) => { const timer = setTimeout(() => { this.hush = null; resolve(); }, HOLD_MS); timer.unref(); end = () => { clearTimeout(timer); resolve(); }; });
    this.hush = { until, end };
  }
  get listening(): boolean { return !!this.hush; }

  private row(row: Omit<LogRow, "id" | "at" | "turn">): LogRow {
    const full: LogRow = { ...row, id: this.next, at: Date.now(), turn: this.turn }; this.next += 1;
    this.log.push(full); if (this.log.length > 400) this.log.shift();
    this.ports.changed(); return full;
  }
  private to(phase: Phase): void { if (this.phase === phase) return; this.phase = phase; this.step = phase === "thinking" || phase === "trying" ? { verb: "think" } : phase === "reading" ? { verb: "look" } : phase === "acting" ? this.step : null; this.ports.changed(); }
  /** For the notice on the screen: what this line does, and where. */
  private stepOf({ verb, args }: Command, screen: Screen): Step {
    const el = args.element as Element | undefined, { bounds } = screen.window, point = el?.point as { x: number; y: number } | undefined ?? (typeof args.x === "number" ? toWindow(screen, args.x, args.y) : typeof args.x1 === "number" ? toWindow(screen, args.x1, args.y1) : undefined), name = el ? elementName(el) : verb === "open" ? String(args.text) : verb === "press" ? (args.keys as string[]).join("+") : "";
    const what: Record<string, Step["verb"]> = { el_type: "type", type: "type", press: "key", hold: "key", release: "key", open: "open", scroll: "scroll", drag: "drag" };
    return { verb: what[verb] ?? "press", ...(name ? { name: name.slice(0, 60) } : {}), ...(point ? { x: Math.round(point.x + bounds.x), y: Math.round(point.y + bounds.y) } : {}) };
  }
  private end(ending: Ending, text: string, more: Partial<Outcome> = {}): Outcome { this.outcome ??= { ending, text, ...more }; return this.outcome; }

  async go(): Promise<Outcome> {
    const { signal } = this.control, { desktop } = this.ports;
    try {
      this.gate.begin();
      await desktop.enter("look");
      await desktop.aside();
      if (this.options.wishes?.length && await this.byName(this.options.wishes)) return this.outcome ?? this.end("done", "");
      if (this.options.instant && !this.did.length && await this.instant(this.options.instant)) return this.outcome ?? this.end("done", "");
      if (!this.ports.ask) throw new GeodesicError(503, "no_model", "还没有可以用的模型，先在设置里加一个", "There is no model to use yet; add one in Settings");
      this.to("trying");
      this.how = await this.options.sight(signal);
      const places = new Map<string, number>(), pictures = new Set<string>();
      let empty = 0, stuck = 0, last = "", print = "", shot = "";
      for (this.turn = 1; this.turn <= this.options.maxTurns; this.turn += 1) {
        this.to("reading");
        const screen = await this.settled(), now = fingerprint(screen), seen = screen.picture?.pngBase64 ?? "", wrote = this.wrote, keys = wrote.map((row) => row.key).join("\n");
        const same = now === print, still = same && seen === shot;
        if (still || !seen && this.effect && nothingChanged(this.effect.changes)) this.unchanged(wrote, now);
        const summary = this.finished();
        if (summary !== null) { this.row({ kind: "say", text: summary }); return this.end("done", summary); }
        // A clock or a caret keeps a picture moving, so a moving picture only buys more tries.
        stuck = same && keys && keys === last ? stuck + 1 : 0; last = keys; print = now; shot = seen;
        if (stuck >= (still ? MAX_STUCK : MAX_STUCK_MOVING)) return this.end("stuck", "", { line: wrote[0]!.row.text, times: stuck + 1, ...(wrote.every((row) => ["refused", "declined"].includes(row.row.state ?? "")) ? { refused: true } : {}) });
        // Other lines each time, and always back where it was: more rounds will not help either. A drawing or a game has the
        // same controls all along; there a picture not seen before is a step forward.
        const place = whereabouts(screen), view = seen ? createHash("sha1").update(seen).digest("base64") : "", back = !seen || pictures.has(view), met = (places.get(place) ?? 0) + (keys && back ? 1 : 0);
        places.set(place, met); if (view) pictures.add(view);
        if (met >= MAX_SAME_PLACE) return this.end("stuck", "", { line: wrote.at(-1)!.row.text, times: met, circling: true });
        const { lines, prose, cut } = await this.reply(screen);
        if (this.outcome) return this.outcome;
        signal.throwIfAborted();
        // The person spoke: the same turn again, with their words.
        if (cut) { last = ""; continue; }
        if (!lines) {
          empty += 1;
          if (empty >= MAX_EMPTY) { if (prose) { this.row({ kind: "answer", text: prose }); return this.end("answered", prose); } return this.end("failed", "empty"); }
          this.feedback.push("your reply had no command lines; reply with command lines only");
          continue;
        }
        empty = 0;
      }
      this.turn = this.options.maxTurns;
      return this.end("limit", "");
    } catch (error) {
      if (this.stopped) return this.end("stopped", "");
      const known = error instanceof GeodesicError;
      this.row({ kind: "problem", text: known ? error.zh : messageOf(error), detail: known ? error.en : codeOf(error) });
      return this.end("failed", messageOf(error));
    } finally {
      this.question = null; this.listen(false);
      if (this.gate.mouse) await desktop.input({ type: "mouse_up", button: "left" }).catch(() => undefined);
      this.gate.releaseAll();
      desktop.leave("look"); desktop.end();
      this.to("over"); this.ports.changed();
    }
  }

  /** The screen shows that the request is done: what to tell the person, else null. */
  private finished(): string | null {
    const { effect, claimed } = this, { request, mode } = this.options; this.claimed = null;
    if (mode !== "do" || !effect || !this.clean || this.said.length) return null;
    if (missing({ request, ran: this.did, ...effect }) === null) return claimed || told(request, this.did);
    // The model planned to the end by names, every one of them was there, and the last step shows: then its word counts.
    if (claimed && this.byNames && follows({ request, ...effect })) return claimed;
    if (claimed !== null) this.feedback.push("you wrote done before the result could be seen; it is shown now. If the task is complete, write done again and nothing else; do not repeat lines that took effect");
    return null;
  }

  /** Nothing on the screen is different after these lines: the person sees that, and the same line is not simply done again. */
  private unchanged(wrote: readonly { key: string; row: LogRow }[], print: string): void {
    for (const { key, row } of wrote) {
      if (row.state === "done") { row.detail ??= "unchanged"; this.ports.changed(); }
      if (row.state !== "done" || !(key.split(" ")[0]! in STEADY)) continue;
      const known = this.idle.get(key); this.idle.set(key, { print, times: known?.print === print ? known.times + 1 : 1 });
    }
  }

  /** The screen once it no longer changes, with a picture when the model takes one. */
  private async settled(): Promise<Screen> {
    const { signal } = this.control, { desktop } = this.ports, started = performance.now();
    // Reading a whole window takes from a tenth of a second to more than one, so it is read again only when there is reason
    // to think that it is still changing: nothing happened yet, a page is being replaced, an app is starting.
    const before = this.screen, was = before ? fingerprint(before) : "";
    if (this.dirty) await this.answered(SETTLE_MS + STILL_MS);
    let screen = await this.look();
    const fresh = !this.ports.primed.has(screen.window.id) && isBrowserApp(screen.window.exe || screen.window.app);
    this.ports.primed.add(screen.window.id);
    if (fresh) { await sleep(STILL_MS, signal); screen = await this.look(); }
    if (this.dirty) {
      let print = fingerprint(screen);
      // A browser goes on showing the old page for a second after a link was pressed or Return.
      // Banners and counters move all the while; only much that is new, or another title, is the next page.
      const stays = (): boolean => { if (!before || before.window.id !== screen.window.id || before.window.title !== screen.window.title) return false; const { added, gone } = changesOf(before, screen); return added.length + gone.length <= Math.max(1, before.elements.length * 0.2); };
      for (let tries = this.leaves() ? 5 : 0; tries > 0 && !this.big && stays(); tries -= 1) { await sleep(STILL_MS * 2, signal); screen = await this.look(); print = fingerprint(screen); }
      const moving = (): boolean => this.big || print === was || screen.elements.length < (before?.elements.length ?? 0) * 0.6;
      for (let tries = this.big ? STILL_TRIES : 2; tries > 0 && moving(); tries -= 1) {
        await sleep(STILL_MS * 2, signal);
        screen = await this.look();
        const now = fingerprint(screen);
        if (now === print) break;
        print = now;
      }
      screen = await this.page(screen, fresh, before);
      // "Loading…" is no result: whoever looks at it presses again what has long been pressed.
      for (let waited = 0; waited < LOADING_MS && loading(screen, this.base ?? before); waited += STILL_MS * 2) { await sleep(STILL_MS * 2, signal); screen = await this.look(); }
    } else screen = await this.page(screen, fresh, before);
    if (this.base) this.effect = { before: this.base, after: screen, changes: changesOf(this.base, screen), last: this.did.slice(this.from) };
    this.base = null; this.from = this.did.length;
    this.dirty = false; this.big = false; this.caret = null;
    // A window that cannot be pictured is still worked by the names of its controls.
    const failed = (error: unknown): null => { if (signal.aborted) throw error; this.blinded(error); return null; };
    let display = this.how !== "names" ? await this.display(screen.window.id ? screen.window : null) : null, picture = display ? await desktop.picture({ displayId: display.id }, signal).catch(failed) : null;
    if (!picture) { display = null; picture = this.how !== "names" && screen.window.id ? await desktop.picture({ windowId: screen.window.id }, signal).catch(failed) : null; }
    this.screen = withPicture(screen, picture, display);
    this.timing = { ...this.timing, look: Math.round(performance.now() - started), firstLine: null, reply: null };
    this.ports.changed();
    return this.screen;
  }
  /** The last line may have led to another page of a browser. */
  private leaves(): boolean {
    const last = this.did.at(-1), app = this.screen?.window;
    return !!last && !!app && this.did.length > this.from && isBrowserApp(app.exe || app.app) && !!this.screen!.elements.some(isAddressBar) && (last.verb === "press" && last.keys.join() === "return" || last.verb === "el_press" && /link/i.test(String(last.element?.role ?? "")));
  }
  /**
   * A browser hands a page out bit by bit: nothing at first, then its bones, then all of it. Whoever looks too early sees the
   * browser and no page. It is waited for until two looks in a row are alike; a page that has nothing to read is not waited
   * for a second time.
   */
  private async page(seen: Screen, fresh: boolean, before: Screen | null): Promise<Screen> {
    const { window } = seen, turned = this.dirty && before?.window.id === window.id && before.window.title !== window.title;
    if (this.ports.desktop.platform !== "win32" || !isBrowserApp(window.exe || window.app)) return seen;
    // While it changes its page, a browser may for a moment not even tell of its own bars.
    const barred = seen.elements.some(isAddressBar) || !!before?.elements.some(isAddressBar) && before.window.id === window.id, bare = (one: Screen): boolean => barred && !one.elements.some((el) => el.page), key = `${window.id} ${window.title}`;
    if (this.empty.has(key) || !bare(seen) && !(turned || fresh) || !barred) return seen;
    let screen = seen, calm = 0;
    for (const from = performance.now(); calm < CALM && performance.now() - from < PAGE_MS;) {
      await sleep(STILL_MS, this.control.signal);
      const next = await this.look();
      calm = !bare(next) && Math.abs(next.elements.length - screen.elements.length) <= Math.max(2, next.elements.length * 0.05) ? calm + 1 : 0;
      screen = next;
    }
    if (bare(screen)) this.empty.add(`${screen.window.id} ${screen.window.title}`);
    return screen;
  }
  /** Waits for what is left of the moment a program gets to answer the last line. The screen is always read after it, never before. */
  private async answered(ms = SETTLE_MS): Promise<void> { const left = this.actedAt + ms - performance.now(); if (left > 0) await sleep(left, this.control.signal); }
  /** The screen the work is on; null where only the window is looked at. */
  private async display(window: Win | null): Promise<Display | null> {
    const { desktop } = this.ports;
    if (!this.options.whole || !desktop.displays) return null;
    try { return displayOf(await desktop.displays(this.control.signal), window); } catch (error) { if (this.stopped) throw error; return null; }
  }
  /** macOS gives no pictures without its permission. The person is told, once, and the work goes on by the names of the controls. */
  private blinded(error: unknown): void {
    if (codeOf(error) !== "os_cua_screen_permission" || this.how === "names") return;
    this.how = "names";
    this.row({ kind: "problem", text: "没有屏幕录制权限，看不到画面，先只按控件的名字来做。要让它看画面：到「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」允许 Xueness，再重新打开 Xueness。",
      detail: "Screen recording is not allowed, so there is no picture; it goes on by the names of the controls. To let it see: allow Xueness under System Settings > Privacy & Security > Screen & System Audio Recording, then reopen Xueness." });
  }
  /** Reads the window again. The model still points in the picture it was given. */
  private async look(): Promise<Screen> {
    const { signal } = this.control, read = (wanted: string | null): Promise<Screen> => readScreen(this.ports.desktop, { wanted, follow: this.follow, signal, ...(this.options.whole ? { empty: () => this.display(null) } : {}) });
    let screen: Screen;
    try { screen = await read(this.wanted); } catch (error) {
      // The window closed or changed under us: whatever is in front now is where things go on.
      if (!this.wanted || codeOf(error) !== "os_cua_window_changed") throw error;
      this.wanted = null; screen = await read(null);
    }
    this.wanted = screen.dialogOf ?? screen.window.id;
    const old = this.screen;
    this.screen = old && (old.display || old.window.id === screen.window.id) ? withPicture(screen, old.picture, old.display) : screen;
    return this.screen;
  }

  private async reply(screen: Screen): Promise<{ lines: number; prose: string; acted: boolean; cut: boolean }> {
    const { mode, model } = this.options, shown = this.how !== "names" && !!screen.picture, space = shown ? spaceOf(this.how) : "pixels", stop = new AbortController(), started = performance.now(), cut = this.cut = new AbortController();
    const parser = new LineParser({ width: screen.width, height: screen.height, elements: tableOf(screen), windows: this.ports.desktop.platform !== "darwin" }, space);
    const message = turnMessage(screen, { request: this.options.request, said: this.said, before: this.options.before, notes: this.notes, ran: this.ran, changes: this.effect ? describeChanges(this.effect.changes) : null, feedback: this.feedback, held: [...this.gate.held, ...(this.gate.mouse ? ["mouse"] : [])], turn: this.turn, maxTurns: this.options.maxTurns, mode, space, zoomed: this.zoom }, shown);
    this.feedback = []; this.zoom = null; this.effect = null; this.failed = false; this.wrote = []; this.turned = false; this.foreign = false; this.byNames = 0;
    this.to("thinking");
    const queue: Parsed[] = [];
    let ended = false, wake: () => void = () => {}, broken: unknown = null;
    const signal = AbortSignal.any([this.control.signal, stop.signal, cut.signal]);
    cut.signal.addEventListener("abort", () => wake(), { once: true });
    const asking = this.ports.ask!(model, [{ role: "system", content: systemPrompt({ mode, platform: this.ports.desktop.platform, space, picture: shown, whole: screen.display !== null }) }, message], { signal, maxOutputTokens: MAX_OUTPUT, ...(this.options.quick ? { quick: true } : {}), onText: (text) => { queue.push(...parser.feed(text)); wake(); } })
      .then(() => { queue.push(...parser.flush()); }, (error: unknown) => { if (!stop.signal.aborted && !cut.signal.aborted) broken = error; }).finally(() => { ended = true; this.timing.reply = Math.round(performance.now() - started); wake(); });
    let lines = 0, acted = 0, spoke = "", looked = false;
    try {
      for (;;) {
        this.control.signal.throwIfAborted();
        if (this.hush) await Promise.race([this.hush.until, new Promise<void>((resolve) => { this.control.signal.addEventListener("abort", () => resolve(), { once: true }); })]);
        if (cut.signal.aborted) break;
        const parsed = queue.shift();
        if (!parsed) { if (ended) break; await new Promise<void>((resolve) => { wake = resolve; if (queue.length || ended || cut.signal.aborted) resolve(); }); continue; }
        lines += 1;
        if (this.timing.firstLine === null) { const { waited, asked } = this.timing, took = Math.round(performance.now() - started); this.timing.firstLine = took; this.timing.waited = Math.round((waited * asked + took) / (asked + 1)); this.timing.asked = asked + 1; }
        if (isRejected(parsed)) { this.row({ kind: "line", text: parsed.raw, state: "refused", detail: parsed.reason }); this.feedback.push(`not run: ${parsed.raw}: ${parsed.reason}`); this.failed = true; continue; }
        if (parsed.verb === "say" || parsed.verb === "answer") spoke = parsed.args.text as string;
        if (parsed.verb === "inspect") looked = true;
        if (MUTATING.has(parsed.verb) && !FREE.has(parsed.verb)) acted += 1; else if (FREE.has(parsed.verb)) acted ||= 1;
        if (acted > MAX_LINES) { this.feedback.push(`only ${MAX_LINES} lines run in one turn; write the rest after the next screenshot`); break; }
        if (this.turned && parsed.verb !== "done") { await this.settled(); this.turned = false; this.foreign = true; }
        if (this.foreign && !ANYWHERE.has(parsed.verb)) { this.feedback.push(`not run: ${parsed.raw}: another screen is in front now, and numbers and places of the old one mean nothing there`); break; }
        if (this.foreign && (parsed.verb === "type" || parsed.verb === "press") && !focusOf(this.screen!)) { this.feedback.push(`not run: ${parsed.raw}: it is not known yet what has the keyboard there`); break; }
        if (await this.line(parsed)) { if (this.outcome) break; continue; }
        // What was opened is there; whatever goes by a name can go on.
        if (this.outcome || this.failed || !this.turned) break;
      }
    } finally { stop.abort(new Error("the turn is over")); await asking; }
    if (cut.signal.aborted) return { lines, prose: "", acted: acted > 0, cut: true };
    if (broken && !this.control.signal.aborted) throw broken;
    // Only words, and nothing left to do: the person is asked for something, or the question is answered.
    if (!this.outcome && spoke && !acted && !looked && !this.failed) this.end(mode === "show" ? "answered" : "asks", spoke);
    return { lines, prose: parser.prose.join("\n").trim(), acted: acted > 0, cut: false };
  }

  private scene(command: Command, screen: Screen): Scene {
    const { args, verb } = command, at = (x: number, y: number): Element[] => { const point = toWindow(screen, x, y); return elementsAt(screen, point.x, point.y); };
    const targets = args.element ? [args.element as Element] : verb === "drag" ? [...at(args.x1, args.y1), ...at(args.x2, args.y2)] : typeof args.x === "number" ? at(args.x, args.y) : this.pointer && (verb === "release" || verb === "hold") ? at(...this.pointer) : [];
    return { request: [this.options.request, ...this.said].join("\n"), app: screen.window.exe || screen.window.app, windows: this.ports.desktop.platform !== "darwin", screen: screen.elements, targets, focus: this.caret ?? focusOf(screen), ...(unseenPage(screen, this.ports.desktop.platform) ? { unseen: true } : {}) };
  }

  /** One line. False ends the turn. */
  private async line(command: Command): Promise<boolean> {
    const { verb, args } = command;
    if (this.options.mode === "show" && !GUIDE_VERBS.has(verb) && !SHOW_VERBS.has(verb)) { this.row({ kind: "line", text: command.raw, state: "refused", detail: "teaching" }); this.feedback.push(`not run: ${command.raw}: in teaching mode the user does this`); return true; }
    switch (verb) {
      case "say": this.row({ kind: "say", text: args.text }); return true;
      case "answer": this.row({ kind: "answer", text: args.text }); return true;
      case "note": this.notes.push(args.text); this.notes = this.notes.slice(-20); return true;
      case "task": return true;
      case "wait": await sleep(args.ms, this.control.signal); return true;
      case "until": return this.until(command);
      case "named": return this.toName(command);
      case "inspect": return this.inspect(command);
      case "done": {
        if (this.failed) { this.feedback.push("done was not accepted: a line of this turn did not run; look at the screen and go on"); return false; }
        // The next look decides whether that is so.
        if (this.dirty) { this.claimed = args.text; return false; }
        this.row({ kind: "say", text: args.text }); this.end("done", args.text); return false;
      }
      default:
    }
    if (ALL_DRAW_VERBS.has(verb) || verb === "point_at" || verb === "el_point" || verb === "point") return this.draw(command);
    return this.act(command);
  }

  /** Waits for words to come up, and goes on the moment they do. */
  private async until(command: Command): Promise<boolean> {
    const wanted = plainName(command.args.text), row = this.row({ kind: "line", text: command.raw, state: "running" }), there = (screen: Screen): boolean => screen.elements.some((el) => el.point && (plainName(elementName(el)).includes(wanted) || plainName(String(el.value ?? "")).includes(wanted)));
    this.step = { verb: "wait", name: command.args.text }; this.ports.changed();
    for (const from = performance.now(); performance.now() - from < UNTIL_MS;) {
      if (there(await this.look())) { row.state = "done"; this.ports.changed(); return true; }
      await sleep(POLL_MS, this.control.signal);
    }
    row.state = "failed"; row.detail = "never"; this.failed = true; this.clean = false; this.ports.changed();
    this.feedback.push(`${command.raw}: these words did not come up within ${UNTIL_MS / 1000} s`);
    return false;
  }
  /**
   * A line that says by name what it is for, perhaps on a screen the model has not seen. It is looked up on the screen of this
   * moment and waited for if it is not there yet; then it is an ordinary line with its number and passes the gate as one.
   */
  private async toName(command: Command): Promise<boolean> {
    const { do: what, name, text } = command.args, wish: Wish = { do: what, name, ...(text !== undefined ? { text } : {}), said: command.raw };
    let screen = this.dirty ? await this.settled() : this.screen!, steps = stepsFor(wish, screen);
    for (const from = performance.now(); !steps && performance.now() - from < NAMED_MS;) { await sleep(POLL_MS, this.control.signal); screen = await this.look(); steps = stepsFor(wish, screen); }
    const lost = (why: string): boolean => { this.failed = true; this.row({ kind: "line", text: command.raw, state: "skipped", detail: "unnamed" }); this.feedback.push(`not run: ${command.raw}: ${why}`); return false; };
    if (!steps) return lost(`nothing on the screen goes by exactly that name, or more than one thing does; use the list`);
    for (const step of steps) {
      if (step.already) continue;
      if (!await this.numbered(step.line, screen)) return false;
      if (!step.then) continue;
      screen = await this.settled();
      const choice = choiceIn(screen, step.then);
      if (!choice) return lost(`"${step.then}" is not in that list; the list is open now`);
      if (!await this.numbered(`press #${choice.n}`, screen)) return false;
    }
    this.byNames += 1;
    return !this.turned;
  }
  /** A line made here, with a number of this very screen. False: it did not run. */
  private async numbered(line: string, screen: Screen): Promise<boolean> {
    const command = parseLine(line, { width: screen.width, height: screen.height, elements: tableOf(screen), windows: this.ports.desktop.platform !== "darwin" });
    if (!command || isRejected(command)) { this.failed = true; if (command) this.feedback.push(`not run: ${line}: ${command.reason}`); return false; }
    await this.act(command);
    return !this.failed && !this.outcome;
  }

  private async inspect(command: Command): Promise<boolean> {
    const { x, y, w, h } = command.args, screen = this.screen!;
    if (this.how === "names" || !screen.picture) { this.feedback.push("inspect needs a screenshot"); return true; }
    const region = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), width: Math.max(1, Math.round(Math.min(w, screen.width - x))), height: Math.max(1, Math.round(Math.min(h, screen.height - y))) };
    // The part is cut out of the window or the screen itself, in its own points.
    const part = { x: Math.round(region.x * screen.scaleX), y: Math.round(region.y * screen.scaleY), width: Math.max(1, Math.round(region.width * screen.scaleX)), height: Math.max(1, Math.round(region.height * screen.scaleY)) };
    const seen: Picture | null = await this.ports.desktop.picture({ ...(screen.display ? { displayId: screen.display.id } : { windowId: screen.window.id }), region: part }, this.control.signal).catch(() => null);
    this.row({ kind: "line", text: command.raw, state: seen ? "done" : "failed" });
    if (seen) this.zoom = { base64: seen.pngBase64, what: `x ${region.x} to ${region.x + region.width}, y ${region.y} to ${region.y + region.height}` }; else this.feedback.push("that region could not be read");
    return false;
  }

  private draw(command: Command): boolean {
    if (command.verb === "clear") this.marks.length = 0;
    else {
      const el = command.args.element as Element | undefined, { element: _element, table: _table, ...args } = command.args;
      const onto = (x: number, y: number, w: number, h: number): { onto: { x: number; y: number; w: number; h: number } } => { const from = toPicture(this.screen!, x, y), to = toPicture(this.screen!, x + w, y + h); return { onto: { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y } }; }, point = el?.point ? toPicture(this.screen!, el.point.x, el.point.y) : null;
      // A mark on an element is drawn where the element is.
      this.marks.push({ verb: command.verb.replace(/^el_/, ""), args: { ...args, ...(el?.box ? onto(el.box.x, el.box.y, el.box.w, el.box.h) : point ? { onto: { x: point.x - 12, y: point.y - 12, w: 24, h: 24 } } : {}) } });
      if (this.marks.length > 24) this.marks.shift();
    }
    this.ports.changed();
    return true;
  }

  private async act(command: Command): Promise<boolean> {
    let screen = this.screen!;
    // Ctrl+Esc is the Windows key by another name: the Start menu then stands in front of the window being worked.
    if (command.verb === "press" && this.ports.desktop.platform === "win32" && [...command.args.keys as string[]].sort().join() === "control,escape") { this.failed = true; this.row({ kind: "line", text: command.raw, state: "refused", detail: "start-menu" }); this.feedback.push(`not run: ${command.raw}: the Start menu is not available; open a program with open "Name"`); return false; }
    // A place in the picture says nothing about what lies there by now, so the program gets longer to show its next page.
    this.to("acting"); await this.answered("x" in command.args || "x1" in command.args ? SETTLE_MS + STILL_MS : SETTLE_MS);
    // Something of this turn already ran: what the line lands on is looked up again before it is judged.
    if (this.dirty && !RESTFUL.has(command.verb) && !this.known(command, screen)) {
      const pictured = screen.window.id;
      screen = await this.look();
      const el = command.args.element as Element | undefined;
      if (screen.window.id !== pictured && !screen.display && ("x" in command.args || "x1" in command.args)) return this.lost(command);
      if (el) { const now = sameElement(el, screen); if (!now) return this.lost(command); command.args.element = now; }
    }
    const there = await this.reach(command, screen);
    if (!there) return false;
    screen = there;
    const key = command.verb === "open" ? `open ${String(command.args.text).trim().toLowerCase()}` : `${command.verb} ${describeCommand(command)}`, idle = this.idle.get(key);
    if (idle && (idle.print === ALWAYS || !this.dirty && idle.print === fingerprint(screen) && idle.times >= STEADY[command.verb]!)) return this.again(command, key, idle.print === ALWAYS);
    const targets = command.verb === "open" ? await this.targets(command) : [], said = String(command.args.text ?? "");
    if (targets[0]) command.args.text = targets[0].name;
    const row = this.row({ kind: "line", text: command.raw, state: "running" });
    this.wrote.push({ key, row });
    for (let at = 0; ; at += 1) {
      const more = targets[at + 1], went = await this.carry(command, screen, row, !!more);
      if (went === "next") { command.args.text = more!.name; continue; }
      if (went === "missing") this.idle.set(key, { print: ALWAYS, times: 1 });
      // Opened under its real name: that is said beside the one the person used.
      if (row.state === "done" && targets.length && String(command.args.text).toLowerCase() !== said.trim().toLowerCase()) { row.detail = `as:${command.args.text as string}`; this.ran.push(`${this.ran.pop()!} (it is ${quote(String(command.args.text))})`); }
      return went === "on";
    }
  }
  /**
   * On a picture of the whole screen a point may lie in another window. The work goes on there: its controls are read before
   * the line is judged, so that a press on "Pay" is one in every window. Null: no window is there.
   */
  private async reach(command: Command, screen: Screen): Promise<Screen | null> {
    const { args } = command, x = args.x ?? args.x1, y = args.y ?? args.y1;
    if (!screen.display || args.element || typeof x !== "number" || typeof y !== "number" || this.gate.mouse) return screen;
    const point = toWindow(screen, x, y), { bounds } = screen.window, windows = seenWindows(await this.ports.desktop.windows(this.control.signal)), under = windowAt(windows, point.x + bounds.x, point.y + bounds.y);
    if (under?.id === screen.window.id && screen.window.id) return screen;
    if (!under) {
      this.failed = true; this.row({ kind: "line", text: command.raw, state: "refused", detail: "no-window" });
      this.feedback.push(`not run: ${command.raw}: no window is there. The taskbar, the Dock and the desktop take no clicks; open or switch to an app with open "Name"`);
      return null;
    }
    this.wanted = under.id; this.follow = false;
    return this.look();
  }
  /** What a name said for `open` may mean here. */
  private async targets(command: Command): Promise<Target[]> {
    const { desktop } = this.ports, name = String(command.args.text), browser = isAnyBrowser(name) ? await desktop.browser?.().catch(() => null) ?? null : null;
    return targetsOf(name, { platform: desktop.platform, browser });
  }
  /** The same line on the same screen: it is not done again, and both sides are told why. A third time ends it. */
  private again(command: Command, key: string, missing: boolean): boolean {
    const times = (this.refusals.get(key) ?? 0) + 1; this.refusals.set(key, times);
    if (times > 1) { this.wrote.push({ key, row: this.row({ kind: "line", text: command.raw, state: "skipped", detail: missing ? "missing" : "same" }) }); this.end("stuck", "", { line: command.raw, times: times + 1, ...(missing ? { missing: true } : {}) }); return false; }
    this.failed = true; this.wrote.push({ key, row: this.row({ kind: "line", text: command.raw, state: "skipped", detail: missing ? "missing" : "same" }) });
    this.feedback.push(missing ? `not run: ${command.raw}: this did not open before and will not now. ${this.others()}. If nothing here fits what the user means, tell them with say "..." and stop` : `not run: ${command.raw}: you already did exactly this and nothing on the screen changed. Do something else: another element of the list, a key, or ${this.others()}`);
    return false;
  }
  private others(): string { const open = this.screen?.others.slice(0, 6).map((win) => `"${programOf(win)}"`) ?? []; return `open another, specific target: a full address such as open "https://www.example.com", or the exact name of an installed app${open.length ? `; open now: ${[...new Set(open)].join(", ")}` : ""}`; }

  /** Judges one line against the screen, asks when the gate says so, and does it. "next": not found under this name, and there is another. */
  private async carry(command: Command, seen: Screen, row: LogRow, another: boolean): Promise<"on" | "end" | "next" | "missing"> {
    const { signal } = this.control;
    let screen = seen;
    const what = describeCommand(command), scene = this.scene(command, screen), verdict = this.gate.assess(command, scene);
    if (command.args.element || scene.targets[0]) row.what = what;
    const settle = (state: LineState, detail?: string): void => { row.state = state; if (detail) row.detail = detail; this.ports.changed(); };
    if (verdict.action !== "allow") this.clean = false;
    if (verdict.action === "refuse" || verdict.action === "ask" && this.declined.has(what)) {
      row.why = verdict.why; settle("refused", explain(verdict)); this.failed = true;
      this.feedback.push(`refused: ${what}: ${verdict.action === "refuse" ? explain(verdict) : "the user already said no to this"}. Do not try another way`);
      const times = (this.refusals.get(what) ?? 0) + 1; this.refusals.set(what, times);
      // Told twice, and it comes a third time: it will not find anything better.
      if (times >= MAX_REFUSED) this.end("stuck", "", { line: command.raw, times, refused: true });
      return "end";
    }
    if (verdict.action === "ask") {
      row.why = verdict.why; settle("asking", verdict.what);
      const yes = await this.asked(what, verdict, screen);
      if (yes === null) { settle("skipped", "said"); this.failed = true; this.feedback.push(`not run: ${what}: the user did not answer yes but said something else; go by that`); return "end"; }
      if (!yes) {
        this.declined.add(what); settle("declined"); this.failed = true;
        this.feedback.push(`the user said no to: ${what}. Do not try another way; ask with say "..." or go on without it`);
        return "end";
      }
      // The person answered somewhere else on the screen; the window may have changed meanwhile.
      const now = await this.look(), el = command.args.element as Element | undefined, same = el ? sameElement(el, now) : null;
      if (el && !same || !el && JSON.stringify(this.scene(command, now).targets.map((t) => [t.role, t.title])) !== JSON.stringify(scene.targets.map((t) => [t.role, t.title]))) { settle("failed", "changed"); this.lost(command); return "end"; }
      if (same) command.args.element = same;
      screen = now; settle("running"); this.to("acting");
    }
    try {
      if (!this.dirty) this.base = screen;
      this.step = this.stepOf(command, screen);
      const done = await perform(this.ports.desktop, command, screen, this.gate, signal);
      this.gate.ran(command); this.did.push(ranOf(command));
      if (typeof command.args.x === "number") this.pointer = [command.args.x, command.args.y]; else if (command.verb === "drag") this.pointer = [command.args.x2, command.args.y2];
      this.ran.push(what); this.dirty ||= MUTATING.has(command.verb) || command.verb === "release"; settle("done");
      if (command.verb === "el_type" || command.verb === "el_focus") this.caret = command.args.element as Element; else if (!KEEPS_FOCUS.has(command.verb)) this.caret = null;
      if (MUTATING.has(command.verb)) this.follow = !done.window;
      this.actedAt = performance.now();
      if (done.window) this.wanted = done.window;
      if (done.big) { this.big = true; this.turned = true; if (!done.window) this.wanted = null; return "end"; }
      return "on";
    } catch (error) {
      if (this.stopped) { settle("skipped"); throw error; }
      const message = error instanceof GeodesicError ? error.en : messageOf(error), missing = command.verb === "open" && ["open", "os_cua_app_not_found"].includes(codeOf(error));
      if (missing && another) return "next";
      settle("failed", error instanceof GeodesicError ? error.zh : missing ? "missing" : codeOf(error) || message); this.failed = true; this.clean = false; this.dirty = true; this.actedAt = performance.now();
      this.feedback.push(`failed: ${missing ? row.text : what}: ${message}${missing ? ` ${this.others()}` : ""}`);
      return missing ? "missing" : "end";
    }
  }
  /**
   * Something ran since the last look, and still it is known what this line lands on: text and keys go where the caret was
   * just put, a combination means the same everywhere, and a button with a name of its own is checked for that name right
   * before it is pressed. "Continue" and its like mean what stands around them, so for those the window is read again.
   */
  private known(command: Command, screen: Screen): boolean {
    const el = command.args.element as Element | undefined;
    if (command.verb === "type") return !!this.caret;
    if (command.verb === "press") { const keys = command.args.keys as string[]; return !!this.caret || keys.length > 1 && keys.some((key) => ["control", "cmd", "option"].includes(key)); }
    return command.verb === "el_press" && !!el?.rid && !!elementName(el) && !el.dialog && !genericConfirm(elementName(el)) && this.gate.assess(command, this.scene(command, screen)).action === "allow";
  }
  private lost(command: Command): boolean {
    this.failed = true;
    this.feedback.push(`not run: ${command.raw}: the screen changed and that is no longer there; use the new list`);
    this.row({ kind: "line", text: command.raw, state: "skipped" });
    return false;
  }

  /** Null: the person said something else instead of answering. */
  private async asked(line: string, verdict: Verdict, screen: Screen): Promise<boolean | null> {
    this.question = { id: this.next, line, why: verdict.why, what: verdict.what ?? "", app: programOf(screen.window), window: screen.window.title, at: Date.now() }; this.next += 1;
    this.to("waiting"); this.ports.changed();
    const cut = this.cut?.signal;
    try { return await this.ports.confirm(this.question, cut ? AbortSignal.any([this.control.signal, cut]) : this.control.signal); } catch (error) { if (cut?.aborted && !this.control.signal.aborted) return null; throw error; } finally { this.question = null; this.ports.changed(); }
  }

  /**
   * What the request names is on the screen: it is pressed and filled in without a model. False: the rest is for the model,
   * which is told what already ran.
   */
  private async byName(wishes: readonly Wish[]): Promise<boolean> {
    const already: string[] = [], zh = /\p{Script=Han}/u.test(this.options.request);
    let screen: Screen;
    try { screen = await this.settled(); } catch (error) { if (codeOf(error) === "no_window") return false; throw error; }
    /** True: it ran. Null: it is over. */
    const run = async (line: string): Promise<boolean | null> => {
      const command = parseLine(line, { width: screen.width, height: screen.height, elements: tableOf(screen), windows: this.ports.desktop.platform !== "darwin" }), before = this.log.length;
      if (!command || isRejected(command)) return false;
      this.failed = false;
      await this.act(command);
      if (this.outcome) return null;
      if (!this.failed) return true;
      const row = this.log[before];
      this.wrote = [];
      if (row?.state === "failed" && this.ports.ask) { this.failed = false; return false; }
      this.end(row?.state === "failed" ? "failed" : "stopped", row?.detail ?? ""); return null;
    };
    for (const wish of wishes) {
      const steps = stepsFor(wish, screen);
      if (!steps) return false;
      for (const step of steps) {
        if (step.already) { already.push(elementName(step.element)); continue; }
        const went = await run(step.line);
        if (went !== true) return went === null;
        if (!step.then) continue;
        screen = await this.settled();
        const choice = choiceIn(screen, step.then), chosen = choice ? await run(`press #${choice.n}`) : false;
        if (chosen !== true) return chosen === null;
      }
      if (this.dirty) screen = await this.settled();
    }
    if (this.options.rest) return false;
    if (this.did.length && this.effect && nothingChanged(this.effect.changes)) {
      this.unchanged(this.wrote, fingerprint(screen));
      if (this.ports.ask) return false;
    }
    const was = already.map((name) => zh ? `「${name}」本来就是这样` : `“${name}” already was`).join(zh ? "，" : ", "), text = this.did.length ? [told(this.options.request, this.did), was].filter(Boolean).join(zh ? "，" : "; ") : was;
    this.row({ kind: "say", text }); this.end("done", text);
    return true;
  }

  /** The window and where it is, without what is in it. */
  private async place(): Promise<Screen> {
    const windows = seenWindows(await this.ports.desktop.windows(this.control.signal)), window = chooseWindow(windows, this.wanted);
    if (!window) return this.look();
    this.wanted = window.id; this.screen = screenOf({ window, nodes: [], truncated: false }, null, windows); return this.screen;
  }
  /** What needs no model. False: it could not be done this way, the model takes it. */
  private async instant(written: readonly string[]): Promise<boolean> {
    // A scroll needs the place of the window and nothing in it, so its controls are not read.
    const screen = written.every((line) => /^scroll\s/.test(line)) ? await this.place() : await this.look(), print = fingerprint(screen);
    for (const line of written) {
      const command = parseLine(line, { width: screen.width, height: screen.height, windows: this.ports.desktop.platform !== "darwin" });
      if (!command || isRejected(command)) return false;
      const before = this.log.length;
      if (!await this.act(command) && this.failed) {
        const row = this.log[before];
        if (row?.state === "failed" && this.ports.ask) { this.failed = false; this.wrote = []; return false; }
        this.end(row?.state === "failed" ? "failed" : "stopped", row?.detail ?? ""); return true;
      }
      // It says it opened, and nothing came up: that is not done, and the model gets to find another way.
      if (command.verb === "open" && fingerprint(await this.settled()) === print) {
        this.unchanged(this.wrote, print);
        this.feedback.push(`${command.raw} ran and nothing on the screen changed. ${this.others()}`);
        return !this.ports.ask;
      }
    }
    return true;
  }
}
