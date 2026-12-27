/**
 * How Python reads text, where the line grammar depends on it: its white space, digits, word characters, printable
 * characters, rounding and repr(). The grammar was written in Python (see assets/NOTICE.md); with the same rules here, a
 * line means the same thing as there, which the project's own recorded cases prove.
 */

/** str.isspace(), as the inside of a character class. */
export const WS = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** `\w` of a str pattern, as the inside of a character class. */
export const WORD = "\\p{L}\\p{N}_";
/** `\d` of a str pattern: any decimal digit, not only ASCII. */
export const DIGIT = "\\p{Nd}";
/** `\b` of a str pattern. */
export const EDGE = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;

/** A pattern written the way Python writes it: \s, \w, \d and \b mean there what they mean for a str. */
export function pattern(source: string, flags = "iu"): RegExp {
  let out = "", inside = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!, next = source[i + 1] ?? "";
    if (char === "\\") {
      const set = { s: WS, w: WORD, d: DIGIT }[next];
      out += set ? inside ? set : `[${set}]` : next === "b" && !inside ? EDGE : char + next;
      i += 1; continue;
    }
    if (char === "[" && !inside) inside = true; else if (char === "]") inside = false;
    out += char;
  }
  return new RegExp(out, flags);
}

const LEFT = new RegExp(`^[${WS}]+`, "u"), RIGHT = new RegExp(`[${WS}]+$`, "u"), RUN = new RegExp(`[${WS}]+`, "u"), PLAIN = /^[^\p{C}\p{Z}]*$/u;
export const lstrip = (text: string): string => text.replace(LEFT, "");
export const strip = (text: string): string => lstrip(text).replace(RIGHT, "");
/** str.split() without an argument. */
export const words = (text: string): string[] => text.split(RUN).filter(Boolean);
/** str.isprintable(): of all the spaces only the ordinary one counts. */
export const isPrintable = (text: string): boolean => PLAIN.test(text.replaceAll(" ", ""));
/** len(): characters, not UTF-16 units. */
export const length = (text: string): number => { let n = 0; for (const _ of text) n += 1; return n; };
export const head = (text: string, n: number): string => text.length <= n ? text : Array.from(text).slice(0, n).join("");

/** str.partition(). */
export function partition(text: string, mark: string): [string, string, string] {
  const at = text.indexOf(mark);
  return at < 0 ? [text, "", ""] : [text.slice(0, at), mark, text.slice(at + mark.length)];
}

const isDigit = (cp: number): boolean => /^\p{Nd}$/u.test(String.fromCodePoint(cp));
/** Decimal digits of any script as ASCII ones, as int() and float() read them. */
export function asciiDigits(text: string): string {
  return text.replace(/[^\x00-\x7f]/gu, (char) => {
    const cp = char.codePointAt(0)!;
    if (!isDigit(cp)) return char;
    // The digits of a script are ten in a row; several scripts may follow each other.
    let start = cp;
    while (isDigit(start - 1)) start -= 1;
    return String((cp - start) % 10);
  });
}

/** round(): a half goes to the even neighbour. */
export function round(value: number): number {
  const low = Math.floor(value), rest = value - low;
  const out = rest < 0.5 ? low : rest > 0.5 ? low + 1 : low % 2 === 0 ? low : low + 1;
  return out === 0 ? 0 : out;
}

/** repr() of a str. */
export function repr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = "";
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    if (char === quote || char === "\\") out += "\\" + char;
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (isPrintable(char)) out += char;
    else if (cp <= 0xff) out += "\\x" + cp.toString(16).padStart(2, "0");
    else if (cp <= 0xffff) out += "\\u" + cp.toString(16).padStart(4, "0");
    else out += "\\U" + cp.toString(16).padStart(8, "0");
  }
  return quote + out + quote;
}
