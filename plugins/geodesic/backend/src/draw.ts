/**
 * Marks on the person's screen: shapes, ink, badges and the written answer, one line each, in the same stream as clicks and
 * typing. They are shown above everything and never touch the app below.
 */
import { asciiDigits, DIGIT, EDGE, head, isPrintable, length, partition, repr, round, strip, words, WS } from "./pytext.ts";
import type { Command, Elements, Parsed, Rejected } from "./lines.ts";

const ELEMENT_SHAPES = ["box", "highlight", "circle", "ellipse", "arrow", "step", "label", "card", "answer"];
const SHAPES = [...ELEMENT_SHAPES, "line", "stroke", "text", "pen", "marker", "erase"];
export const DRAW_VERBS: ReadonlySet<string> = new Set([...SHAPES, "clear"]);
export const ELEMENT_DRAW_VERBS: ReadonlySet<string> = new Set(ELEMENT_SHAPES.map((shape) => "el_" + shape));
export const ALL_DRAW_VERBS: ReadonlySet<string> = new Set([...DRAW_VERBS, ...ELEMENT_DRAW_VERBS]);
export const DRAW_ALIASES: Readonly<Record<string, string>> = { rect: "box", rectangle: "box", oval: "ellipse", polyline: "stroke", highlighter: "marker", badge: "step", eraser: "erase", callout: "card" };

const MAX_TEXT = 120, MAX_CARD = 600, MAX_ANSWER = 4000, MAX_POINTS = 48, MAX_MOVES = 64, MAX_STEP = 99, MAX_WIDTH = 24, MIN_ALPHA = 0x40;
const SPEEDS: Readonly<Record<string, number>> = { slow: 300, normal: 700, fast: 1600 };
const COLORS = ["red", "orange", "yellow", "green", "mint", "teal", "cyan", "blue", "indigo", "purple", "pink", "brown", "gray", "white", "black"];
const NUMBER = new RegExp(`^-?${DIGIT}+(?:\\.${DIGIT}+)?$`, "u"), ELEMENT = new RegExp(`^#(${DIGIT}{1,6})$`, "u");
const TOKEN = new RegExp(`"(?:[^"\\\\]|\\\\[^\\n])*"|'(?:[^'\\\\]|\\\\[^\\n])*'|[^${WS},"']+`, "uy"), GAP = new RegExp(`[${WS},]*`, "uy");
/** Nothing here ever asks for a secret on the screen: a mark that did could pass for a window of the system. */
const ASKS_SECRET = new RegExp(`${EDGE}(?:enter|type|give|send|share|tell|provide|paste|input|write|re-?enter|confirm|submit|say|read out|what(?:'s| is))${EDGE}[^.\\n]{0,30}?${EDGE}(?:password|passcode|passphrase|pin|(?:verification|security|one[- ]time|2fa|login|sms|authentication) code)s?${EDGE}`, "iu");
const MD_LINK = /\[([^\]\n]*)\]\(([^)\n]*)\)/gu, AUTOLINK = new RegExp(`<([a-zA-Z][a-zA-Z0-9+.\\-]*:[^>${WS}]*)>`, "gu");
const COUNTS: Readonly<Record<string, number>> = { box: 4, highlight: 4, ellipse: 4, circle: 3, line: 4, arrow: 4, label: 2, card: 2, text: 2 };
const NEEDS: Readonly<Record<string, string>> = {
  box: "box needs X Y W H or #N", highlight: "highlight needs X Y W H", ellipse: "ellipse needs X Y W H or #N", circle: "circle needs X Y R", line: "line needs X1 Y1 X2 Y2", arrow: "arrow needs X1 Y1 X2 Y2",
  label: 'label needs X Y "text" or #N "text"', card: 'card needs X Y "text" or #N "text"', text: 'text needs X Y "text"', stroke: "stroke needs 2-48 points: X1 Y1 X2 Y2 ...",
  step: "step needs K X Y or K #N", erase: "erase needs @id or X Y W H", answer: 'answer needs "text" (answer "...", answer #N "...", answer X Y "...")',
};
const LABELED = new Set(["box", "highlight", "circle", "ellipse", "arrow", "step"]), WORDED = new Set(["label", "card", "text", "answer"]);
const WIDTHS = new Set(["line", "arrow", "stroke", "pen", "marker", "box", "highlight", "circle", "ellipse"]), ICONS = new Set(["label", "card", "step", "answer"]), PACED = new Set(["stroke", "pen", "marker"]);

