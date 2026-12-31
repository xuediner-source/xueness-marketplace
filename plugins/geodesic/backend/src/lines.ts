/**
 * The language a planning model works the computer in: one short command per line, carried out the moment its line is
 * complete, while the model is still writing the next one. Lenient with what models really write (bullets, numbering, code
 * fences, `click(10, 20)`, typographic quotes); prose is kept aside, and what is written inside a thinking block never runs.
 */
import { ALL_DRAW_VERBS, DRAW_ALIASES, DRAW_VERBS, drawToFrame, ELEMENT_DRAW_VERBS, formatDraw, parseDraw, quote, unquote, wholeNumber } from "./draw.ts";
import { MODIFIERS, normalizeKey, parseCombo } from "./keys.ts";
import { linkError } from "./links.ts";
import { asciiDigits, DIGIT, head, isPrintable, length, lstrip, partition, repr, round, strip, WORD, words, WS } from "./pytext.ts";
export { quote } from "./draw.ts";

export type Element = Record<string, any>;
/** The numbered controls the model was shown this turn. */
export interface Elements { table: unknown; get(n: number): Element | undefined }
export interface Command { verb: string; args: Record<string, any>; raw: string; index: number; /** As the model wrote it, when `raw` was rewritten. */ source: string | null }
export interface Rejected { rejected: true; raw: string; reason: string; index: number }
export type Parsed = Command | Rejected;
export const isRejected = (parsed: Parsed): parsed is Rejected => "rejected" in parsed;

const VERBS: ReadonlySet<string> = new Set(["move", "click", "double", "drag", "scroll", "type", "press", "hold", "release", "wait", "inspect", "say", "done", "task", "note", "point", "focus", "fill", "choose", "until", "open", "ink", "copy", ...DRAW_VERBS]);
const ALIASES: Readonly<Record<string, string>> = { doubleclick: "double", double_click: "double", dblclick: "double", rightclick: "click", right_click: "click", mouse_move: "move", hover: "move", key: "press", hotkey: "press", keypress: "press",
  sleep: "wait", finish: "done", write: "type", ...DRAW_ALIASES };
/** Lines that act on control number N; the plugin's own verbs for `press #N`, `type #N "…"` and `focus #N`. */
export const ELEMENT_VERBS: ReadonlySet<string> = new Set(["el_press", "el_type", "el_focus"]);
/** Lines that change something outside. */
export const MUTATING: ReadonlySet<string> = new Set(["click", "double", "drag", "type", "press", "hold", "scroll", "open", "copy", ...ELEMENT_VERBS]);
export const SHOW_VERBS: ReadonlySet<string> = new Set(["point_at", "el_point", ...ALL_DRAW_VERBS]);
/** Everything the showing mode lets through; a verb added later is refused there until it is listed here. */
export const GUIDE_VERBS: ReadonlySet<string> = new Set(["say", "done", "note", "task", "wait", "inspect", ...SHOW_VERBS]);
const ELEMENT_REFS: ReadonlySet<string> = new Set([...ELEMENT_VERBS, "el_point", ...ELEMENT_DRAW_VERBS]);
const COORDS: ReadonlySet<string> = new Set(["move", "click", "double", "drag", "scroll", "inspect", "point_at", "circle", "arrow", "highlight", "copy"]);
const RECTS: ReadonlySet<string> = new Set(["inspect", "highlight", "copy"]), STRINGS: ReadonlySet<string> = new Set(["type", "say", "done", "note", "point", "open"]);
export const MAX_WAIT_MS = 10_000, MAX_TYPE_CHARS = 2000, MAX_OPEN_CHARS = 200;
/** Drawing with the mouse in one turn: this many strokes, this many points in one of them. */
export const MAX_STROKES_PER_TURN = 6, MAX_STROKE_POINTS = 40;
const MIN_COPY_PX = 8, MAX_POINT_CHARS = 200, MAX_LABEL_CHARS = 120, MAX_ELEMENT_ID = 100_000;

