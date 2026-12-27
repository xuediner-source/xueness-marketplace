/**
 * Patterns written for Python, compiled for JavaScript with the same meaning: \s, \w, \d, \b, ^, $ and the dot as Python
 * reads them for text, and the parts JavaScript does not have, possessive repeats (`*+`) and atomic groups (`(?>`), as
 * a look-ahead that is taken as a whole. The gate's word lists are kept in that form, so they can be compared with the
 * cases recorded from the original.
 */
import { DIGIT, WS } from "./pytext.ts";

/**
 * Letters and digits of the scripts people write in, as plain ranges. \p{L}\p{N} says it more exactly and costs a hundred
 * times as much to compile, once for every \b of a pattern: the list of words about paying took more than a second.
 */
const WORD = "0-9A-Z_a-z\\xaa\\xb2\\xb3\\xb5\\xb9\\xba\\xbc-\\xbe\\xc0-\\xd6\\xd8-\\xf6\\xf8-\\u02c1\\u02c6-\\u02d1\\u02e0-\\u02e4\\u0370-\\u0374\\u0376\\u0377\\u037a-\\u037d\\u037f\\u0386\\u0388-\\u03f5\\u03f7-\\u0481\\u048a-\\u0556\\u0560-\\u0588"
  + "\\u05d0-\\u05ea\\u0620-\\u064a\\u0660-\\u0669\\u066e\\u066f\\u0671-\\u06d3\\u06d5\\u06f0-\\u06fc\\u0904-\\u0939\\u093d\\u0950\\u0958-\\u0961\\u0966-\\u096f\\u0971-\\u0980\\u0985-\\u09b9\\u0e01-\\u0e30\\u0e40-\\u0e46\\u0e50-\\u0e59\\u10a0-\\u10fa\\u10fc-\\u1248\\u1e00-\\u1fbc"
  + "\\u2070\\u2071\\u2074-\\u2079\\u207f-\\u2089\\u2090-\\u209c\\u2102\\u210a-\\u2113\\u2115\\u2119-\\u211d\\u2124\\u2126\\u2128\\u212a-\\u212d\\u2150-\\u2189\\u2460-\\u249b\\u3005-\\u3007\\u3031-\\u3035\\u3041-\\u3096\\u309d-\\u309f\\u30a1-\\u30fa\\u30fc-\\u30ff\\u3105-\\u318e\\u31a0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\ua48c\\uac00-\\ud7a3\\uf900-\\ufad9\\uff10-\\uff19\\uff21-\\uff3a\\uff41-\\uff5a\\uff66-\\uffdc\\u{1d400}-\\u{1d7ff}\\u{20000}-\\u{323af}";
const EDGE = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;

const SETS: Record<string, string> = { s: WS, w: WORD, d: DIGIT };
const INNER = `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`;
const START = "(?<![\\s\\S])", END = "(?=\\n?(?![\\s\\S]))";
/** Characters that may carry a backslash in a JavaScript pattern with the u flag. */
const SYNTAX = new Set("^$\\.*+?()[]{}|/");

export interface PythonFlags { ignoreCase?: boolean; multiline?: boolean }

