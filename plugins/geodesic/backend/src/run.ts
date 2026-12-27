/**
 * One request, from its words to its end: look at the window, let the model write lines, carry each one out as soon as it is
 * complete, look again. Every line passes the gate at the moment it would run, against what is on the screen by then.
 */
import { perform, sameElement } from "./act.ts";
import { genericConfirm } from "./asks.ts";
import { ALL_DRAW_VERBS } from "./draw.ts";
import { type Command, describeCommand, type Element, elementName, GUIDE_VERBS, isRejected, LineParser, modelSpace, MUTATING, type Parsed, parseLine, SHOW_VERBS } from "./lines.ts";
import { explain, Gate, isBrowserApp, type Scene, type Verdict } from "./gate.ts";
import { MAX_LINES_PER_TURN, type Mode, systemPrompt, turnMessage } from "./prompt.ts";
import { elementsAt, fingerprint, focusOf, readScreen, tableOf, withPicture } from "./screen.ts";
import { type Desktop, type Dict, GeodesicError, type HostPorts, isDict, type ModelChoice, type Picture, programOf, type Screen } from "./types.ts";

export type LineState = "running" | "done" | "failed" | "asking" | "refused" | "declined" | "skipped";
export interface LogRow { id: number; at: number; kind: "line" | "say" | "answer" | "you" | "problem"; text: string; what?: string; state?: LineState; why?: Verdict["why"]; detail?: string; turn: number }
export interface Question { id: number; line: string; why: Verdict["why"]; what: string; app: string; window: string; at: number }
export type Phase = "reading" | "thinking" | "acting" | "waiting" | "over";
export type Ending = "done" | "answered" | "asks" | "stopped" | "stuck" | "limit" | "failed";
export interface Outcome { ending: Ending; text: string }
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
export interface RunOptions { request: string; mode: Mode; model: ModelChoice | null; image: boolean; maxTurns: number; window: string | null; before: readonly string[]; instant?: readonly string[] }

