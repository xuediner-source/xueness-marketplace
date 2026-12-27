/**
 * What needs no model: "scroll down", "下一页", "open Calculator", "again". Matched before any request, turned into ordinary
 * command lines, and run through the same safety rules and the same mode as a line a model wrote. A sentence that only looks
 * like one of these ("open the settings and turn on dark mode") goes to the model.
 */
import { instantCN } from "./instant-zh.ts";
import { parseCombo } from "./keys.ts";
import { MAX_OPEN_CHARS as MAX_LINK_CHARS, MAX_TYPE_CHARS, quote } from "./lines.ts";
import { instantLink, linkError } from "./links.ts";
import { isPrintable, length, pattern as re, round, strip, words } from "./pytext.ts";

export interface Intent {
  kind: "open" | "scroll" | "press" | "click" | "type" | "repeat";
  /** open: the name; type: the text. */ text?: string; keys?: string[]; dx?: number; dy?: number; button?: "left" | "right"; count?: number;
  /** repeat: 1 is the same again, 0.5 a little more. */ scale?: number;
  /** scroll: pages, down is positive. */ pages?: number;
  /** Said as "switch to X": a name no app has goes to the planner. */ change?: boolean;
}
export interface Said { /** When and how far the last scroll of this session went. */ lastScroll?: { at: number; dx: number; dy: number } | null; now?: number; platform: "macos" | "windows"; /** The app input goes to. */ app?: string | null }
export class InstantError extends Error { override name = "InstantError"; }

export const REPEAT_WINDOW_S = 15, NOTCH_PX = 120, DEFAULT_NOTCHES = 3, MAX_NOTCHES = 30, MAX_PAGES = 10;
const PAGE = 0.85, MAX_NAME = 60;

