/**
 * The gate every line passes right before it is carried out: do it, ask the person first, or refuse.
 *
 * Paying, sending, deleting and signing in are asked every time, and there is no switch that turns this off. A password
 * is never typed. Locking, signing out and shutting down need the person's own words. Everything the gate reads from the
 * screen is an app's or a page's own text: it can only add a question, never take one away.
 */
import { aboutSigning, alwaysAsks, emptiesBinAt, isPassword, isTextInput, kindOf, riskyTarget, wantsSecret } from "./asks.ts";
import { describeElement, type Command, type Element, elementNames, elementRole, quote } from "./lines.ts";
import { head } from "./pytext.ts";
import { asksFor, chordPower, elementPower, type Power } from "./power.ts";
import { namesBin, riskOf, risky } from "./risk.ts";
import { hasLineBreak, spellsInCodes, unixDenies, windowsAsks, windowsDenies } from "./shell.ts";

export type Why =
  | "credentials" | "signature" | "payment" | "sends" | "deletes" | "risky" | "power" | "closes" | "run-box" | "return-sends" | "return-runs"
  | "unknown-focus" | "unknown-target" | "line-breaks" | "leaves-field" | "defender" | "codes" | "long-line"
  | "shell" | "password" | "power-unasked";
export interface Verdict { action: "allow" | "ask" | "refuse"; why?: Why; what?: string; power?: Power }
const ALLOW: Verdict = { action: "allow" };
const ask = (why: Why, what = ""): Verdict => ({ action: "ask", why, ...(what ? { what } : {}) });
const refuse = (why: Why, what = ""): Verdict => ({ action: "refuse", why, ...(what ? { what } : {}) });

/** What the gate may know when a line is about to run. */
export interface Scene {
  /** The person's own words; the only text that can permit a power action. */
  request: string;
  app: string;
  windows: boolean;
  screen: readonly Element[];
  /** What the line lands on: the numbered control, or what lies under its point. */
  targets: readonly Element[];
  /** What has the keyboard now; null when nobody could say. */
  focus: Element | null;
  /** The whole screen could not be read, or is older than the last thing that changed it. */
  blind?: boolean;
  /** A page is open and none of it could be read: whatever is pressed there may be anything. */
  unseen?: boolean;
}

const CHORDS = ["cmd", "control", "option"], MODIFIERS = new Set([...CHORDS, "shift", "fn"]);
const plainKey = (key: string): string => key.startsWith("right") && key !== "right" ? key.slice(5) : key;
const has = (keys: ReadonlySet<string>, combo: readonly string[]): boolean => combo.every((key) => keys.has(key));
const DELETES = { mac: [["cmd", "delete"]], windows: [["cmd", "delete"], ["shift", "forwarddelete"]] };
const CLOSES = { mac: [["cmd", "q"], ["cmd", "w"]], windows: [["option", "f4"], ["control", "f4"], ["control", "w"], ["control", "q"], ["cmd", "q"], ["cmd", "w"]] };
const SENDS = { mac: [["cmd", "return"], ["cmd", "shift", "d"]], windows: [["control", "return"], ["option", "s"]] };
/** These chords type a carriage return, or run the line in a shell. */
const RETURNS = [["control", "m"], ["control", "j"], ["control", "o"]];
const MOVES = new Set(["up", "down", "left", "right", "tab", "escape", "pageup", "pagedown", "home", "end"]);
const EASY = ["l", "t", "f", "c", "a", "z", "y", "r", "tab", "=", "+", "-", "0", "s", "[", "]"];