/** Python also takes the dotted capital and the dotless small i for an i. */
export const asksForSecret = (text: string): boolean => ASKS_SECRET.test(text.replace(/[İı]/g, "i"));
/** Links become their words: nothing on the overlay opens a page with one click. */
export const stripLinks = (text: string): string => text.replace(MD_LINK, "$1").replace(AUTOLINK, "$1");
/** Double-quoted, with the escapes `unquote` reads. */
export const quote = (text: string): string => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`;
const isQuoted = (text: string): boolean => text.length >= 2 && (text[0] === '"' || text[0] === "'") && text.at(-1) === text[0];
export function unquote(text: string): string {
  const s = strip(text);
  if (!isQuoted(s)) return s;
  return s.slice(1, -1).replace(/\\([\s\S])/gu, (all, next: string) => next === "n" ? "\n" : next === "t" ? "\t" : ['"', "'", "\\"].includes(next) ? next : all);
}
export function wholeNumber(text: string): number | null {
  if (!NUMBER.test(text)) return null;
  const value = Number(asciiDigits(text));
  return value >= -(2 ** 31) && value <= 2 ** 31 - 1 ? round(value) : null;
}

type Bad = { bad: string };
const isBad = (value: unknown): value is Bad => typeof value === "object" && value !== null && "bad" in value;

function tokens(rest: string): string[] | Bad {
  const out: string[] = [];
  for (let at = 0; ;) {
    GAP.lastIndex = at; GAP.exec(rest); at = GAP.lastIndex;
    if (at >= rest.length) return out;
    TOKEN.lastIndex = at;
    const found = TOKEN.exec(rest);
    if (!found) return { bad: "unterminated quoted string" };
    out.push(found[0]); at = TOKEN.lastIndex;
  }
}

function textOf(raw: string, verb: string): string | Bad {
  let text = unquote(raw);
  if (verb === "card" || verb === "answer") {
    const limit = verb === "card" ? MAX_CARD : MAX_ANSWER;
    text = strip(text);
    if (!text) return { bad: `${verb} needs text` };
    if (length(text) > limit) return { bad: `${verb} text longer than ${limit} chars` };
    if (!isPrintable(text.replace(/[\n\t]/g, ""))) return { bad: `${verb} text has control characters` };
    text = stripLinks(text);
  } else {
    text = words(text).join(" ");
    if (WORDED.has(verb) && !text) return { bad: `${verb} needs text` };
    if (length(text) > MAX_TEXT || !isPrintable(text)) return { bad: `${verb} text must be 1-${MAX_TEXT} printable chars on one line` };
  }
  return asksForSecret(text) ? { bad: `${verb} text asks for a password or code: Geodesic never asks for one on screen` } : text;
}

function optionsOf(verb: string, options: string[]): Record<string, unknown> | Bad {
  const out: Record<string, unknown> = {};
  for (const option of options) {
    const [name, eq, value] = partition(option, "="), key = name.toLowerCase();
    if (option.startsWith("@") || key === "id" && eq) {
      const id = option.startsWith("@") ? option.slice(1) : value;
      if (!/^[A-Za-z0-9_-]{1,24}$/.test(id)) return { bad: `bad id ${repr(option)}: 1-24 letters, digits, - or _` };
      out.id = id;
    } else if (key === "keep" && !eq) out.keep = true;
    else if (key === "straight" && !eq && verb === "arrow") out.straight = true;
    else if ((key === "color" || key === "colour") && eq || !eq && COLORS.includes(key)) {
      const color = eq ? value : key, low = color.toLowerCase();
      if (COLORS.includes(low)) out.color = low;
      else if (/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color)) {
        if (color.length === 9 && parseInt(color.slice(7), 16) < MIN_ALPHA) return { bad: `color ${repr(color)} is nearly invisible: alpha at least ${MIN_ALPHA.toString(16)}` };
        out.color = low;
      } else return { bad: `unknown color ${repr(color)}: use a name (${COLORS.slice(0, 6).join(", ")}...) or #RRGGBB` };
    } else if (key === "icon" && eq && ICONS.has(verb)) {
      if (!/^[a-z0-9.]{1,48}$/.test(value)) return { bad: `bad icon ${repr(value)}: an SF Symbol name like star.fill` };
      if (value === "apple.logo" || value === "applelogo") return { bad: `icon ${repr(value)} is not allowed: a drawing never wears the system's marks` };
      out.icon = value;
    } else if (key === "width" && eq && WIDTHS.has(verb)) {
      const width = wholeNumber(value);
      if (width === null || width < 1 || width > MAX_WIDTH) return { bad: `width must be 1-${MAX_WIDTH}` };
      out.width = width;
    } else if (key === "speed" && eq && PACED.has(verb)) {
      const preset = value.toLowerCase(), speed = Object.hasOwn(SPEEDS, preset) ? SPEEDS[preset]! : wholeNumber(value);
      if (speed === null || speed < 50 || speed > 4000) return { bad: "speed must be slow, normal, fast or 50-4000" };
      out.speed = speed;
    } else return { bad: `unknown ${verb} option ${repr(option)}` };
  }
  return out;
}

