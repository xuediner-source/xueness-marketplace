/**
 * Typed text that would run a dangerous command. Input to terminals is already closed for everything but clicks; this
 * covers the other places a command can be typed (the Run box, an address bar of Explorer, an editor's own terminal).
 * Shells drop quotes, backslashes, carets and escape codes inside a word, so the text is read the ways they read it: a
 * further reading only ever adds a refusal.
 */
import { pattern, WORD, WS } from "./pytext.ts";
import { python, type Rule, whole } from "./pyregex.ts";
import { DENY_TEXT, WINDOWS_ASK_TEXT, WINDOWS_DENY_ANYWHERE, WINDOWS_DENY_COMMAND, WINDOWS_DENY_LAUNCH, WINDOWS_DENY_TEXT } from "./words-shell.ts";

const raw = String.raw;
const DENY = python(DENY_TEXT, { multiline: true });
const WIN_DENY = python(WINDOWS_DENY_TEXT), WIN_ANYWHERE = python(WINDOWS_DENY_ANYWHERE);
const WIN_COMMAND = python(WINDOWS_DENY_COMMAND), WIN_LAUNCH = python(WINDOWS_DENY_LAUNCH), WIN_ASK = python(WINDOWS_ASK_TEXT);
/** Cheap looks before the two slow patterns: neither can match without one of these. */
const COMMAND_WORD = python(raw`del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|cipher|remove-item|ri|rm|clear-disk|`
  + raw`initialize-disk|format-volume|remove-partition|remove-volume|stop-computer|restart-computer|stop-process|invoke-expression|iex|format|sc|reg|vssadmin|[-/–—―]e`);
const SHELL_WORD = python("cmd|comspec|powershell|pwsh");

/** Everything that types as Return. */
const BREAKS = "\\n\\r\\x03\\x0b\\x0c\\x1c-\\x1e\\x85\\u2028\\u2029";
const BREAK = new RegExp(`[${BREAKS}]`, "u");
export const hasLineBreak = (text: string): boolean => BREAK.test(text);
/** Invisible characters and combining marks, which can sit inside a word. */
const MARKS = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/gu;
/** Quotes round a bare word. */
const QUOTED_WORD = pattern(raw`(['"])([\w./-]*)\1`, "gu");
const bare = (text: string): string => text.replace(QUOTED_WORD, "$2");

