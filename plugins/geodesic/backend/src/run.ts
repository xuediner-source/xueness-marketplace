/**
 * One request, from its words to its end: look at the window, let the model write lines, carry each one out as soon as it is
 * complete, look again. Every line passes the gate at the moment it would run, against what is on the screen by then.
 */
import { createHash } from "node:crypto";
import { perform, sameElement } from "./act.ts";
import { genericConfirm } from "./asks.ts";
import { ALL_DRAW_VERBS } from "./draw.ts";
import { type Command, describeCommand, type Element, elementName, GUIDE_VERBS, isRejected, LineParser, MUTATING, type Parsed, parseLine, quote, SHOW_VERBS } from "./lines.ts";
import { explain, Gate, isBrowserApp, type Scene, type Verdict } from "./gate.ts";
import { isAnyBrowser, type Target, targetsOf } from "./names.ts";
import { MAX_LINES_PER_TURN, type Mode, systemPrompt, turnMessage } from "./prompt.ts";
import { displayOf, elementsAt, fingerprint, focusOf, readScreen, seenWindows, tableOf, toPicture, toWindow, unseenPage, whereabouts, windowAt, withPicture } from "./screen.ts";
import { MAX_OUTPUT, type Sight, spaceOf } from "./sight.ts";
import { type Desktop, type Dict, type Display, GeodesicError, type HostPorts, isDict, type ModelChoice, type Picture, programOf, type Screen, type Win } from "./types.ts";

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
export interface RunOptions { request: string; mode: Mode; model: ModelChoice | null; /** How this model is shown the window; for a new one that takes a request of its own. */ sight(signal: AbortSignal): Promise<Sight>; maxTurns: number; /** The bot that asked for it, not the person. */ by?: string; window: string | null; /** The model sees the whole screen and may go from window to window. */ whole?: boolean; before: readonly string[]; instant?: readonly string[] }