const pairs = (numbers: number[]): [number, number][] => { const out: [number, number][] = []; for (let i = 0; i < numbers.length; i += 2) out.push([numbers[i]!, numbers[i + 1]!]); return out; };

/** Where a shape goes, from its numbers: the arguments, or what is wrong with them. */
function placeOf(verb: string, n: number[], options: Record<string, unknown>, inside: (x: number, y: number) => boolean, width: number | null, height: number | null): Record<string, unknown> | Bad {
  const count = n.length, sized = width !== null && height !== null;
  if (Object.hasOwn(COUNTS, verb)) { if (count !== COUNTS[verb]) return { bad: NEEDS[verb]! }; }
  else if (verb === "step") { if (count !== 2) return { bad: NEEDS.step! }; }
  else if (verb === "stroke") { if (count % 2 || count < 4 || count > 2 * MAX_POINTS) return { bad: NEEDS.stroke! }; }
  else if (verb === "pen" || verb === "marker") { if (count % 2 || count < 4 || count > 2 + 2 * MAX_MOVES) return { bad: `${verb} needs X Y then 1-${MAX_MOVES} moves DX DY` }; }
  else if (verb === "erase") { if (!(count === 0 && "id" in options && Object.keys(options).length === 1) && (count !== 4 || Object.keys(options).length !== 0)) return { bad: NEEDS.erase! }; }
  else if (verb === "answer" && count !== 0 && count !== 2) return { bad: NEEDS.answer! };
  const [a = 0, b = 0, c = 0, d = 0] = n;
  if (["box", "highlight", "ellipse"].includes(verb) || verb === "erase" && count === 4) {
    if (!inside(a, b)) return { bad: `${verb} corner ${a},${b} outside screenshot` };
    if (c <= 0 || d <= 0) return { bad: `${verb} needs positive W H` };
    if (sized && (a + c > width || b + d > height)) return { bad: `${verb} ${a},${b} ${c}x${d} runs outside screenshot` };
    return { x: a, y: b, w: c, h: d };
  }
  if (verb === "circle") {
    if (!inside(a, b)) return { bad: `circle centre ${a},${b} outside screenshot` };
    if (c <= 0) return { bad: "circle needs a positive R" };
    return sized && c > Math.max(width, height) ? { bad: "circle R larger than the screenshot" } : { x: a, y: b, r: c };
  }
  if (verb === "line" || verb === "arrow") {
    if (!inside(a, b) || !inside(c, d)) return { bad: `${verb} point outside screenshot` };
    return a === c && b === d ? { bad: `${verb} needs two different points` } : { x1: a, y1: b, x2: c, y2: d };
  }
  if (verb === "stroke") { const pts = pairs(n); return pts.every(([x, y]) => inside(x, y)) ? { pts } : { bad: "stroke point outside screenshot" }; }
  if (verb === "pen" || verb === "marker") {
    const moves = pairs(n.slice(2));
    let x = a, y = b;
    if (!inside(x, y)) return { bad: `${verb} start ${x},${y} outside screenshot` };
    for (const [dx, dy] of moves) { x += dx; y += dy; if (!inside(x, y)) return { bad: `${verb} runs outside screenshot at ${x},${y}` }; }
    return { x: a, y: b, moves };
  }
  if (count === 2) return inside(a, b) ? { x: a, y: b } : { bad: `${verb} ${a},${b} outside screenshot` };
  return {};
}

