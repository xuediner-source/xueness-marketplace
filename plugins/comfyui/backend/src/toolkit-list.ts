/**
 * What the ai-toolkit on this computer can train, as it says itself at this moment. It hands out its list as program
 * code for its own page. That code is read here and never run: names and settings are taken where they stand as plain
 * values, and whatever has to be worked out is left alone.
 */
import { isDict, type Dict } from "./types.ts";

/** One entry of its list. `settings`: what choosing it sets, by the place in the job's configuration. */
export interface Trainable {
  arch: string;
  name: string;
  group: string;
  /** The repository it trains on. */
  base: string;
  /** Where its terms have to be accepted first. */
  gate: string | null;
  settings: Dict;
}

/** Stands for anything that is not written down as a value. */
const WORKED_OUT = Symbol("worked out");
const MAX_DEPTH = 40, IDENT = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy, NUMBER = /-?(?:0x[\da-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iuy;
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

class Reader {
  private readonly text: string;
  private readonly known: ReadonlyMap<string, unknown>;
  at: number;
  constructor(text: string, at: number, known: ReadonlyMap<string, unknown>) { this.text = text; this.at = at; this.known = known; }

  private match(pattern: RegExp): string | null { pattern.lastIndex = this.at; const found = pattern.exec(this.text)?.[0]; if (found === undefined) return null; this.at += found.length; return found; }
  private space(): void {
    for (;;) {
      this.match(/\s+/uy);
      if (this.text.startsWith("//", this.at)) { const end = this.text.indexOf("\n", this.at); this.at = end < 0 ? this.text.length : end; }
      else if (this.text.startsWith("/*", this.at)) { const end = this.text.indexOf("*/", this.at + 2); this.at = end < 0 ? this.text.length : end + 2; }
      else return;
    }
  }
  private peek(): string { this.space(); return this.text[this.at] ?? ""; }

  /** A quoted text; a template with something put into it is worked out. */
  private quoted(): unknown {
    const quote = this.text[this.at]!;
    let out = "", plain = true;
    for (this.at += 1; this.at < this.text.length && this.text[this.at] !== quote; this.at += 1) {
      const char = this.text[this.at]!;
      if (char === "\\") {
        this.at += 1;
        const next = this.text[this.at] ?? "", code = next === "u" ? this.match(/u\{[\da-f]+\}|u[\da-f]{4}/iuy) : next === "x" ? this.match(/x[\da-f]{2}/iuy) : null;
        if (code) { out += String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(code.replace(/^[ux]\{?|\}$/giu, ""), 16) || 0)); this.at -= 1; } else out += next === "\n" ? "" : ESCAPES[next] ?? next;
      } else if (quote === "`" && char === "$" && this.text[this.at + 1] === "{") { plain = false; this.at += 1; this.skip(); } else out += char;
    }
    this.at += 1;
    return plain ? out : WORKED_OUT;
  }

  /** Passes over one bracket and all that is in it, or over the rest of an expression up to the comma or bracket after it. */
  private skip(): void {
    let depth = 0, before = "";
    for (; this.at < this.text.length;) {
      const char = this.peek();
      if (!char || (depth === 0 && /[,\])};]/u.test(char))) return;
      if (/["'`]/u.test(char)) { this.quoted(); before = "x"; if (depth === 0 && this.text[this.at - 1] === undefined) return; continue; }
      // A slash where a value has to begin starts a pattern, whose brackets and quotes mean nothing.
      if (char === "/" && (before === "" || /[(,=:[!&|?{};+\-*%~^<>]/u.test(before))) { if (this.match(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/[a-z]*/iuy)) { before = "x"; continue; } }
      if (/[([{]/u.test(char)) depth += 1;
      this.at += 1; before = char;
      if (/[)\]}]/u.test(char)) { depth -= 1; before = "x"; if (depth === 0 && this.closes()) return; }
    }
  }
  /** After a bracket: nothing more follows that belongs to the same expression. */
  private closes(): boolean { return /^[,\])};]?$/u.test(this.peek()); }

  /** The names and plain values of one declaration, up to its end. */
  declared(): [string, unknown][] {
    const out: [string, unknown][] = [];
    for (;;) {
      this.space();
      const name = this.match(IDENT);
      if (name === null || this.peek() !== "=") return out;
      this.at += 1;
      out.push([name, this.value()]);
      if (this.peek() !== ",") return out;
      this.at += 1;
    }
  }
  value(depth = 0): unknown {
    const start = this.at, found = this.single(depth);
    // Followed by anything but the end of a value it was only the beginning of an expression.
    if (this.closes()) return found;
    if (this.at === start) this.at += 1;
    this.skip();
    return WORKED_OUT;
  }
  private single(depth: number): unknown {
    const char = this.peek();
    if (depth > MAX_DEPTH) { this.skip(); return WORKED_OUT; }
    if (/["'`]/u.test(char)) return this.quoted();
    if (char === "[") return this.list(depth);
    if (char === "{") return this.object(depth);
    const number = /[-\d.]/u.test(char) ? this.match(NUMBER) : null;
    if (number !== null) return Number(number);
    const word = this.match(IDENT);
    if (word === "true" || word === "false") return word === "true";
    if (word === "null") return null;
    if (word === "undefined") return undefined;
    if (word === "void" && this.peek() === "0") { this.at += 1; return undefined; }
    return word !== null && this.known.has(word) ? this.known.get(word) : WORKED_OUT;
  }
  private list(depth: number): unknown[] {
    const out: unknown[] = [];
    for (this.at += 1; this.at < this.text.length;) {
      const char = this.peek();
      if (char === "]") { this.at += 1; break; }
      if (char === ",") { this.at += 1; continue; }
      if (this.text.startsWith("...", this.at)) { this.at += 3; this.value(depth + 1); continue; }
      const from = this.at;
      out.push(this.value(depth + 1));
      if (this.at === from) this.at += 1;
    }
    return out;
  }
  private object(depth: number): Dict {
    const out = Object.create(null) as Dict;
    for (this.at += 1; this.at < this.text.length;) {
      const char = this.peek();
      if (char === "}") { this.at += 1; break; }
      if (char === ",") { this.at += 1; continue; }
      const from = this.at, key = /["']/u.test(char) ? this.quoted() : this.match(IDENT) ?? this.match(NUMBER);
      if (typeof key === "string" && this.peek() === ":") { this.at += 1; out[key] = this.value(depth + 1); }
      // A method, a spread, a shorthand: not a value that is written down.
      else { this.skip(); if (this.at === from) this.at += 1; }
    }
    return out;
  }
}

/** Constants a module puts to use in its list, as far as they are plain values. */
function constants(code: string): Map<string, unknown> {
  const known = new Map<string, unknown>();
  for (const found of code.matchAll(/(?:^|;)[ \t]*(?:const|let|var)\s+(?=[\p{ID_Start}$_][\p{ID_Continue}$]*\s*=\s*["'`\d[{-])/gmu)) {
    if (known.size > 500) break;
    for (const [name, value] of new Reader(code, found.index + found[0].length, known).declared()) if (value !== WORKED_OUT) known.set(name, value);
  }
  return known;
}

/** The entries of one module. */
export function readList(code: string): Dict[] {
  const found = /\bAI_TOOLKIT_UI_MODELS\s*=\s*(?=\[)/u.exec(code);
  if (!found) return [];
  const rows = new Reader(code, found.index + found[0].length, constants(code)).value();
  return Array.isArray(rows) ? rows.filter(isDict) : [];
}

const str = (value: unknown, most = 200): string => typeof value === "string" ? value.trim().slice(0, most) : "";
/** Values the list says are to be worked out never reach a configuration. */
const written = (value: unknown): boolean => value !== WORKED_OUT && (Array.isArray(value) ? value.every(written) : !isDict(value) || Object.values(value).every(written));
const PLACE = /^config\.process\[0\]\.((?:model|train|network|sample|save|datasets\[x\])(?:\.\w+)+)$/u;

/** The answer of `/api/model-archs`: every model of every module, with what choosing it sets. */
export function readTrainables(answer: unknown): Trainable[] {
  const modules = isDict(answer) && Array.isArray(answer.modules) ? answer.modules.filter(isDict) : [], seen = new Set<string>();
  return modules.flatMap((module) => { try { return readList(str(module.code, 4_000_000)); } catch { return []; } }).flatMap((row): Trainable[] => {
    const arch = str(row.name), settings: Dict = {};
    if (!/^[\w.:+-]{1,80}$/u.test(arch) || seen.has(arch)) return [];
    seen.add(arch);
    // Each setting comes as a pair: the value while this model is chosen, and the one afterwards.
    for (const [key, pair] of Object.entries(isDict(row.defaults) ? row.defaults : {})) { const place = PLACE.exec(key)?.[1]; if (place && Array.isArray(pair) && pair[0] !== undefined && written(pair[0])) settings[place] = pair[0]; }
    const base = str(settings["model.name_or_path"]), gate = str(row.gateUrl);
    return [{ arch, name: str(row.label) || arch, group: str(row.group), base, gate: /^https:\/\/huggingface\.co\//u.test(gate) ? gate : null, settings }];
  });
}

/** The repository its base is in; the list also names single files in one. */
export const repoOf = (row: Pick<Trainable, "base">): string => /^[\w.-]+\/[\w.-]+(?=\/|$)/u.exec(row.base)?.[0] ?? "";
/** Trained from pictures and words alone: no clips, no sound, no pairs of before and after. */
export const fromPictures = (row: Trainable): boolean => !["video", "audio", "llm", "instruction"].includes(row.group) && !/\bedit\b/iu.test(row.name) && repoOf(row) !== "";