const TASKY = re("\\b(?:and|then|in|into|on|onto|to|with|for|from|at|about|after|before|until|so|that|which|if)\\b|[,;:!?]"), ARTICLE = re("^(?:a|an|the|my|some|this|that|new)\\b"), OPEN_NAME = /^[\p{L}\p{N}_ .'&+~/-]+$/u;
const POLITE = re("^(?:please\\s+|hey\\s+(?:geodesic|xueness)[,\\s]+|(?:geodesic|xueness)[,\\s]+|can you\\s+|could you\\s+)+"), PLEASE = re("\\s+please[.!]*$");
const SCROLL = re("^scroll\\s+(up|down)(?:\\s+(?:by\\s+)?(\\d{1,3})(?:\\s+(?:times|notches|steps|lines))?|\\s+(a\\s+(?:little\\s+)?bit|a\\s+little|a\\s+lot|more))?$");
const PAGE_SCROLL = re("^(?:scroll|go|move)\\s+(up|down)\\s+(?:by\\s+)?(?:(half)\\s+(?:a\\s+|of\\s+a\\s+)?|(a|one|two|three|four|five|\\d{1,2})\\s+(?:full\\s+|whole\\s+|entire\\s+)?)(?:page|screen)s?$");
const NUMBERS: Readonly<Record<string, number>> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const PAGE_KEY = re("^page\\s+(up|down)$"), ANOTHER = re("^(?:another|one\\s+more|next)\\s+(?:full\\s+)?(?:page|screen)$|^another(?:\\s+one)?$"), TAB = re("^(?:(?:go|switch)\\s+to\\s+)?(?:the\\s+)?(next|previous|prev)\\s+tab$");
const SWITCH = re("^switch\\s+to\\s+(.+)$"), ZOOM = re("^zoom\\s+(in|out)$"), CLICK = re("^(?:(double|right)[\\s\\-]+)?click(?:\\s+(?:here|there|it|that))?$");
const AGAIN = re("^(?:(again|once\\s+more|one\\s+more\\s+time|keep\\s+going|keep\\s+scrolling|scroll\\s+more|more)|((?:a\\s+)?(?:little|tiny|bit|wee)(?:\\s+bit)?\\s+more))$");
/** "switch to <these>" is no app. */
const NOT_AN_APP = new Set("tab tabs window windows mode theme view account profile desktop space screen page list grid column columns one other next previous last first incognito fullscreen full split dark light english language keyboard layout drive background guide private dry-run it this that them him her".split(" "));
export type Shortcut = "find" | "back" | "forward" | "reload" | "new_tab" | "undo";
const SHORTCUTS: readonly [Shortcut, RegExp][] = [
  ["find", re("^(?:find|find\\s+(?:on|in)\\s+(?:this\\s+|the\\s+)?page|(?:open|show)\\s+(?:the\\s+)?find(?:\\s+bar)?|search\\s+(?:on\\s+)?(?:this|the)\\s+page|abr[ea]\\s+(?:la\\s+)?barra\\s+de\\s+b[uú]squeda|buscar\\s+en\\s+(?:la|esta)\\s+p[aá]gina)$")],
  ["back", re("^(?:(?:go\\s+)?back|go\\s+back\\s+a\\s+page|(?:ir\\s+)?atr[aá]s|vuelve\\s+atr[aá]s|volver(?:\\s+atr[aá]s)?|regresar)$")], ["forward", re("^(?:go\\s+forward|(?:ir\\s+)?adelante|avanzar)$")],
  ["reload", re("^(?:(?:reload|refresh)(?:\\s+(?:the|this)\\s+page)?|(?:recarga|recargar|actualiza|actualizar)(?:\\s+(?:la|esta)\\s+p[aá]gina)?)$")],
  ["new_tab", re("^(?:(?:open\\s+)?(?:a\\s+)?new\\s+tab|(?:abr[ea]\\s+)?(?:una\\s+)?nueva\\s+pesta[nñ]a)$")], ["undo", re("^(?:undo(?:\\s+(?:that|it|this))?|deshac(?:er|e)(?:\\s+eso)?)$")],
];
const BROWSERS = new Set("chrome msedge edge arc orion zen duckduckgo librewolf waterfox floorp vivaldi sigmaos dia comet thorium yandex whale epiphany konqueror firefox 360se 360chrome qqbrowser sogouexplorer".split(" ").concat("zen browser", "tor browser", "mullvad browser", "naver whale", "gnome web"));
const BROWSER_FAMILY = /^(?:google\s+chrome|chromium|microsoft\s+edge|mozilla\s+firefox|firefox|safari|brave(?:\s+browser)?|opera)(?:\s.*)?$/;

/** An app, by the name its window or its program goes by. */
export function isBrowser(app: string | null | undefined): boolean {
  if (typeof app !== "string") return false;
  const name = strip(strip(app).toLowerCase().replace(/\.exe$/, ""));
  return BROWSERS.has(name) || BROWSER_FAMILY.test(name);
}
/** These keys mean something else outside a browser (Ctrl+R answers a mail, for one), so they are pressed without a model only in one. */
export function shortcut(name: Shortcut, { app, platform }: Pick<Said, "app" | "platform">): Intent | null {
  if (name !== "undo" && !isBrowser(app)) return null;
  const mac = platform === "macos";
  if (name === "back") return { kind: "press", keys: mac ? ["cmd", "["] : ["option", "left"] };
  if (name === "forward") return { kind: "press", keys: mac ? ["cmd", "]"] : ["option", "right"] };
  return { kind: "press", keys: [mac ? "cmd" : "control", { find: "f", reload: "r", new_tab: "t", undo: "z" }[name]] };
}
export const zoom = (inward: boolean, platform: Said["platform"]): Intent => ({ kind: "press", keys: [platform === "macos" ? "cmd" : "control", inward ? "=" : "-"] });

export function quoted(text: string): string | null {
  const s = strip(text), pairs: Readonly<Record<string, string>> = { '"': '"', "'": "'", "“": "”", "「": "」", "『": "』", "《": "》" };
  return s.length >= 2 && (pairs[s[0]!] === s.at(-1) || s[0] === "“" && s.at(-1) === "“") ? s.slice(1, -1) : null;
}
/** Text to be typed as it is: one printable line. */
export const typed = (body: string): Intent | null => !body || length(body) > MAX_TYPE_CHARS || !isPrintable(body) ? null : { kind: "type", text: body };
/** Within 15 seconds of a scroll, the same one again. */
export function repeat(scale: number, { lastScroll, now }: Pick<Said, "lastScroll" | "now">): Intent | null {
  if (!lastScroll || now === undefined || now < lastScroll.at || now - lastScroll.at > REPEAT_WINDOW_S || !lastScroll.dx && !lastScroll.dy) return null;
  return { kind: "repeat", dx: lastScroll.dx, dy: lastScroll.dy, scale };
}

const without = (text: string, tail: string): string => strip(text.replace(re(`\\s(?:${tail})$`), ""));
function openName(rest: string): string | null {
  const name = without(without(strip(rest.replace(re("^(?:the|my)\\s+"), "")), "app|application"), "folder");
  if (!name || length(name) > MAX_NAME || words(name).length > 4 || !OPEN_NAME.test(name) || ARTICLE.test(name) || TASKY.test(name)) return null;
  return ["tab", "window", "it", "this", "that", "up", "a new tab", "new tab"].includes(name.toLowerCase()) ? null : name;
}

/** The instant command somebody asked for, or null: then it is for the model. */
export function match(text: string, said: Said): Intent | null {
  if (strip(text).includes("\n") || length(text) > MAX_TYPE_CHARS + 16) return null;
  let request = strip(text).replace(POLITE, "");
  // Politeness goes before the sentence's full stop, which may belong to an address.
  if (PLEASE.test(request)) request = strip(request.replace(PLEASE, "")).replace(/,$/, "");
  const opened = re("^open\\s+(.+)$").exec(request);
  if (opened) {
    const rest = opened[1]!, named = quoted(rest);
    if (named !== null || !re("\\s").test(rest)) {
      let link = instantLink(named || rest);
      // "Open Amazon.com." ends in the full stop of the sentence. Without it the name has to be a real address; an app keeps its name.
      if (named === null && rest.endsWith(".") && !/[/#?]/.test(rest) && !link?.startsWith("https://")) { const again = instantLink(rest.slice(0, -1)); if (again?.startsWith("https://")) link = again; }
      if (link) return { kind: "open", text: link };
    }
  }
  const s = strip(request.replaceAll("’", "'").replace(/[ .!]+$/, ""));
  if (!s) return null;
  const low = s.toLowerCase(), first = re("^([^\\s]+)(?:\\s+([\\s\\S]*))?$").exec(s);
  if (!first) return null;
  const verb = first[1]!.toLowerCase(), rest = strip(first[2] ?? "");
  // Words in quotes are words to act on, never a shortcut.
  if (!/["'“”‘«»]/.test(s)) {
    const phrase = strip(low.normalize("NFC").replace(/^[¡¿]+/, "")), hit = SHORTCUTS.find(([, pattern]) => pattern.test(phrase));
    // "open the find bar" outside a browser must not become an app called "find bar".
    if (hit) return shortcut(hit[0], said);
  }
  if (verb === "type" && rest) {
    const exact = quoted(rest);
    return exact !== null ? typed(exact) : ARTICLE.test(rest) || TASKY.test(rest) ? null : typed(rest);
  }
  if (verb === "open" && rest) { const name = openName(rest); return name ? { kind: "open", text: name } : null; }
  const to = SWITCH.exec(s);
  if (to && !TAB.test(low)) {
    const name = openName(to[1]!);
    return name && !/[./]/.test(name) && !words(name.toLowerCase()).some((word) => NOT_AN_APP.has(word)) ? { kind: "open", text: name, change: true } : null;
  }
  let m = SCROLL.exec(low);
  if (m) {
    const n = m[2] ? Number(m[2]) : m[3] ? m[3].includes("lot") ? 8 : m[3] === "more" ? DEFAULT_NOTCHES : 1 : DEFAULT_NOTCHES;
    return n < 1 || n > MAX_NOTCHES ? null : { kind: "scroll", dy: (m[1] === "down" ? 1 : -1) * n * NOTCH_PX };
  }
  if ((m = PAGE_SCROLL.exec(low))) {
    const sign = m[1] === "down" ? 1 : -1, n = m[2] ? 0.5 : NUMBERS[m[3]!] ?? Number(m[3]);
    return n < 0.5 || n > MAX_PAGES ? null : { kind: "scroll", pages: sign * n };
  }
  if ((m = PAGE_KEY.exec(low))) return { kind: "scroll", pages: m[1] === "down" ? 1 : -1 };
  if (ANOTHER.test(low)) return repeat(1, said) ?? (/page|screen/.test(low) ? { kind: "scroll", pages: 1 } : null);
  if ((m = TAB.exec(low))) return { kind: "press", keys: m[1] === "next" ? ["control", "tab"] : ["control", "shift", "tab"] };
  if ((m = ZOOM.exec(low))) return zoom(m[1] === "in", said.platform);
  if (verb === "press" && rest) {
    const keys = words(without(rest.replace(re("^the\\s+"), ""), "key|keys").replaceAll("+", " ")), combo = keys.length && keys.length <= 5 ? parseCombo(keys.join("+"), said.platform === "windows") : null;
    return combo ? { kind: "press", keys: combo } : null;
  }
  if ((m = CLICK.exec(low))) return { kind: "click", ...(m[1] === "double" ? { count: 2 } : m[1] === "right" ? { button: "right" as const } : {}) };
  if ((m = AGAIN.exec(low))) return repeat(m[2] ? 0.5 : 1, said);
  return instantCN(s, said);
}

/** At least one line of 40 pixels, in the same direction. */
const scaled = (value: number, by: number): number => value ? Math.sign(value) * Math.max(40, round(Math.abs(value) * by)) : 0;

/** The command lines for it, on a picture of this size. `pointer`: where the person's pointer is in it, if it is. */
export function plan(intent: Intent, width: number, height: number, pointer: [number, number] | null = null): string[] {
  if (width <= 0 || height <= 0) throw new InstantError("no_picture");
  const over = pointer && pointer[0] >= 0 && pointer[0] < width && pointer[1] >= 0 && pointer[1] < height ? pointer : null, [x, y] = over ?? [Math.floor(width / 2), Math.floor(height / 2)];
  switch (intent.kind) {
    case "scroll": return [`scroll ${x} ${y} ${intent.dx ?? 0} ${intent.pages ? Math.sign(intent.pages) * Math.max(NOTCH_PX, round(Math.abs(intent.pages) * height * PAGE)) : intent.dy ?? 0}`];
    case "repeat": return [`scroll ${x} ${y} ${scaled(intent.dx ?? 0, intent.scale ?? 1)} ${scaled(intent.dy ?? 0, intent.scale ?? 1)}`];
    case "press": return ["press " + intent.keys!.join("+")];
    case "type": return ["type " + quote(intent.text!)];
    case "open": {
      const error = linkError(intent.text!);
      if (error) throw new InstantError(error);
      if (length(intent.text!) > MAX_LINK_CHARS) throw new InstantError("open_too_long");
      return ["open " + quote(intent.text!)];
    }
    case "click":
      if (!over) throw new InstantError("no_pointer");
      return [intent.count === 2 ? `double ${x} ${y}` : `click ${x} ${y}${intent.button === "right" ? " right" : ""}`];
  }
}