export interface DrawInput { verb: string; word: string; rest: string; raw: string; index: number; inside(x: number, y: number): boolean; width: number | null; height: number | null; elements: Elements | null }
/** One mark, or null when the line is prose ("Label the field", "Step 1: open it"). */
export function parseDraw({ verb, word, rest, raw, index, inside, width, height, elements }: DrawInput): Parsed | null {
  const proseOk = /^[A-Z]/.test(word), bad = (reason: string): Rejected | null => proseOk ? null : { rejected: true, raw, reason, index };
  if (verb === "clear") return rest ? null : { verb: "clear", args: {}, raw: "clear", index, source: raw !== "clear" ? raw : null };
  let parts = tokens(rest);
  if (isBad(parts)) return bad(parts.bad);
  if (verb === "answer" && parts[0]?.startsWith(":")) { parts[0] = parts[0].slice(1); if (!parts[0]) parts.shift(); }
  const first = parts[0] ?? "";
  let starts = !!first && (wholeNumber(first) !== null || ELEMENT.test(first) || isQuoted(first) || verb === "erase" && first.startsWith("@"));
  // `answer The menu is at the top`: the rest is the text.
  if (verb === "answer" && parts.length && !starts && !proseOk) { parts = [`"${strip(rest.replace(/^:+/, "")).replaceAll('"', '\\"')}"`]; starts = true; }
  if (!starts) return null;
  let args: Record<string, unknown> = {}, at = 0, element: number | null = null, text: string | null = null;
  const numbers: number[] = [];
  if (verb === "step") {
    const k = wholeNumber(first);
    if (k === null) return bad(NEEDS.step!);
    if (k < 1 || k > MAX_STEP) return bad(`step number must be 1-${MAX_STEP}`);
    args.n = k; at = 1;
  }
  const named = at < parts.length ? ELEMENT.exec(parts[at]!) : null;
  if (named) {
    if (!ELEMENT_SHAPES.includes(verb)) return bad(`${verb} takes coordinates, not #N`);
    element = Number(asciiDigits(named[1]!)); at += 1;
  } else for (let value; at < parts.length && (value = wholeNumber(parts[at]!)) !== null; at += 1) numbers.push(value);
  if (at < parts.length && isQuoted(parts[at]!)) {
    const said = textOf(parts[at]!, verb);
    if (isBad(said)) return bad(said.bad);
    if (!LABELED.has(verb) && !WORDED.has(verb)) return bad(`${verb} takes no text`);
    text = said; at += 1;
  }
  const options = optionsOf(verb, parts.slice(at));
  if (isBad(options)) return bad(options.bad);
  if (WORDED.has(verb) && text === null) return bad(NEEDS[verb]!);
  if (element !== null) {
    if (!elements) return bad("no element table this turn; use coordinates");
    const item = elements.get(element);
    if (!item) return bad(`no element #${element} in the table`);
    args = { ...args, el: element, element: item, table: elements.table };
  } else {
    const place = placeOf(verb, numbers, options, inside, width, height);
    if (isBad(place)) return bad(place.bad);
    args = { ...args, ...place };
  }
  if (text !== null) args[WORDED.has(verb) ? "text" : "label"] = text;
  const command: Command = { verb: element !== null ? "el_" + verb : verb, args: { ...args, ...options }, raw, index, source: null };
  command.raw = formatDraw(command);
  if (command.raw !== raw) command.source = raw;
  return command;
}