export function translate(source: string, multiline = false): string {
  let at = 0, atoms = 0, behind = 0;
  const fail = (what: string): never => { throw new Error(`${what} at ${at}: ${source.slice(Math.max(0, at - 30), at + 30)}`); };
  const atomic = (body: string): string => {
    if (behind) fail("a possessive part inside a look-behind");
    const name = `_a${atoms += 1}`;
    return `(?=(?<${name}>${body}))\\k<${name}>`;
  };
  const code = (inside: boolean): string => {
    const hex = /^\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2}))/.exec(source.slice(at, at + 6));
    if (hex) { at += hex[0].length; return `\\u${(hex[1] ?? hex[2]!).padStart(4, "0")}`; }
    const char = source[at + 1] ?? fail("a lone backslash"); at += 2;
    if (SETS[char]) return inside ? SETS[char] : `[${SETS[char]}]`;
    const none = SETS[char.toLowerCase()];
    if (none && char !== char.toLowerCase()) return inside ? fail("a negated set inside a set") : `[^${none}]`;
    if (char === "b") return inside ? "\\u0008" : EDGE;
    if (char === "B") return INNER;
    if (char === "A") return START;
    if (char === "Z") return "(?![\\s\\S])";
    if (/[nrtfv]/.test(char)) return `\\${char}`;
    if (/[0-9A-Za-z]/.test(char)) return fail(`\\${char}`);
    return SYNTAX.has(char) || inside && char === "-" ? `\\${char}` : char;
  };
  const set = (): string => {
    let out = "["; at += 1;
    if (source[at] === "^") { out += "^"; at += 1; }
    if (source[at] === "]") { out += "\\]"; at += 1; }
    while (source[at] !== "]") {
      if (at >= source.length) fail("an open set");
      if (source[at] === "\\") { out += code(true); continue; }
      const char = String.fromCodePoint(source.codePointAt(at)!);
      out += char === "[" || char === "/" ? `\\${char}` : char; at += char.length;
    }
    at += 1;
    return `${out}]`;
  };
  const group = (): string => {
    const open = /^\((?:\?(?::|=|!|<=|<!|>))?/.exec(source.slice(at, at + 4))![0];
    at += open.length;
    const looksBehind = open === "(?<=" || open === "(?<!";
    if (looksBehind) behind += 1;
    const body = choice();
    if (looksBehind) behind -= 1;
    if (source[at] !== ")") fail("an open group");
    at += 1;
    return open === "(?>" ? atomic(body) : `${open === "(" ? "(?:" : open}${body})`;
  };
  const term = (): string => {
    const char = source[at]!;
    let atom: string;
    if (char === "(") atom = group();
    else if (char === "[") atom = set();
    else if (char === "\\") atom = code(false);
    else if (char === "^") { at += 1; atom = multiline ? "(?<![^\\n])" : START; }
    else if (char === "$") { at += 1; atom = multiline ? "(?![^\\n])" : END; }
    else if (char === ".") { at += 1; atom = "[^\\n]"; }
    else {
      const whole = String.fromCodePoint(source.codePointAt(at)!); at += whole.length;
      atom = SYNTAX.has(whole) && whole !== "/" ? `\\${whole}` : whole;
    }
    const repeat = /^(?:[*+?]|\{\d*(?:,\d*)?\})/.exec(source.slice(at, at + 16))?.[0];
    if (!repeat) return atom;
    at += repeat.length;
    const times = repeat.startsWith("{,") ? `{0${repeat.slice(1)}` : repeat;
    if (source[at] === "+") { at += 1; return atomic(atom + times); }
    if (source[at] === "?") { at += 1; return `${atom}${times}?`; }
    return atom + times;
  };
  const choice = (): string => {
    let out = "";
    while (at < source.length && source[at] !== ")") {
      if (source[at] === "|") { out += "|"; at += 1; } else out += term();
    }
    return out;
  };
  const out = choice();
  if (at < source.length) fail("a stray bracket");
  return out;
}

/** With case ignored, Python takes the dotted capital I and the dotless i for an i, and JavaScript an iota below for a letter. */
const ODD = /[\u0130\u0131\u0345]/u, alike = (text: string): string => text.replace(/[\u0130\u0131]/gu, "i").replace(/\u0345/gu, "\u0301");

export class Rule {
  private readonly regex: RegExp;
  private readonly folds: boolean;
  constructor(source: string, flags: PythonFlags = {}) {
    this.folds = flags.ignoreCase !== false;
    this.regex = new RegExp(translate(source, flags.multiline), this.folds ? "iu" : "u");
  }
  /** re.search */
  test(text: string): boolean {
    return this.regex.test(this.folds && ODD.test(text) ? alike(text) : text);
  }
  /** re.sub with fixed text */
  replace(text: string, by: string): string { return text.replace(new RegExp(this.regex, `${this.regex.flags}g`), () => by); }
}

export const python = (source: string, flags?: PythonFlags): Rule => new Rule(source, flags);
/** re.fullmatch */
export const whole = (source: string, flags?: PythonFlags): Rule => new Rule(`\\A(?:${source})\\Z`, flags);