const BROWSERS = new Set(["msedge", "chrome", "firefox", "brave", "opera", "vivaldi", "chromium", "arc", "safari", "360se", "360chrome", "qqbrowser", "com.apple.safari", "com.google.chrome", "com.microsoft.edgemac", "org.mozilla.firefox", "com.brave.browser"]);
const base = (app: string): string => app.trim().toLowerCase().replaceAll("\\", "/").split("/").pop()!.replace(/\.exe$/, "");
export const isBrowserApp = (app: string): boolean => BROWSERS.has(base(app)) || /\b(?:chrome|edge|firefox|safari|opera|brave)\b|浏览器/.test(app.toLowerCase());
/** The whole request is to close a tab or a window. */
const CLOSE_TASK = /^\s*(?:(?:please|请|請)[,，\s]*)?(?:(?:close|ferme[rz]?|schlie(?:ß|ss)en?|cierra|chiudi|fecha)\s+(?:(?:this|that|the|my|these|current|active|cette?|la|le|l'|den|das|die|esta|questa|esta|a)\s+){0,3}(?:[\w.'-]+\s+){0,3}(?:tabs?|windows?|onglets?|pesta[nñ]as?|sched[ae]|abas?|fen[eê]tres?|fenster|ventanas?)|(?:关闭|关掉|關閉|關掉|关了|關了)(?:这个|這個|当前|目前|此|这|這)?(?:的)?(?:标签页?|標籤頁?|分页|分頁|窗口|視窗|页面|頁面|网页|網頁)|把?(?:这个|這個|当前|目前)?(?:标签页?|標籤頁?|分页|分頁|窗口|視窗|页面|頁面|网页|網頁)(?:关掉|关闭|關掉|關閉|关了|關了))\s*(?:please|吧|一下)?\s*[.!。！]?\s*$/iu;

const ADDRESS_IDS = new Set(["web_browser_address_and_search_field", "urlbar-input", "view_1012"]);
const ADDRESS_NAMES = new Set(["address and search bar", "search or enter address", "search with google or enter address", "smart search field", "地址和搜索栏", "地址栏和搜索栏", "地址与搜索栏", "搜索或输入网址", "搜索或输入 web 地址", "網址與搜尋列", "位址與搜尋列", "搜尋或輸入網址"]);
/** The browser's own line for an address. */
export const isAddressBar = (el: Element): boolean => ADDRESS_IDS.has(String(el.id ?? "").trim().toLowerCase()) || elementNames(el).some((name) => ADDRESS_NAMES.has(name.toLowerCase()));
/** "Enter your search term", "输入关键字搜索": it says so somewhere in a short name, and nothing about anybody who would read it. */
const SAYS_SEARCH = /\bsearch(?:es|ing)?\b|搜索|搜尋|搜一搜|检索|檢索/iu;
const SEARCH_NAME = /^\s*(?:search|find|filter|搜索|搜尋|查找|筛选|篩選)\b|^(?:搜索|搜尋|查找|筛选|篩選)/iu;
/** Where Return searches or loads and does not send: an address bar by its exact name, or a search field that says so. */
export function searches(el: Element): boolean {
  const role = elementRole(el);
  if (role === "searchfield") return true;
  if (!["edit", "textfield", "combobox", "field"].includes(role)) return false;
  return ADDRESS_IDS.has(String(el.id ?? "").trim().toLowerCase()) || elementNames(el).some((name) => ADDRESS_NAMES.has(name.toLowerCase()) || (SEARCH_NAME.test(name) || name.length <= 60 && SAYS_SEARCH.test(name) && !CHATTY.test(name)) && !risky(name));
}
/** The person's own word for it, and what a button is called that hands words to somebody. */
const LOOK_FOR = /搜|查找|查一下|找一下|找找|\bsearch\b|\blook\s+up\b|\bfind\b/iu, HANDS_ON = /^(?:发送|發送|送出|传送|傳送|发表|發表|发布|發佈|回复|回覆|评论|評論|留言|提交|send|post|reply|comment|submit|tweet|publish)$/iu;
/** Something on the screen hands what is written to somebody. */
export const sendsWords = (screen: readonly Element[]): boolean => screen.some((el) => ["press", "nav"].includes(kindOf(el)) && elementNames(el).some((name) => HANDS_ON.test(name.trim())));
const SCRIPT = /^\s*(?:javascript|data|file|vbscript)\s*:/iu;
const CONTROL = /\p{Cc}/u, FORMAT = /\p{Cf}/gu;
/** One plain line and then a single Return. */
function oneLine(text: string): boolean {
  const body = text.replace(/(?:\r\n|\n|\r)$/, "");
  return body !== text && !!body.trim() && !hasLineBreak(body) && !CONTROL.test(body) && !SCRIPT.test(body.replace(FORMAT, ""));
}
const TERMINAL = /\b(?:terminal|console|shell|bash|zsh|powershell|pwsh|cmd|ssh|tty)\b|终端|終端|控制台/iu;
/** Editors whose document takes Return as a new line. */
const EDITORS = new Set(["notepad", "winword", "wordpad", "obsidian", "typora", "onenote", "com.apple.notes", "com.apple.textedit", "com.microsoft.word", "md.obsidian"]);
const CHATTY = /\b(?:chat|message|reply|comment|ask|prompt|agent|composer|copilot|assistant|send|question|post)|消息|訊息|回复|回覆|评论|評論|发送|發送|聊天/iu;
const writes = (el: Element, app: string): boolean => EDITORS.has(base(app)) && ["document", "textarea", "edit"].includes(elementRole(el))
  && ![...elementNames(el), el.ancestor, el.dialog].some((text) => typeof text === "string" && (CHATTY.test(text) || TERMINAL.test(text)));