export const baseVerb = (verb: string): string => ELEMENT_DRAW_VERBS.has(verb) ? verb.slice(3) : verb;

/** The one way a mark is written. */
export function formatDraw(command: Command): string {
  const a = command.args, verb = baseVerb(command.verb), parts: unknown[] = [verb], add = (...keys: string[]): void => { for (const key of keys) parts.push(a[key]); };
  if (verb === "step") add("n");
  if ("el" in a) parts.push(`#${a.el}`);
  else if (["box", "highlight", "ellipse", "erase"].includes(verb) && "w" in a) add("x", "y", "w", "h");
  else if (verb === "circle") add("x", "y", "r");
  else if (verb === "line" || verb === "arrow") add("x1", "y1", "x2", "y2");
  else if (verb === "stroke") parts.push(...a.pts.flat());
  else if (verb === "pen" || verb === "marker") parts.push(a.x, a.y, ...a.moves.flat());
  else if ("x" in a) add("x", "y");
  for (const key of ["label", "text"]) if (a[key]) parts.push(quote(a[key]));
  if ("id" in a) parts.push("@" + a.id);
  for (const key of ["color", "icon", "width", "speed"]) if (key in a) parts.push(`${key}=${a[key]}`);
  for (const key of ["straight", "keep"]) if (a[key]) parts.push(key);
  return parts.join(" ");
}

export interface Grid { point(value: number, size: number): number; extent(value: number, size: number): number }
/** A mark written on the 0-1000 grid, in the pixels of the picture. One that shrinks to a dot is refused. */
export function drawToFrame(command: Command, width: number, height: number, { point, extent }: Grid): Parsed {
  if (!DRAW_VERBS.has(command.verb)) return command;
  const a: Record<string, any> = { ...command.args }, tooSmall = (reason: string): Rejected => ({ rejected: true, raw: command.source ?? command.raw, reason, index: command.index });
  for (const [x, y] of [["x", "y"], ["x1", "y1"], ["x2", "y2"]] as const) if (x in a) { a[x] = point(a[x], width); a[y] = point(a[y], height); }
  if ((command.verb === "line" || command.verb === "arrow") && a.x1 === a.x2 && a.y1 === a.y2) return tooSmall(`${command.verb} needs two different points in pixels`);
  if ("w" in a) { a.w = Math.min(extent(a.w, width), width - a.x); a.h = Math.min(extent(a.h, height), height - a.y); }
  if ("r" in a) a.r = extent(a.r, round((width + height) / 2));
  if ("pts" in a) a.pts = a.pts.map(([x, y]: [number, number]) => [point(x, width), point(y, height)]);
  if ("moves" in a) {
    // Each end is scaled before the differences are taken: scaled steps would lose small moves and drift out of the picture.
    let gx: number = command.args.x, gy: number = command.args.y, x: number = a.x, y: number = a.y;
    a.moves = a.moves.map(([dx, dy]: [number, number]) => { gx += dx; gy += dy; const nx = point(gx, width), ny = point(gy, height), move = [nx - x, ny - y]; x = nx; y = ny; return move; });
    if (!a.moves.some(([dx, dy]: [number, number]) => dx || dy)) return tooSmall(`${command.verb} needs a path longer than one pixel`);
  }
  const out: Command = { verb: command.verb, args: a, raw: command.raw, index: command.index, source: command.source ?? command.raw };
  out.raw = formatDraw(out);
  return out;
}
export const shorten = head;