const SIMPLE: Record<string, number> = { a: 7, b: 8, e: 27, E: 27, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, "'": 39, '"': 34, "?": 63 };
const KEEP = new RegExp(`^[${WORD}./-]$`, "u");
/** One escape of a $'...' string at `at`: its code, or the text a shell leaves as it is, and where it ends. */
function escape(text: string, at: number): [number | string, number] {
  const char = text[at + 1] ?? "", rest = text.slice(at + 2, at + 10);
  if (char in SIMPLE) return [SIMPLE[char]!, at + 2];
  const hex = char === "x" ? /^[0-9a-f]{1,2}/i.exec(rest) : char === "u" ? /^[0-9a-f]{1,4}/i.exec(rest) : char === "U" ? /^[0-9a-f]{1,8}/i.exec(rest) : null;
  if (hex) return [Number.parseInt(hex[0], 16), at + 2 + hex[0].length];
  const octal = /^[0-7]{1,3}/.exec(text.slice(at + 1, at + 4));
  if (octal) return [Number.parseInt(octal[0], 8) & 0xff, at + 1 + octal[0].length];
  if (char === "c" && at + 2 < text.length) {
    const of = String.fromCodePoint(text.codePointAt(at + 2)!), next = at + 2 + of.length;
    return [(Buffer.from(of.toUpperCase())[0] ?? 0) & 0x1f, of === "\\" && text[next] === "\\" ? next + 1 : next];
  }
  return char ? [`\\${char}`, at + 2] : ["\\", at + 1];
}
function decoded(code: number): string {
  if (code === 0) return "\0";
  if (code >= 0x80000000) return "";
  if (code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) return "_";
  const char = String.fromCodePoint(code);
  return KEEP.test(char) ? char : "_";
}
/** $'...' written out. `cut`: a NUL ends the string, as in bash. */
function dollarStrings(text: string, cut: boolean): string {
  let out = "";
  for (let i = 0; i < text.length;) {
    const next = text[i] === "$" ? text[i + 1] : "";
    if (next === '"') { i += 1; continue; }
    if (next !== "'") { out += text[i]; i += 1; continue; }
    let end = i + 2;
    while (end < text.length && text[end] !== "'") end += text[end] === "\\" ? 2 : 1;
    if (end >= text.length) return out + text.slice(i);
    const body = text.slice(i + 2, end);
    for (let k = 0; k < body.length;) {
      let piece = body[k]!;
      if (piece === "\\") { const [value, to] = escape(body, k); k = to; piece = typeof value === "string" ? value : decoded(value); } else k += 1;
      if (piece === "\0") { if (cut) break; piece = "_"; }
      out += piece;
    }
    i = end + 1;
  }
  return out;
}
/** A $'...' stuck to a word, or whose escape codes spell a letter or a digit: that is how a command name is hidden. */
const STUCK = /[\p{L}\p{N}]\$'|\$'(?:[^'\\]|\\[^])*'[\p{L}\p{N}]/u;
export function spellsInCodes(text: string): boolean {
  if (STUCK.test(text)) return true;
  for (let i = text.indexOf("$'"); i >= 0; i = text.indexOf("$'", i)) {
    let k = i + 2;
    while (k < text.length && text[k] !== "'") {
      if (text[k] !== "\\") { k += 1; continue; }
      if (/[xuU0-7]/.test(text[k + 1] ?? "")) {
        const [value, to] = escape(text, k); k = to;
        if (typeof value === "number" && value < 0x80 && /[0-9A-Za-z]/.test(String.fromCharCode(value))) return true;
      } else k += 2;
    }
    i = Math.max(k - 1, i + 2);
  }
  return false;
}

/** The readings of a Unix shell, one after the other, each on its own line. */
export function unixReadings(text: string): string {
  const plain = text.replace(/\$\{IFS\}|\$IFS/g, " ").replace(/\\\r?\n/g, " ");
  const all = plain.includes("$'") || plain.includes('$"') ? [plain, dollarStrings(plain, true), dollarStrings(plain, false)] : [plain];
  return [...new Set(all.map((t) => bare(t).replace(/\\(?=[A-Za-z0-9./-])/g, "")))].join("\n;\n");
}
const CONTINUED = new RegExp(`\\\\[${BREAKS}]`, "gu");
const joined = (text: string): string => text.replace(/\\\r\n/g, "").replace(CONTINUED, "");

// Saved from the network, then run by a later command on the same line.
const FETCH = new Set(["curl", "wget"]);
const OUTPUT = whole(raw`-[A-Za-z0-9]*[oO]|--output|--output-document`, { ignoreCase: false });
const ATTACHED = /^(?:--(?:output|output-document)=(.+)|-[A-Za-z0-9]*?[oO](.+))$/s;
const RUNNER = /^(?:(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish|python[0-9.]*|perl[0-9.]*|ruby|node(?:js)?|php[0-9.]*|osascript|source|\.))$/i;
const WRAPPER = /^(?:env|command|exec|nohup|xargs|busybox|nice|setsid|time|stdbuf|timeout|sudo|doas|caffeinate|unbuffer|arch|ionice|chrt|flock|parallel|taskset|unshare)$/i;
const WRAPPER_VALUE = /^(?:[A-Za-z0-9_]+=.*|[0-9][0-9.]*[smhdSMHD]?)$/s;
const last = (word: string): string => word.slice(word.lastIndexOf("/") + 1);
const lower = (word: string): string => word.replace(/[A-Z]/g, (c) => c.toLowerCase());
const fileName = (word: string): string => lower(last(word.replace(/\/+$/, "")));
const isFetch = (word: string): boolean => FETCH.has(lower(last(word)));
const wordsOf = (text: string): string[] => text.match(/[^ \t\n\r\f\v'"<>|]+/g) ?? [];

function savedNames(command: string): string[] {
  const names: string[] = [], add = (word: string): void => { const name = fileName(word); if (name && name !== "-") names.push(name); };
  for (const stage of command.split("|")) {
    const tokens = stage.match(/[^ \t\n\r\f\v'"<>|]+|>/g) ?? [], fetches = tokens.some(isFetch), tee = !!tokens[0] && fileName(tokens[0]) === "tee";
    let take = false;
    for (const [i, token] of tokens.entries()) {
      if (token === ">") { take = true; continue; }
      if (take) { take = false; add(token); } else if (token.startsWith("-")) {
        const attached = ATTACHED.exec(token);
        if (OUTPUT.test(token)) take = true; else if (attached) add(attached[1] ?? attached[2]!);
        continue;
      }
      if (tee && i > 0) add(token); else if (fetches && token.includes("/") && !isFetch(token)) add(token.split(/[?#]/)[0]!);
    }
  }
  return names;
}
function runsSaved(words: string[], saved: ReadonlySet<string>): boolean {
  let i = 0;
  while (i < words.length && (WRAPPER.test(last(words[i]!)) || WRAPPER_VALUE.test(words[i]!))) {
    i += 1;
    while (words[i]?.startsWith("-")) i += 1;
  }
  const first = words[i];
  if (first === undefined) return false;
  if (first.includes("/") && saved.has(fileName(first))) return true;
  const file = RUNNER.test(last(first)) ? words.slice(i + 1).find((word) => !word.startsWith("-")) : undefined;
  return file !== undefined && saved.has(fileName(file));
}
export function runsDownload(text: string): boolean {
  for (const line of text.split(/[\r\n]+/)) {
    const saved = new Set<string>();
    for (const command of line.split(/[;&]+/)) {
      if (saved.size && command.split("|").some((stage) => runsSaved(wordsOf(stage), saved))) return true;
      if (wordsOf(command).some(isFetch)) for (const name of savedNames(command)) saved.add(name);
    }
  }
  return false;
}
const unix = (text: string): boolean => { const read = unixReadings(text); return DENY.test(read) || runsDownload(read); };
export const unixDenies = (text: string): boolean => unix(text) || joined(text) !== text && unix(joined(text));

// cmd drops a ^ before a character; after a quote or a slash it is the anchor of a regular expression and stays.
const CMD_CARET = pattern(raw`(/[cCkK]\s*")\^`, "gu"), CARET = /(?<!["'/])\^/g;
const noCaret = (text: string): string => text.replace(CMD_CARET, "$1").replace(CARET, "");
const reads = (rule: Rule, text: string): boolean => [...new Set([text, text.replace(MARKS, "")])]
  .some((t) => rule.test(t) || t.includes("^") && rule.test(noCaret(t)));

const PROSE = /^[\p{L}\p{N}\s\x1c-\x1f\x85.,!?'\-:\\/]*$/u;
const NOT_PROSE = new Set(["start", "saps", "start-process", "return", "throw", "exit", "call", "do", "else", "if", "then", "elif", "time", "exec", "nohup", "env", "command", "winpty"]);
const before = (word: string): boolean => /\p{L}|\p{No}|\p{Nl}/u.test(word) && !NOT_PROSE.has(word.replace(/[.,!?:']+$/, ""));
/** "start" in a sentence ("please start rm work on the branch"), not as the command. */
function inSentence(text: string): boolean {
  const plain = text.replace(MARKS, "").replaceAll("\u017f", "s").replaceAll("\u212a", "k"), low = plain.toLowerCase();
  if (!PROSE.test(plain) || /(?<![\p{L}\p{N}])if(?![\p{L}\p{N}])/u.test(low)) return false;
  const words = low.split(/[\s\x1c-\x1f\x85]+/).filter(Boolean);
  let found = false;
  for (const [k, word] of words.entries()) for (const hit of word.matchAll(/(?<![\p{L}\p{N}])start(?![\p{L}\p{N}])/gu)) {
    found = true;
    if (hit.index > 0 || k === 0 || !before(words[k - 1]!)) return false;
  }
  return found;
}

const VARIABLES = [raw`%[A-Za-z_][\w#$@.{}()-]*(?::[^%\r\n]*)?%`, raw`![A-Za-z_][\w#$@.{}()-]*(?::[^!\r\n]*)?!`];
const SPLIT = pattern(VARIABLES.map((v) => `(?<=[A-Za-z])${v}|${v}(?=[A-Za-z])`).join("|"), "gu");
const STRING = raw`(?:'[\w./-]*'|"[\w./-]*")`, BUILT = pattern(raw`[&.]\s*\(\s*(${STRING}(?:\s*\+\s*${STRING})+)\s*\)`, "gu");
const JOINTS = new RegExp(`['"+${WS}]`, "gu");
function windowsReadings(text: string): string[] {
  const read = (expand: boolean): string => {
    let out = text.replace(/\^\r?\n/g, "").replace(/`\r?\n/g, " ");
    if (expand) out = out.replace(BUILT, (_, parts: string) => `& ${parts.replace(JOINTS, "")}`);
    out = bare(out).replace(CMD_CARET, "$1").replace(/(?<!["'/])\^(?=[A-Za-z0-9_.-])|`(?=[A-Za-z0-9_.-])/g, "");
    return expand ? out.replace(SPLIT, "") : out;
  };
  return [...new Set([text, read(false), read(true)])];
}
const caretReading = (text: string): string => noCaret(bare(text.replace(/[\^`]\r?\n/g, " "))).replace(/`(?=[A-Za-z0-9_.-])/g, "");

export function windowsDenies(text: string): boolean {
  return reads(WIN_DENY, text) || reads(WIN_ANYWHERE, text) && !inSentence(text)
    || /[\^`'"]/.test(text) && WIN_DENY.test(caretReading(text))
    || windowsReadings(text).some((t) => COMMAND_WORD.test(t) && (WIN_COMMAND.test(t) || SHELL_WORD.test(t) && WIN_LAUNCH.test(t)));
}
export const windowsAsks = (text: string): boolean => reads(WIN_ASK, text);