const LINE_CAP = 4000;

export class Gate {
  readonly held = new Set<string>();
  mouse = false;
  /** What was typed since the last Return: a command typed in pieces runs as one. */
  private line = "";
  private over = false;
  private typed = false;

  /** A new request: what was typed for the last one no longer says anything about this one. */
  begin(): void { this.typed = false; }

  private keysOf(command: Command): Set<string> {
    const own = command.verb === "press" ? command.args.keys as string[] : command.verb === "hold" && command.args.key !== "mouse" ? [command.args.key as string] : [];
    return own.length ? new Set([...own, ...this.held].map(plainKey)) : new Set();
  }

  assess(command: Command, scene: Scene): Verdict {
    const { verb, args } = command;
    if (verb === "type" || verb === "el_type") return this.typing(args.text as string, verb === "el_type" ? args.element as Element : scene.focus, scene);
    if (verb === "press" || verb === "hold" && args.key !== "mouse") return this.keys(this.keysOf(command), scene, verb === "hold" && args.modifier === true);
    if (["click", "double", "el_press", "drag"].includes(verb) || (verb === "hold" || verb === "release") && (args.key === "mouse" || args.key === "all" && this.mouse)) return this.press(verb, scene);
    if (verb === "open") return riskOf(args.text as string) === 1 ? ask("risky", quote(head(args.text as string, 80))) : ALLOW;
    return ALLOW;
  }

  /** Remembers what ran, for the lines after it. */
  ran(command: Command): void {
    const { verb, args } = command;
    if (verb === "hold") { if (args.key === "mouse") this.mouse = true; else if (args.modifier) this.held.add(plainKey(args.key)); }
    if (verb === "release") { if (args.key === "mouse" || args.key === "all") this.mouse = false; if (args.key === "all") this.held.clear(); else this.held.delete(plainKey(String(args.key))); }
    if (verb === "type" || verb === "el_type") {
      this.typed = true;
      const ended = /[\n\r\x03\x0b\x0c\x1c-\x1e\x85\u2028\u2029](?![\s\S]*[\n\r\x03\x0b\x0c\x1c-\x1e\x85\u2028\u2029])/u.exec(args.text);
      if (ended) { this.line = ""; this.over = false; }
      this.line += ended ? (args.text as string).slice(ended.index + 1) : args.text;
      if (this.line.length > LINE_CAP) { this.line = this.line.slice(-LINE_CAP); this.over = true; }
    }
    if (verb === "press") {
      const keys = this.keysOf(command);
      if (keys.has("v") && (keys.has("control") || keys.has("cmd")) || ![...keys].some((key) => CHORDS.includes(key)) && ![...keys].every((key) => MOVES.has(key) || MODIFIERS.has(key))) this.typed = true;
      if (returns(keys)) { this.line = ""; this.over = false; }
      else if (keys.size === 1 && keys.has("delete")) this.line = Array.from(this.line).slice(0, -1).join("");
    }
  }
  releaseAll(): void { this.held.clear(); this.mouse = false; }

  private text(text: string, windows: boolean): Verdict | null {
    if (unixDenies(text) || windows && windowsDenies(text)) return refuse("shell");
    if (windows && windowsAsks(text)) return ask("defender");
    return spellsInCodes(text) ? ask("codes") : null;
  }

