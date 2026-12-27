/** Key names as models write them, and the one name each key goes by inside the plugin. */
import { strip } from "./pytext.ts";

const NAMED = ["return", "tab", "space", "delete", "escape", "forwarddelete", "home", "end", "pageup", "pagedown", "left", "right", "down", "up", "help", "capslock",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12", "volumeup", "volumedown", "mute"];
export const MODIFIERS: ReadonlySet<string> = new Set(["shift", "control", "option", "cmd", "fn", "rightshift", "rightcontrol", "rightoption", "rightcmd"]);
const KEYS: ReadonlySet<string> = new Set([..."abcdefghijklmnopqrstuvwxyz0123456789=+-][';\\,/.`", ...NAMED, ...MODIFIERS]);
const ALIASES: Readonly<Record<string, string>> = {
  command: "cmd", meta: "cmd", super: "cmd", win: "cmd", "⌘": "cmd", rightwin: "rightcmd", rightalt: "rightoption", rightctrl: "rightcontrol",
  alt: "option", opt: "option", "⌥": "option", ctrl: "control", ctl: "control", "⌃": "control", "⇧": "shift", enter: "return", ret: "return", "↩": "return",
  esc: "escape", backspace: "delete", bksp: "delete", del: "forwarddelete", pgup: "pageup", pgdn: "pagedown", page_up: "pageup", page_down: "pagedown",
  arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down", spacebar: "space", minus: "-", equal: "=", equals: "=", comma: ",", period: ".",
  slash: "/", backslash: "\\", semicolon: ";", quote: "'", backtick: "`", grave: "`", plus: "+",
};

/** The canonical name, or null. On Windows the key called Delete removes the next character; elsewhere `delete` is Backspace. */
export function normalizeKey(name: string, windows: boolean): string | null {
  const key = strip(name).toLowerCase();
  if (!key) return null;
  if (windows && key === "delete") return "forwarddelete";
  const known = Object.hasOwn(ALIASES, key) ? ALIASES[key]! : key;
  return KEYS.has(known) ? known : null;
}

/** "cmd+shift+t" as its keys; null when one of them is unknown. */
export function parseCombo(combo: string, windows: boolean): string[] | null {
  const text = strip(combo);
  if (text === "+") return null;
  let parts = text.replaceAll(" ", "").split("+");
  // "cmd++" is cmd and the plus key.
  if (parts.at(-1) === "" && text.endsWith("++")) parts = [...parts.slice(0, -2), "+"];
  const keys: string[] = [];
  for (const part of parts) {
    const key = part ? normalizeKey(part, windows) : null;
    if (key === null) return null;
    keys.push(key);
  }
  return keys.length ? keys : null;
}