const SETTLE_MS = 90, STILL_MS = 160, STILL_TRIES = 12, MAX_LINES = MAX_LINES_PER_TURN + 4, MAX_STUCK = 2, MAX_STUCK_MOVING = 4, MAX_EMPTY = 2, MAX_REFUSED = 3, MAX_SAME_PLACE = 6, HOLD_MS = 20_000;
/** Carried out again only when something else has changed meanwhile. A button may be meant to be pressed twice, so it gets one more try. */
const STEADY: Readonly<Record<string, number>> = { open: 1, scroll: 1, el_press: 2, click: 2, double: 2 };
/** For a line that can never work: no such program. */
const ALWAYS = "*";
/** After these nothing on the screen decides what the next line means: no need to look again first. */
const CALM = new Set(["el_type", "el_focus", "move", "scroll", "open"]);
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
  timing: { look: number; firstLine: number | null; reply: number | null } = { look: 0, firstLine: null, reply: null };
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
  private big = false;
  private failed = false;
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
  private to(phase: Phase): void { if (this.phase !== phase) { this.phase = phase; this.ports.changed(); } }
  private end(ending: Ending, text: string, more: Partial<Outcome> = {}): Outcome { this.outcome ??= { ending, text, ...more }; return this.outcome; }

  async go(): Promise<Outcome> {
    const { signal } = this.control, { desktop } = this.ports;
    try {
      this.gate.begin();
      await desktop.enter("look");
      await desktop.aside();
      if (this.options.instant && await this.instant(this.options.instant)) return this.outcome ?? this.end("done", "");
      if (!this.ports.ask) throw new GeodesicError(503, "no_model", "还没有可以用的模型，先在设置里加一个", "There is no model to use yet; add one in Settings");
      this.to("trying");
      this.how = await this.options.sight(signal);
      const places = new Map<string, number>(), pictures = new Set<string>();
      let empty = 0, stuck = 0, last = "", print = "", shot = "";
      for (this.turn = 1; this.turn <= this.options.maxTurns; this.turn += 1) {
        this.to("reading");
        const screen = await this.settled(), now = fingerprint(screen), seen = screen.picture?.pngBase64 ?? "", wrote = this.wrote, keys = wrote.map((row) => row.key).join("\n");
        const same = now === print, still = same && seen === shot;
        if (still) this.unchanged(wrote, now);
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
    if (this.dirty) await sleep(STILL_MS, signal);
    let screen = await this.look();
    if (!this.ports.primed.has(screen.window.id)) {
      this.ports.primed.add(screen.window.id);
      if (isBrowserApp(screen.window.exe || screen.window.app)) { await sleep(STILL_MS, signal); screen = await this.look(); }
    }
    if (this.dirty) {
      let print = fingerprint(screen);
      const moving = (): boolean => this.big || print === was || screen.elements.length < (before?.elements.length ?? 0) * 0.6;
      for (let tries = this.big ? STILL_TRIES : 2; tries > 0 && moving(); tries -= 1) {
        await sleep(STILL_MS * 2, signal);
        screen = await this.look();
        const now = fingerprint(screen);
        if (now === print) break;
        print = now;
      }
    }
    this.dirty = false; this.big = false; this.caret = null;
    // A window that cannot be pictured is still worked by the names of its controls.
    const failed = (error: unknown): null => { if (signal.aborted) throw error; this.blinded(error); return null; };
    let display = this.how !== "names" ? await this.display(screen.window.id ? screen.window : null) : null, picture = display ? await desktop.picture({ displayId: display.id }, signal).catch(failed) : null;
    if (!picture) { display = null; picture = this.how !== "names" && screen.window.id ? await desktop.picture({ windowId: screen.window.id }, signal).catch(failed) : null; }
    this.screen = withPicture(screen, picture, display);
    this.timing = { look: Math.round(performance.now() - started), firstLine: null, reply: null };
    this.ports.changed();
    return this.screen;
  }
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
    const message = turnMessage(screen, { request: this.options.request, said: this.said, before: this.options.before, notes: this.notes, ran: this.ran, feedback: this.feedback, held: [...this.gate.held, ...(this.gate.mouse ? ["mouse"] : [])], turn: this.turn, maxTurns: this.options.maxTurns, mode, space, zoomed: this.zoom }, shown);
    this.feedback = []; this.zoom = null; this.failed = false; this.wrote = [];
    this.to("thinking");
    const queue: Parsed[] = [];
    let ended = false, wake: () => void = () => {}, broken: unknown = null;
    const signal = AbortSignal.any([this.control.signal, stop.signal, cut.signal]);
    cut.signal.addEventListener("abort", () => wake(), { once: true });
    const asking = this.ports.ask!(model, [{ role: "system", content: systemPrompt({ mode, platform: this.ports.desktop.platform, space, picture: shown, whole: screen.display !== null }) }, message], { signal, maxOutputTokens: MAX_OUTPUT, onText: (text) => { queue.push(...parser.feed(text)); wake(); } })
      .then(() => { queue.push(...parser.flush()); }, (error: unknown) => { if (!stop.signal.aborted && !cut.signal.aborted) broken = error; }).finally(() => { ended = true; this.timing.reply = Math.round(performance.now() - started); wake(); });
    let lines = 0, acted = 0, spoke = "", looked = false;
    try {
      for (;;) {
        this.control.signal.throwIfAborted();
        if (this.hush) await Promise.race([this.hush.until, new Promise<void>((resolve) => { this.control.signal.addEventListener("abort", () => resolve(), { once: true }); })]);
        if (cut.signal.aborted) break;
        const parsed = queue.shift();
        if (!parsed) { if (ended) break; await new Promise<void>((resolve) => { wake = resolve; if (queue.length || ended || cut.signal.aborted) resolve(); }); continue; }
        lines += 1; this.timing.firstLine ??= Math.round(performance.now() - started);
        if (isRejected(parsed)) { this.row({ kind: "line", text: parsed.raw, state: "refused", detail: parsed.reason }); this.feedback.push(`not run: ${parsed.raw}: ${parsed.reason}`); this.failed = true; continue; }
        if (parsed.verb === "say" || parsed.verb === "answer") spoke = parsed.args.text as string;
        if (parsed.verb === "inspect") looked = true;
        if (MUTATING.has(parsed.verb) && !FREE.has(parsed.verb)) acted += 1; else if (FREE.has(parsed.verb)) acted ||= 1;
        if (acted > MAX_LINES) { this.feedback.push(`only ${MAX_LINES} lines run in one turn; write the rest after the next screenshot`); break; }
        if (!await this.line(parsed) || this.outcome) break;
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
      case "inspect": return this.inspect(command);
      case "done": {
        if (this.failed) { this.feedback.push("done was not accepted: a line of this turn did not run; look at the screen and go on"); return false; }
        if (this.dirty) { this.feedback.push("you wrote done before seeing the result: if the screen shows the task is complete, write done; else go on"); return false; }
        this.row({ kind: "say", text: args.text }); this.end("done", args.text); return false;
      }
      default:
    }
    if (ALL_DRAW_VERBS.has(verb) || verb === "point_at" || verb === "el_point" || verb === "point") return this.draw(command);
    return this.act(command);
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
    this.to("acting");
    // Something of this turn already ran: what the line lands on is looked up again before it is judged.
    if (this.dirty && !CALM.has(command.verb) && !this.known(command, screen)) {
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
      const done = await perform(this.ports.desktop, command, screen, this.gate, signal);
      this.gate.ran(command);
      if (typeof command.args.x === "number") this.pointer = [command.args.x, command.args.y]; else if (command.verb === "drag") this.pointer = [command.args.x2, command.args.y2];
      this.ran.push(what); this.dirty ||= MUTATING.has(command.verb) || command.verb === "release"; settle("done");
      if (command.verb === "el_type" || command.verb === "el_focus") this.caret = command.args.element as Element; else if (!KEEPS_FOCUS.has(command.verb)) this.caret = null;
      if (MUTATING.has(command.verb)) this.follow = !done.window;
      if (done.window) this.wanted = done.window;
      if (done.big) { this.big = true; if (!done.window) this.wanted = null; return "end"; }
      await sleep(SETTLE_MS, signal);
      return "on";
    } catch (error) {
      if (this.stopped) { settle("skipped"); throw error; }
      const message = error instanceof GeodesicError ? error.en : messageOf(error), missing = command.verb === "open" && ["open", "os_cua_app_not_found"].includes(codeOf(error));
      if (missing && another) return "next";
      settle("failed", error instanceof GeodesicError ? error.zh : missing ? "missing" : codeOf(error) || message); this.failed = true; this.dirty = true;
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

  /** What needs no model. False: it could not be done this way, the model takes it. */
  private async instant(written: readonly string[]): Promise<boolean> {
    const screen = await this.look(), print = fingerprint(screen);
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