const MAX_OUTPUT = 2000, SETTLE_MS = 90, STILL_MS = 160, STILL_TRIES = 12, MAX_LINES = MAX_LINES_PER_TURN + 4, MAX_STUCK = 3, MAX_EMPTY = 2;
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

  constructor(ports: RunPorts, options: RunOptions) { this.ports = ports; this.options = options; this.wanted = options.window; }

  stop(): void { this.control.abort(new GeodesicError(499, "stopped", "已停止", "Stopped")); }
  get stopped(): boolean { return this.control.signal.aborted; }
  /** The person adds something while it runs. */
  add(text: string): void { this.said.push(text); this.row({ kind: "you", text }); }

  private row(row: Omit<LogRow, "id" | "at" | "turn">): LogRow {
    const full: LogRow = { ...row, id: this.next, at: Date.now(), turn: this.turn }; this.next += 1;
    this.log.push(full); if (this.log.length > 400) this.log.shift();
    this.ports.changed(); return full;
  }
  private to(phase: Phase): void { if (this.phase !== phase) { this.phase = phase; this.ports.changed(); } }
  private end(ending: Ending, text: string): Outcome { this.outcome ??= { ending, text }; return this.outcome; }

  async go(): Promise<Outcome> {
    const { signal } = this.control, { desktop } = this.ports;
    try {
      this.gate.begin();
      await desktop.enter("look");
      await desktop.aside();
      if (this.options.instant && await this.instant(this.options.instant)) return this.outcome ?? this.end("done", "");
      if (!this.ports.ask) throw new GeodesicError(503, "no_model", "还没有可以用的模型，先在设置里加一个", "There is no model to use yet; add one in Settings");
      let empty = 0, stuck = 0, last = "";
      for (this.turn = 1; this.turn <= this.options.maxTurns; this.turn += 1) {
        this.to("reading");
        const screen = await this.settled(), before = this.ran.length, print = fingerprint(screen);
        const { lines, prose, acted } = await this.reply(screen);
        if (this.outcome) return this.outcome;
        signal.throwIfAborted();
        if (!lines) {
          empty += 1;
          if (empty >= MAX_EMPTY) { if (prose) { this.row({ kind: "answer", text: prose }); return this.end("answered", prose); } return this.end("failed", "empty"); }
          this.feedback.push("your reply had no command lines; reply with command lines only");
          continue;
        }
        empty = 0;
        const now = this.ran.slice(before).join("\n");
        stuck = acted && now === last && print === (this.screen ? fingerprint(this.screen) : "") ? stuck + 1 : 0; last = now;
        if (stuck >= MAX_STUCK) return this.end("stuck", "");
      }
      this.turn = this.options.maxTurns;
      return this.end("limit", "");
    } catch (error) {
      if (this.stopped) return this.end("stopped", "");
      const known = error instanceof GeodesicError;
      this.row({ kind: "problem", text: known ? error.zh : messageOf(error), detail: known ? error.en : codeOf(error) });
      return this.end("failed", messageOf(error));
    } finally {
      this.question = null;
      if (this.gate.mouse) await desktop.input({ type: "mouse_up", button: "left" }).catch(() => undefined);
      this.gate.releaseAll();
      desktop.leave("look"); desktop.end();
      this.to("over"); this.ports.changed();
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
    const picture = this.options.image ? await desktop.picture({ windowId: screen.window.id }, signal).catch((error: unknown) => { if (signal.aborted) throw error; return null; }) : null;
    this.screen = withPicture(screen, picture);
    this.timing = { look: Math.round(performance.now() - started), firstLine: null, reply: null };
    this.ports.changed();
    return this.screen;
  }
  /** Reads the window again. The model still points in the picture it was given. */
  private async look(): Promise<Screen> {
    const { signal } = this.control, read = (wanted: string | null): Promise<Screen> => readScreen(this.ports.desktop, { wanted, follow: this.follow, signal });
    let screen: Screen;
    try { screen = await read(this.wanted); } catch (error) {
      // The window closed or changed under us: whatever is in front now is where things go on.
      if (!this.wanted || codeOf(error) !== "os_cua_window_changed") throw error;
      this.wanted = null; screen = await read(null);
    }
    this.wanted = screen.dialogOf ?? screen.window.id;
    this.screen = this.screen?.window.id === screen.window.id ? withPicture(screen, this.screen.picture) : screen;
    return this.screen;
  }

  private async reply(screen: Screen): Promise<{ lines: number; prose: string; acted: boolean }> {
    const { mode, model, image } = this.options, shown = image && !!screen.picture, space = shown ? modelSpace(model?.model ?? "") : "pixels", stop = new AbortController(), started = performance.now();
    const parser = new LineParser({ width: screen.width, height: screen.height, elements: tableOf(screen), windows: this.ports.desktop.platform !== "darwin" }, space);
    const message = turnMessage(screen, { request: this.options.request, said: this.said, before: this.options.before, notes: this.notes, ran: this.ran, feedback: this.feedback, held: [...this.gate.held, ...(this.gate.mouse ? ["mouse"] : [])], turn: this.turn, maxTurns: this.options.maxTurns, mode, space, zoomed: this.zoom }, shown);
    this.feedback = []; this.zoom = null; this.failed = false;
    this.to("thinking");
    const queue: Parsed[] = [];
    let ended = false, wake: () => void = () => {}, broken: unknown = null;
    const signal = AbortSignal.any([this.control.signal, stop.signal]);
    const asking = this.ports.ask!(model, [{ role: "system", content: systemPrompt({ mode, platform: this.ports.desktop.platform, space, picture: shown }) }, message], { signal, maxOutputTokens: MAX_OUTPUT, onText: (text) => { queue.push(...parser.feed(text)); wake(); } })
      .then(() => { queue.push(...parser.flush()); }, (error: unknown) => { if (!stop.signal.aborted) broken = error; }).finally(() => { ended = true; this.timing.reply = Math.round(performance.now() - started); wake(); });
    let lines = 0, acted = 0, spoke = "", looked = false;
    try {
      for (;;) {
        this.control.signal.throwIfAborted();
        const parsed = queue.shift();
        if (!parsed) { if (ended) break; await new Promise<void>((resolve) => { wake = resolve; if (queue.length || ended) resolve(); }); continue; }
        lines += 1; this.timing.firstLine ??= Math.round(performance.now() - started);
        if (isRejected(parsed)) { this.row({ kind: "line", text: parsed.raw, state: "refused", detail: parsed.reason }); this.feedback.push(`not run: ${parsed.raw}: ${parsed.reason}`); this.failed = true; continue; }
        if (parsed.verb === "say" || parsed.verb === "answer") spoke = parsed.args.text as string;
        if (parsed.verb === "inspect") looked = true;
        if (MUTATING.has(parsed.verb) && !FREE.has(parsed.verb)) acted += 1; else if (FREE.has(parsed.verb)) acted ||= 1;
        if (acted > MAX_LINES) { this.feedback.push(`only ${MAX_LINES} lines run in one turn; write the rest after the next screenshot`); break; }
        if (!await this.line(parsed) || this.outcome) break;
      }
    } finally { stop.abort(new Error("the turn is over")); await asking; }
    if (broken && !this.control.signal.aborted) throw broken;
    // Only words, and nothing left to do: the person is asked for something, or the question is answered.
    if (!this.outcome && spoke && !acted && !looked && !this.failed) this.end(mode === "show" ? "answered" : "asks", spoke);
    return { lines, prose: parser.prose.join("\n").trim(), acted: acted > 0 };
  }

  private scene(command: Command, screen: Screen): Scene {
    const { args, verb } = command, at = (x: number, y: number): Element[] => elementsAt(screen, x * screen.scaleX, y * screen.scaleY);
    const targets = args.element ? [args.element as Element] : verb === "drag" ? [...at(args.x1, args.y1), ...at(args.x2, args.y2)] : typeof args.x === "number" ? at(args.x, args.y) : this.pointer && (verb === "release" || verb === "hold") ? at(...this.pointer) : [];
    return { request: [this.options.request, ...this.said].join("\n"), app: screen.window.exe || screen.window.app, windows: this.ports.desktop.platform !== "darwin", screen: screen.elements, targets, focus: this.caret ?? focusOf(screen) };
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
    if (!this.options.image || !screen.picture) { this.feedback.push("inspect needs a screenshot"); return true; }
    const region = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), width: Math.max(1, Math.round(Math.min(w, screen.width - x))), height: Math.max(1, Math.round(Math.min(h, screen.height - y))) };
    const seen: Picture | null = await this.ports.desktop.picture({ windowId: screen.window.id, region }, this.control.signal).catch(() => null);
    this.row({ kind: "line", text: command.raw, state: seen ? "done" : "failed" });
    if (seen) this.zoom = { base64: seen.pngBase64, what: `x ${region.x} to ${region.x + region.width}, y ${region.y} to ${region.y + region.height}` }; else this.feedback.push("that region could not be read");
    return false;
  }

  private draw(command: Command): boolean {
    if (command.verb === "clear") this.marks.length = 0;
    else {
      const el = command.args.element as Element | undefined, { element: _element, table: _table, ...args } = command.args;
      // A mark on an element is drawn where the element is.
      this.marks.push({ verb: command.verb.replace(/^el_/, ""), args: { ...args, ...(el?.box ? { onto: { x: el.box.x / this.screen!.scaleX, y: el.box.y / this.screen!.scaleY, w: el.box.w / this.screen!.scaleX, h: el.box.h / this.screen!.scaleY } } : el?.point ? { onto: { x: el.point.x / this.screen!.scaleX - 12, y: el.point.y / this.screen!.scaleY - 12, w: 24, h: 24 } } : {}) } });
      if (this.marks.length > 24) this.marks.shift();
    }
    this.ports.changed();
    return true;
  }

  private async act(command: Command): Promise<boolean> {
    const { signal } = this.control;
    let screen = this.screen!;
    this.to("acting");
    // Something of this turn already ran: what the line lands on is looked up again before it is judged.
    if (this.dirty && !CALM.has(command.verb) && !this.known(command, screen)) {
      const pictured = screen.window.id;
      screen = await this.look();
      const el = command.args.element as Element | undefined;
      if (screen.window.id !== pictured && ("x" in command.args || "x1" in command.args)) return this.lost(command);
      if (el) { const now = sameElement(el, screen); if (!now) return this.lost(command); command.args.element = now; }
    }
    const what = describeCommand(command), scene = this.scene(command, screen), verdict = this.gate.assess(command, scene), row = this.row({ kind: "line", text: command.raw, state: "running", ...(command.args.element || scene.targets[0] ? { what } : {}) });
    const settle = (state: LineState, detail?: string): void => { row.state = state; if (detail) row.detail = detail; this.ports.changed(); };
    if (verdict.action === "refuse" || verdict.action === "ask" && this.declined.has(what)) {
      row.why = verdict.why; settle("refused", explain(verdict)); this.failed = true;
      this.feedback.push(`refused: ${what}: ${verdict.action === "refuse" ? explain(verdict) : "the user already said no to this"}. Do not try another way`);
      return false;
    }
    if (verdict.action === "ask") {
      row.why = verdict.why; settle("asking", verdict.what);
      if (!await this.asked(what, verdict, screen)) {
        this.declined.add(what); settle("declined"); this.failed = true;
        this.feedback.push(`the user said no to: ${what}. Do not try another way; ask with say "..." or go on without it`);
        return false;
      }
      // The person answered somewhere else on the screen; the window may have changed meanwhile.
      const now = await this.look(), el = command.args.element as Element | undefined, same = el ? sameElement(el, now) : null;
      if (el && !same || !el && JSON.stringify(this.scene(command, now).targets.map((t) => [t.role, t.title])) !== JSON.stringify(scene.targets.map((t) => [t.role, t.title]))) { settle("failed", "changed"); return this.lost(command); }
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
      if (done.big) { this.big = true; if (!done.window) this.wanted = null; return false; }
      await sleep(SETTLE_MS, signal);
      return true;
    } catch (error) {
      if (this.stopped) { settle("skipped"); throw error; }
      const message = error instanceof GeodesicError ? error.en : messageOf(error);
      settle("failed", error instanceof GeodesicError ? error.zh : codeOf(error) || message); this.failed = true; this.dirty = true;
      this.feedback.push(`failed: ${what}: ${message}`);
      return false;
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

  private async asked(line: string, verdict: Verdict, screen: Screen): Promise<boolean> {
    this.question = { id: this.next, line, why: verdict.why, what: verdict.what ?? "", app: programOf(screen.window), window: screen.window.title, at: Date.now() }; this.next += 1;
    this.to("waiting"); this.ports.changed();
    try { return await this.ports.confirm(this.question, this.control.signal); } finally { this.question = null; this.ports.changed(); }
  }

  /** What needs no model. False: it could not be done this way, the model takes it. */
  private async instant(written: readonly string[]): Promise<boolean> {
    const screen = await this.look();
    for (const line of written) {
      const command = parseLine(line, { width: screen.width, height: screen.height, windows: this.ports.desktop.platform !== "darwin" });
      if (!command || isRejected(command)) return false;
      const before = this.log.length;
      if (!await this.act(command) && this.failed) {
        const row = this.log[before];
        if (row?.state === "failed" && this.ports.ask) { this.failed = false; return false; }
        this.end(row?.state === "failed" ? "failed" : "stopped", row?.detail ?? ""); return true;
      }
    }
    return true;
  }
}