  private typing(text: string, el: Element | null, scene: Scene): Verdict {
    if (el && wantsSecret(el)) return refuse("password", describeElement(el));
    const found = this.text(text, scene.windows) ?? (this.line ? this.text(this.line + text, scene.windows) : null);
    if (found) return found;
    // Under a held key each character is a chord of its own.
    if ([...this.held].some((key) => CHORDS.includes(key))) {
      for (const char of text) {
        const key = hasLineBreak(char) ? "return" : char === " " ? "space" : char === "\t" ? "tab" : char.toLowerCase(), verdict = this.keys(new Set([...this.held, key]), scene, false);
        if (verdict.action !== "allow") return verdict;
      }
      return ALLOW;
    }
    if (scene.blind || !el) return ask("unknown-focus");
    // Older hosts on macOS do not say that a field is one for a password. Without a name either, nobody knows what it is.
    if (!scene.windows && !el.box && kindOf(el) === "field" && !elementNames(el).length) return ask("unknown-focus", describeElement(el));
    const power = elementPower(el, scene.screen, scene.app, scene.windows);
    if (power) return this.power(power, el, scene);
    if (kindOf(el) === "press" && /\s/.test(text)) return ask("unknown-focus", describeElement(el));
    const asked = alwaysAsks(el, scene.screen, scene.request);
    if (asked) return ask(asked.category, asked.what);
    const breaks = hasLineBreak(text), other = CONTROL.test(text.replace(/[\n\r\t\x03\x0b\x0c\x1c-\x1e\x85]/g, ""));
    if (other || /\t[\s\S]/.test(text) && !writes(el, scene.app)) return ask("leaves-field", describeElement(el));
    if (breaks && !writes(el, scene.app) && !(oneLine(text) && searches(el))) return ask("line-breaks", describeElement(el));
    return ALLOW;
  }

  private keys(keys: Set<string>, scene: Scene, onlyModifier: boolean): Verdict {
    const side = scene.windows ? "windows" : "mac", combo = [...keys].sort().join("+"), power = chordPower(keys, scene.windows);
    if (power) return asksFor(scene.request, power) ? { action: "ask", why: "power", what: combo, power } : { action: "refuse", why: "power-unasked", what: combo, power };
    if (onlyModifier && [...keys].every((key) => MODIFIERS.has(key))) return ALLOW;
    if (DELETES[side].some((c) => has(keys, c))) return ask("deletes", combo);
    if (CLOSES[side].some((c) => has(keys, c))) return this.closesTab(keys, scene) ? ALLOW : ask("closes", combo);
    if (SENDS[side].some((c) => has(keys, c))) return ask("sends", combo);
    if (scene.windows && has(keys, ["cmd", "r"])) return ask("run-box", combo);
    const focus = scene.blind ? null : scene.focus;
    if (keys.has("delete") || keys.has("forwarddelete")) return focus && isTextInput(focus) ? ALLOW : ask("deletes", focus ? describeElement(focus) : combo);
    if (returns(keys)) {
      const whole = this.line ? this.text(this.line, scene.windows) : null;
      if (whole) return whole;
      if (this.over) return ask("long-line");
    }
    if (returns(keys) || keys.has("space")) return this.onFocus(keys, focus, scene);
    const plain = [...keys].filter((key) => !MODIFIERS.has(key));
    if (plain.every((key) => MOVES.has(key)) || EASY.some((key) => keys.size === 2 && keys.has(key) && (keys.has("control") || keys.has("cmd")))) return ALLOW;
    if (focus && wantsSecret(focus) && plain.some((key) => key.length === 1) && !keys.has("control") && !keys.has("cmd")) return refuse("password", describeElement(focus));
    // A menu's letter, a shortcut of the app: nothing says what it does, so the request decides.
    return CHORDS.some((key) => keys.has(key)) && risky(scene.request) ? ask("unknown-target", combo) : ALLOW;
  }

  /** Return and Space press whatever has the keyboard. */
  private onFocus(keys: Set<string>, focus: Element | null, scene: Scene): Verdict {
    if (!focus) return ask("unknown-focus");
    if (!returns(keys) && isTextInput(focus)) return ALLOW;
    if (!isTextInput(focus) || isPassword(focus)) return isPassword(focus) ? ask("credentials", describeElement(focus)) : this.lands([focus], scene, false);
    if (TERMINAL.test(elementRole(focus)) || elementNames(focus).some((name) => TERMINAL.test(name))) return ask("return-runs", describeElement(focus));
    const asked = alwaysAsks(focus, scene.screen, scene.request);
    if (asked) return ask(asked.category, asked.what);
    return searches(focus) || writes(focus, scene.app) && !CHORDS.some((key) => keys.has(key)) || !CHORDS.some((key) => keys.has(key)) && this.looksFor(focus, scene) ? ALLOW : ask("return-sends", describeElement(focus));
  }
  /**
   * Many search fields have no name at all. The person said to search, and for exactly these words; the field is one line of a
   * page, and nothing on that page sends words to somebody: then Return searches.
   */
  private looksFor(el: Element, scene: Scene): boolean {
    const line = this.line.trim().toLowerCase();
    return !!line && !this.over && LOOK_FOR.test(scene.request) && scene.request.toLowerCase().includes(line) && el.page === true && ["edit", "combobox", "textfield"].includes(elementRole(el))
      && ![...elementNames(el), el.ancestor, el.dialog].some((text) => typeof text === "string" && CHATTY.test(text)) && !sendsWords(scene.screen);
  }