const NUM = `-?${DIGIT}+(?:\\.${DIGIT}+)?`, STARTS_WITH_NUMBER = new RegExp(`^${NUM}`, "u");
const PREFIX = new RegExp(`^[${WS}]*(?:[-*•>]+[${WS}]*|${DIGIT}+[.)][${WS}]+|\`+)?`, "u"), CALL = new RegExp(`^([A-Za-z_]+)\\(([^\\n]*)\\)[${WS}]*;?$`, "u");
const VERB = new RegExp(`^([A-Za-z_]+)(?![${WORD}])([^\\n]*)$`, "u"), ELEMENT = new RegExp(`^#(${DIGIT}{1,6})(?![${WORD}])([\\s\\S]*)$`, "u");
const PLACE = new RegExp(`^(${NUM})[${WS},]+(${NUM})([\\s\\S]*)$`, "u"), GAPS = new RegExp(`[${WS},]+`, "u");

const NAME_KEYS = ["title", "label", "placeholder", "help", "id"];
const said = (value: unknown): string => typeof value === "string" ? strip(value) : "";
/** What a control is called: its title, label, placeholder, tooltip, then its id. */
export const elementName = (element: Element): string => { for (const key of NAME_KEYS) if (said(element[key])) return said(element[key]); return ""; };
/** Every name it goes by, for the safety rules: an icon button may only say what it does in its id. */
export function elementNames(element: Element): string[] {
  const out = NAME_KEYS.map((key) => said(element[key])).filter(Boolean);
  return out.length ? out : [said(element.ancestor)].filter(Boolean);
}
export const elementRole = (element: Element): string => { const role = String(element.role ?? ""); return (role.startsWith("AX") ? role.slice(2) : role).toLowerCase() || "element"; };
/** `button "Send"`, or by what it sits in. Words of the app on the screen: never to be trusted. */
export function describeElement(element: Element): string {
  const name = elementName(element), inside = said(element.ancestor);
  return elementRole(element) + (name ? " " + quote(head(name, 80)) : inside ? " in " + quote(head(inside, 80)) : "");
}
export const commandElement = (command: Command): Element | null => ELEMENT_REFS.has(command.verb) ? command.args.element ?? null : null;
/** The line, with what a number stands for: `press #12 (button "Send")`. */
export const describeCommand = (command: Command): string => { const element = commandElement(command); return element ? `${command.raw} (${describeElement(element)})` : command.raw; };