  private closesTab(keys: Set<string>, scene: Scene): boolean {
    return keys.size === 2 && keys.has("w") && !this.mouse && !this.typed && isBrowserApp(scene.app) && CLOSE_TASK.test(scene.request);
  }

  private power(power: Power, el: Element, scene: Scene): Verdict {
    return asksFor(scene.request, power) ? { action: "ask", why: "power", what: describeElement(el), power } : { action: "refuse", why: "power-unasked", what: describeElement(el), power };
  }

  private press(verb: string, scene: Scene): Verdict {
    const draws = verb === "drag" || verb === "hold" || verb === "release";
    if (draws && aboutSigning(scene.request)) return ask("signature");
    if (!scene.targets.length || scene.blind) return scene.blind || scene.unseen || risky(scene.request) ? ask("unknown-target") : ALLOW;
    if (draws && scene.targets.some((el) => elementNames(el).some((name) => namesBin(name, true)))) return ask("deletes", describeElement(scene.targets.at(-1)!));
    return this.lands(scene.targets, scene, ["click", "double", "el_press"].includes(verb));
  }

  /** Something is pressed. `focusing`: a press on a text field only puts the caret there. */
  private lands(targets: readonly Element[], scene: Scene, focusing: boolean): Verdict {
    for (const el of targets) { const power = elementPower(el, scene.screen, scene.app, scene.windows); if (power) return this.power(power, el, scene); }
    if (focusing && targets.every(isTextInput)) return ALLOW;
    for (const el of targets) { const asked = alwaysAsks(el, scene.screen, scene.request); if (asked) return ask(asked.category, asked.what); }
    for (const el of targets) {
      if (emptiesBinAt(el, scene.screen, scene.app, scene.request)) return ask("deletes", describeElement(el));
      const what = riskyTarget(el, scene.screen);
      if (what) return ask("risky", what);
      if (!elementNames(el).length && (risky(scene.request) || scene.unseen)) return ask("unknown-target", describeElement(el));
    }
    return ALLOW;
  }
}

const returns = (keys: ReadonlySet<string>): boolean => keys.has("return") || RETURNS.some((combo) => has(keys, combo));

/**
 * The patterns are compiled when they are first used, a quarter of a second in all on a slow computer. Done one at a time in
 * between other work, before the first request, nobody waits for it.
 */
export function warmGate(): void {
  const el = { role: "Button", title: "warm up" }, steps = [() => unixDenies("warm up"), () => windowsDenies("warm up"), () => windowsAsks("warm up"), () => alwaysAsks(el), () => riskyTarget(el), () => elementPower({ ...el, dialog: "warm up" }, [], "", true), () => emptiesBinAt(el, [], "", "")];
  // Twice: the second time the compiler makes the fast form.
  const queue = [...steps, ...steps], next = (): void => { const step = queue.shift(); if (!step) return; step(); setImmediate(next); };
  setImmediate(next);
}

const ASKS: Record<Why, string> = {
  credentials: "it enters or submits credentials", signature: "it signs", payment: "it can cost money", sends: "it sends", deletes: "it can delete", risky: "it may not be undoable",
  power: "it ends the session or an app", closes: "it closes something that may not be saved", "run-box": "it opens Run", "return-sends": "Return may send what was typed", "return-runs": "Return runs the line",
  "unknown-focus": "it is not known what has the keyboard", "unknown-target": "it is not known what lies there", "line-breaks": "the text presses Return", "leaves-field": "the text leaves the field",
  defender: "it changes Microsoft Defender", codes: "the text spells a command in codes", "long-line": "the line is too long to check",
  shell: "dangerous command text is never typed", password: "passwords are typed by the person", "power-unasked": "the request does not ask to lock, sign out, restart, shut down or force quit",
};
/** For the model: why a line did not run, or why the person was asked. */
export const explain = (verdict: Verdict): string => (verdict.why ? ASKS[verdict.why] : "") + (verdict.what ? ` (${verdict.what})` : "");