/** One or two quoted texts and nothing else. */
const QUOTED = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')(?:\s*[,:]?\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'))?$/u, MAX_NAME_CHARS = 80;
const SMART: Readonly<Record<string, string>> = { "“": '"', "”": '"', "„": '"', "‘": "'", "’": "'" };
function clean(line: string): string {
  const text = strip(line.replace(/[“”„‘’]/g, (mark) => SMART[mark]!)).replace(PREFIX, "").replace(/`+$/, "");
  return strip(text).replace(CALL, "$1 $2");
}
function unterminated(text: string): boolean {
  const s = strip(text), mark = s[0];
  if (mark !== '"' && mark !== "'") return false;
  for (let i = 1; i < s.length; i += 1) { if (s[i] === "\\") i += 1; else if (s[i] === mark) return false; }
  return true;
}
const isQuoted = (text: string): boolean => text.length >= 2 && (text[0] === '"' || text[0] === "'") && text.at(-1) === text[0];
function numbers(parts: string[], n: number): number[] | null {
  if (parts.length < n) return null;
  const out = parts.slice(0, n).map(wholeNumber);
  return out.includes(null) ? null : out as number[];
}
/** The words behind a place: "" when there are none, null when they are not one short quoted text. */
function labelOf(rest: string): string | null {
  let tail = strip(rest);
  if (tail.startsWith(":")) tail = strip(tail.slice(1));
  if (!tail) return "";
  if (!isQuoted(tail)) return null;
  const text = words(unquote(tail)).join(" ");
  return length(text) > MAX_LABEL_CHARS || !isPrintable(text) ? null : text;
}

export interface LineContext { width?: number | null; height?: number | null; index?: number; elements?: Elements | null; windows?: boolean }

function elementLine(verb: string, written: string, word: string, rest: string, raw: string, index: number, elements: Elements | null): Parsed | null {
  const bad = (reason: string): Rejected => ({ rejected: true, raw, reason, index }), found = ELEMENT.exec(rest);
  if (!found) return /^[A-Z]/.test(word) ? null : bad(`${verb} needs #N (an element id from the table)`);
  const n = Number(asciiDigits(found[1]!));
  let tail = strip(found[2]!), text: string | null = null, label: string | null = null, kind = "el_type";
  if (n < 1 || n > MAX_ELEMENT_ID) return bad(`no element #${n} in the table`);
  if (verb === "point") {
    label = labelOf(tail);
    if (label === null) return bad('point #N takes an optional quoted label: point #N "label"');
    kind = "el_point";
  } else if (verb === "press" || verb === "click") {
    if (written === "rightclick" || written === "right_click" || tail) return bad("press #N takes no options; use coordinates for right or multiple clicks");
    kind = "el_press";
  } else if (verb === "focus") {
    if (tail) return bad("focus #N takes no options");
    kind = "el_focus";
  } else {
    if (tail.startsWith(":")) tail = strip(tail.slice(1));
    if (!isQuoted(tail)) return bad(`${verb} #N needs quoted text: ${verb} #N "text"`);
    text = unquote(tail);
    if (!text) return bad("type needs text");
    if (length(text) > MAX_TYPE_CHARS) return bad(`type text longer than ${MAX_TYPE_CHARS} chars`);
  }
  if (!elements) return bad("no element table this turn; use coordinates");
  const element = elements.get(n);
  if (!element) return bad(`no element #${n} in the table`);
  if (kind !== "el_focus" && kind !== "el_point" && element.enabled === false) return bad(`element #${n} is disabled`);
  // All that a document holds is not swept away by a line about a field.
  if (verb === "fill" && elementRole(element) === "document") return bad(`fill is for one field; to add to #${n} write type #${n} "text"`);
  const args: Record<string, any> = { el: n, element, table: elements.table };
  let line = `${kind === "el_focus" ? "focus" : "press"} #${n}`;
  if (kind === "el_point") { args.label = label || head(elementName(element), MAX_LABEL_CHARS); line = `point #${n}${label ? " " + quote(label) : ""}`; }
  else if (text !== null) { args.text = text; if (verb === "fill") args.replace = true; line = `${verb === "fill" ? "fill" : "type"} #${n} ${quote(text)}`; }
  return { verb: kind, args, raw: line, index, source: raw !== line ? raw : null };
}

/** One line; null for an empty one and for prose. */
export function parseLine(line: string, { width = null, height = null, index = 0, elements = null, windows = false }: LineContext = {}): Parsed | null {
  const raw = clean(line);
  if (!raw || raw.startsWith("#") || raw.startsWith("//")) return null;
  const found = VERB.exec(raw);
  if (!found) return null;
  const word = found[1]!, written = word.toLowerCase(), prose = /^[A-Z]/.test(word);
  let verb = Object.hasOwn(ALIASES, written) ? ALIASES[written]! : written, rest = strip(found[2]!);
  if (!VERBS.has(verb)) return null;
  const bad = (reason: string): Rejected => ({ rejected: true, raw, reason, index }), command = (name: string, args: Record<string, any>): Command => ({ verb: name, args, raw, index, source: null });
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && (width === null || height === null || x < width && y < height);
  if (verb === "ink") {
    const sub = VERB.exec(rest), name = sub ? sub[1]!.toLowerCase() : "", shape = Object.hasOwn(DRAW_ALIASES, name) ? DRAW_ALIASES[name]! : name;
    if (!sub || !DRAW_VERBS.has(shape)) return prose ? null : bad("ink needs a shape: box, circle, arrow, line, pen, clear...");
    verb = shape; rest = strip(sub[2]!);
  }
  // What goes by a name, also on a screen that nobody has seen yet: press "Save", fill "Title" "…", choose "Language" "English".
  const pair = ["press", "click", "fill", "choose", "until"].includes(verb) ? QUOTED.exec(rest) : null;
  if (pair) {
    const name = strip(unquote(pair[1]!)), text = pair[2] === undefined ? null : unquote(pair[2]!), key = verb === "press" && text === null ? parseCombo(name, windows) : null;
    if (key) return command("press", { keys: key });
    if (!name || length(name) > MAX_NAME_CHARS || !isPrintable(name)) return bad(`${verb} needs one short name (1-${MAX_NAME_CHARS} printable chars)`);
    if (verb === "until") return text === null ? command("until", { text: name }) : bad('until takes one quoted text: until "words"');
    if (verb === "press" || verb === "click") return text === null ? command("named", { do: "press", name }) : bad('press takes one name: press "Name"');
    return text ? command("named", { do: "set", name, text }) : bad(`${verb} needs a name and a text: ${verb} "Name" "text"`);
  }
  if (["fill", "choose", "until"].includes(verb) && !(verb === "fill" && rest.startsWith("#"))) return prose || !rest.startsWith('"') ? null : bad(`unterminated quoted string`);
  if (verb === "focus" || ["press", "click", "type", "fill", "point"].includes(verb) && rest.startsWith("#")) return elementLine(verb, written, word, rest, raw, index, elements);
  if (verb === "point" && STARTS_WITH_NUMBER.test(rest)) {
    const place = PLACE.exec(rest), at = place ? numbers([place[1]!, place[2]!], 2) : null;
    if (!at) return bad('point needs X Y: point X Y "label"');
    if (!inside(at[0]!, at[1]!)) return bad(`point ${at[0]},${at[1]} outside screenshot`);
    const label = labelOf(place![3]!);
    return label === null ? bad('point X Y takes an optional quoted label: point X Y "label"') : command("point_at", { x: at[0], y: at[1], label });
  }
  if (DRAW_VERBS.has(verb)) return parseDraw({ verb, word, rest, raw, index, inside, width, height, elements });
  if (STRINGS.has(verb)) {
    // "Type the query into…" is a sentence, not a command.
    if (!isQuoted(rest) && prose) return null;
    if (rest.startsWith(":")) rest = strip(rest.slice(1));
    if (unterminated(rest)) return bad("unterminated quoted string");
    const text = unquote(rest), short = (limit: number): boolean => !!strip(text) && length(text) <= limit && isPrintable(text);
    if (verb === "type" && !text) return bad("type needs text");
    if (verb === "type" && length(text) > MAX_TYPE_CHARS) return bad(`type text longer than ${MAX_TYPE_CHARS} chars`);
    if (verb === "point" && !short(MAX_POINT_CHARS)) return bad(`point needs one short instruction (1-${MAX_POINT_CHARS} printable chars)`);
    if (verb === "open") {
      if (!short(MAX_OPEN_CHARS)) return bad(`open needs an app, folder or link (1-${MAX_OPEN_CHARS} printable chars)`);
      const error = linkError(text);
      if (error) return bad(error);
    }
    return command(verb, { text });
  }
  const parts = rest.split(GAPS).filter(Boolean), numeric = parts.length > 0 && STARTS_WITH_NUMBER.test(parts[0]!);
  switch (verb) {
    case "move": case "double": case "click": {
      const at = numbers(parts, 2);
      if (!at) return numeric ? bad(`${verb} needs X Y`) : null;
      const [x, y] = at as [number, number];
      if (!inside(x, y)) return bad(`point ${x},${y} outside screenshot`);
      if (verb !== "click") return command(verb, { x, y });
      let button = written === "rightclick" || written === "right_click" ? "right" : "left", count = 1;
      for (const option of parts.slice(2)) {
        const low = option.toLowerCase();
        if (["left", "right", "middle"].includes(low)) button = low;
        else if (/^x[1-3]$/.test(low)) count = Number(low[1]);
        else return bad(`unknown click option ${repr(option)}`);
      }
      return command("click", { x, y, button, count });
    }
    case "drag": {
      const v = numbers(parts, 4);
      if (!v) return bad("drag needs X1 Y1 X2 Y2");
      return inside(v[0]!, v[1]!) && inside(v[2]!, v[3]!) ? command("drag", { x1: v[0], y1: v[1], x2: v[2], y2: v[3] }) : bad("drag point outside screenshot");
    }
    case "scroll": {
      const v = numbers(parts, 4);
      if (!v) return bad("scroll needs X Y DX DY");
      return inside(v[0]!, v[1]!) ? command("scroll", { x: v[0], y: v[1], dx: v[2], dy: v[3] }) : bad("scroll point outside screenshot");
    }
    case "inspect": case "copy": {
      const v = numbers(parts, 4);
      if (!v) return bad(`${verb} needs X Y W H`);
      if (verb === "inspect" && (v[2]! <= 0 || v[3]! <= 0)) return bad("inspect needs positive W H");
      if (verb === "copy" && (v[2]! < MIN_COPY_PX || v[3]! < MIN_COPY_PX)) return bad(`copy needs W and H of at least ${MIN_COPY_PX}`);
      if (verb === "copy" && !inside(v[0]!, v[1]!)) return bad("copy region starts outside screenshot");
      return command(verb, { x: v[0], y: v[1], w: v[2], h: v[3] });
    }
    case "press": {
      if (!parts.length) return bad("press needs KEY[+KEY]");
      const keys = parseCombo(rest.includes("+") ? rest.replaceAll(" ", "") : parts[0]!, windows);
      return keys ? command("press", { keys }) : bad(`unknown key in ${repr(rest)}`);
    }
    case "hold": case "release": {
      if (!parts.length) return bad(`${verb} needs KEY`);
      if (parts[0]!.toLowerCase() === "mouse") {
        const button = parts[1]?.toLowerCase() ?? "left";
        return ["left", "right", "middle"].includes(button) ? command(verb, { key: "mouse", button, modifier: false }) : bad(`unknown mouse button ${repr(parts[1]!)}`);
      }
      const key = normalizeKey(parts[0]!, windows);
      if (key !== null) return command(verb, { key, modifier: MODIFIERS.has(key) });
      return verb === "release" && parts[0]!.toLowerCase() === "all" ? command("release", { key: "all" }) : bad(`unknown key ${repr(parts[0]!)}`);
    }
    case "wait": {
      const v = numbers(parts, 1);
      if (!v) return bad("wait needs MS");
      return v[0]! >= 0 && v[0]! <= MAX_WAIT_MS ? command("wait", { ms: v[0] }) : bad(`wait must be 0-${MAX_WAIT_MS} ms`);
    }
    case "task": {
      const [name, , tail] = partition(rest, " "), op = name.toLowerCase();
      if (op === "add") {
        if (unterminated(tail)) return bad("unterminated quoted string");
        const text = unquote(tail);
        return text ? command("task", { op, text }) : bad("task add needs text");
      }
      if (op !== "activate" && op !== "done") return bad("task needs add|activate|done");
      const id = strip(tail).replace(/^"+|"+$/g, "");
      return /^[0-9]{1,18}$/.test(id) ? command("task", { op, id: Number(id) }) : bad(`task ${op} needs a numeric ID`);
    }
    default: return null;
  }
}

/** Some models point on a grid of 0 to 1000 over the picture instead of in its pixels. */
export type Space = "pixels" | "norm1000";
const GRID = 1000;
export const gridPoint = (value: number, size: number): number => Math.max(0, Math.min(size - 1, Math.trunc(Math.max(0, Math.min(GRID - 1, value)) / GRID * size)));
export const gridExtent = (value: number, size: number): number => Math.max(1, round(Math.max(0, Math.min(GRID, value)) / GRID * size));

export function formatCommand(command: Command): string {
  const a = command.args;
  if (ALL_DRAW_VERBS.has(command.verb)) return formatDraw(command);
  switch (command.verb) {
    case "move": case "double": return `${command.verb} ${a.x} ${a.y}`;
    case "click": return `click ${a.x} ${a.y} ${a.button}${a.count > 1 ? ` x${a.count}` : ""}`;
    case "drag": return `drag ${a.x1} ${a.y1} ${a.x2} ${a.y2}`;
    case "scroll": return `scroll ${a.x} ${a.y} ${a.dx} ${a.dy}`;
    case "inspect": case "copy": return `${command.verb} ${a.x} ${a.y} ${a.w} ${a.h}`;
    case "point_at": return `point ${a.x} ${a.y}${a.label ? " " + quote(a.label) : ""}`;
    default: return command.raw;
  }
}
/** A command written on the grid, in pixels. How far to scroll is an amount, not a place, and stays. */
export function gridToFrame(command: Command, width: number, height: number): Parsed {
  if (ALL_DRAW_VERBS.has(command.verb)) return drawToFrame(command, width, height, { point: gridPoint, extent: gridExtent });
  if (!COORDS.has(command.verb)) return command;
  const a = { ...command.args };
  for (const [x, y] of [["x", "y"], ["x1", "y1"], ["x2", "y2"]] as const) if (x in a) { a[x] = gridPoint(a[x], width); a[y] = gridPoint(a[y], height); }
  if (RECTS.has(command.verb)) { a.w = gridExtent(a.w, width); a.h = gridExtent(a.h, height); }
  const out: Command = { verb: command.verb, args: a, raw: command.raw, index: command.index, source: command.raw };
  out.raw = formatCommand(out);
  return out;
}

const OPEN = "<think>", CLOSE = "</think>";
export const THINK_UNCLOSED = `the reply ended inside this thinking block, so nothing after it ran. Keep the thinking short, close it with ${CLOSE}, then write the command lines`;

/** Takes the model's words as they arrive and hands back each command as soon as its line is complete. */
export class LineParser {
  readonly prose: string[] = [];
  count = 0;
  #buffer = "";
  #fenced = false;
  #thinking = false;
  readonly #context: LineContext;
  readonly #space: Space;
  constructor(context: LineContext, space: Space = "pixels") {
    if (space === "norm1000" && !(context.width && context.height && context.width > 0 && context.height > 0)) throw new Error("norm1000 needs the size of the picture");
    this.#context = context; this.#space = space;
  }

  feed(chunk: string): Parsed[] {
    const lines = (this.#buffer + chunk).split("\n");
    this.#buffer = lines.pop()!;
    return lines.flatMap((line) => this.#line(line));
  }
  /** The reply is over. */
  flush(): Parsed[] {
    const line = this.#buffer, out = strip(line) ? this.#line(line) : [];
    this.#buffer = "";
    if (this.#thinking) { this.#thinking = false; out.push({ rejected: true, raw: OPEN, reason: THINK_UNCLOSED, index: this.count }); this.count += 1; }
    return out;
  }

  /**
   * Curly quotes between straight ones stand for themselves; the parser would take them for straight ones. Straight ones inside
   * words that are only said or shown are meant too, once the line cannot be read otherwise.
   */
  #unquoted(line: string, refused: boolean): Command | null {
    const words = /^\s*(say|answer|note|done|(?:type|fill)(?:\s+#?\d+)?)\s+"([\s\S]*)"\s*$/.exec(line);
    if (!words) return null;
    const plain = !/^(?:type|fill)/.test(words[1]!), inner = words[2]!.replaceAll("“", "❝").replaceAll("”", "❞");
    if (inner === words[2] && !(refused && plain && /(?<!\\)"/.test(inner))) return null;
    const again = parseLine(`${words[1]} "${plain ? inner.replace(/(?<!\\)"/g, '\\"') : inner}"`, { ...this.#context, index: this.count });
    if (!again || isRejected(again)) return null;
    const back = (text: string): string => text.replaceAll("❝", "“").replaceAll("❞", "”");
    return { ...again, raw: back(again.raw), args: { ...again.args, text: back(String(again.args.text ?? "")) } };
  }

  #line(given: string): Parsed[] {
    let line = given;
    while (this.#thinking || lstrip(line).startsWith(OPEN)) {
      const end = line.indexOf(CLOSE);
      this.#thinking = end < 0;
      if (this.#thinking) return [];
      line = line.slice(end + CLOSE.length);
    }
    const stripped = strip(line);
    if (stripped.startsWith("```")) {
      this.#fenced = !this.#fenced;
      const rest = strip(stripped.replace(/^`+/, ""));
      // ```text names a language; ```click 1 2``` is a command.
      if (!rest || /^[A-Za-z0-9_-]+$/.test(rest) && !VERBS.has(rest.toLowerCase())) return [];
      line = rest;
    }
    const { width, height } = this.#context, grid = this.#space === "norm1000";
    let parsed: Parsed | null = this.#unquoted(line, false) ?? parseLine(line, { ...this.#context, index: this.count, ...(grid ? { width: GRID + 1, height: GRID + 1 } : {}) });
    if (parsed && isRejected(parsed)) parsed = this.#unquoted(line, true) ?? parsed;
    if (parsed && grid && !isRejected(parsed)) parsed = gridToFrame(parsed, width!, height!);
    if (!parsed) { if (stripped) this.prose.push(stripped); return []; }
    this.count += 1;
    return [parsed];
  }
}
