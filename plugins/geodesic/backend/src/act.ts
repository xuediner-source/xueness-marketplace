/** Carries out one line that has passed the gate, through the computer-use plugin. */
import { elementName, describeElement, type Command, type Element } from "./lines.ts";
import { plannerLink } from "./links.ts";
import type { Gate } from "./gate.ts";
import { toWindow } from "./screen.ts";
import { type Desktop, type Dict, GeodesicError, type Screen } from "./types.ts";

const KEY: Readonly<Record<string, string>> = { return: "enter", delete: "backspace", forwarddelete: "delete", escape: "escape", capslock: "" };
const MODIFIER: Readonly<Record<string, string>> = { control: "ctrl", rightcontrol: "ctrl", option: "alt", rightoption: "alt", shift: "shift", rightshift: "shift", cmd: "cmd", rightcmd: "cmd" };
const fail = (code: string, zh: string, en: string): never => { throw new GeodesicError(409, code, zh, en); };

/** Keys pressed together, as the computer-use plugin takes them: one key and its modifiers. */
export function chord(keys: Iterable<string>): { key: string; modifiers: string[] } | null {
  const modifiers = new Set<string>(), plain: string[] = [];
  for (const key of keys) { const held = MODIFIER[key]; if (held) modifiers.add(held); else plain.push(KEY[key] ?? key); }
  return plain.length === 1 && plain[0] ? { key: plain[0], modifiers: [...modifiers] } : null;
}
const modifiersOf = (gate: Gate): { modifiers?: string[] } => { const list = [...new Set([...gate.held].map((key) => MODIFIER[key]).filter(Boolean))] as string[]; return list.length ? { modifiers: list } : {}; };

/** Text goes in as text; its line breaks and tabs go in as the keys they are. */
export function pieces(text: string): ({ text: string } | { key: string })[] {
  return text.split(/(\r\n|[\n\r\t])/).filter(Boolean).map((part) => part === "\t" ? { key: "tab" } : /^[\r\n]+$/.test(part) ? { key: "enter" } : { text: part });
}

/** Folders `open` knows by name; the rest are apps. */
const FOLDERS = new Set(["downloads", "documents", "desktop", "pictures", "music", "videos", "home", "下载", "文档", "桌面", "图片", "音乐", "视频", "下載", "文件", "圖片", "音樂", "影片"]);
export const isFolder = (name: string): boolean => FOLDERS.has(name.trim().toLowerCase()) || /^~[\\/]?/.test(name.trim()) || /^[a-z]:[\\/]/i.test(name.trim());

export interface Done { /** The next look goes to this window. */ window?: string; /** The screen is likely to change a lot. */ big?: boolean }
const words = (outcome: Dict): Dict => (typeof outcome.after === "object" && outcome.after !== null ? outcome.after : {}) as Dict;

export async function perform(desktop: Desktop, command: Command, screen: Screen, gate: Gate, signal: AbortSignal): Promise<Done> {
  const { verb, args } = command, windowId = screen.window.id, at = (x: number, y: number): { x: number; y: number } => { const point = toWindow(screen, x, y); return { x: Math.max(0, Math.round(point.x)), y: Math.max(0, Math.round(point.y)) }; };
  const send = async (action: Dict): Promise<Dict> => {
    if (!windowId) return fail("no_window", "没有打开的窗口", "No window is open here; open an app first");
    await desktop.enter("act");
    try { return await desktop.input({ windowId, ...action }, signal); } finally { desktop.leave("act"); }
  };
  const target = (el: Element): Dict => ({ ...(el.rid ? { rid: el.rid } : {}), ...(el.point ? { x: el.point.x, y: el.point.y } : {}), ...(elementName(el) ? { label: elementName(el) } : {}) });
  /** What an input opened: a dialog takes the next look. */
  const after = (outcome: Dict): Done => { const dialog = words(outcome).dialog as { id?: unknown } | undefined; return typeof dialog?.id === "string" ? { window: dialog.id, big: true } : {}; };
  const typing = async (text: string, el: Element | null): Promise<Done> => {
    let first = true;
    for (const piece of pieces(text)) {
      const where = first && el?.rid ? { rid: el.rid } : {};
      // Without an id the field is clicked first, as a person would.
      if (first && el && !el.rid && el.point) await send({ type: "click", ...target(el) });
      await send("text" in piece ? { type: "text", text: piece.text, ...where } : { type: "key", key: piece.key, ...where });
      first = false;
    }
    return {};
  };
  switch (verb) {
    case "el_press": return after(await send({ type: "click", ...target(args.element), ...modifiersOf(gate) }));
    case "el_focus": {
      const el = args.element as Element;
      return after(await send(el.rid ? { type: "perform_action", rid: el.rid, action: "focus" } : { type: "click", ...target(el) }));
    }
    case "el_type": {
      const el = args.element as Element;
      if (!args.replace || !String(el.value ?? "").trim()) return typing(args.text, el);
      // Everything in the field is marked, and what is typed takes its place.
      if (!el.rid && el.point) await send({ type: "click", ...target(el) });
      await send({ type: "key", key: "a", modifiers: [desktop.platform === "darwin" ? "cmd" : "ctrl"], ...(el.rid ? { rid: el.rid } : {}) });
      return typing(args.text, null);
    }
    case "type": {
      if (!gate.held.size) return typing(args.text, null);
      for (const char of args.text as string) await send({ type: "key", key: char === " " ? "space" : char === "\n" ? "enter" : char === "\t" ? "tab" : char, ...modifiersOf(gate) });
      return {};
    }
    case "click": return after(await send({ type: "click", ...at(args.x, args.y), button: args.button, count: args.count, ...modifiersOf(gate) }));
    case "double": return after(await send({ type: "double_click", ...at(args.x, args.y) }));
    case "move": await send({ type: "mouse_move", ...at(args.x, args.y) }); return {};
    case "drag": { const to = at(args.x2, args.y2); return after(await send({ type: "drag", ...at(args.x1, args.y1), toX: to.x, toY: to.y, ...modifiersOf(gate) })); }
    case "scroll": await send({ type: "scroll", ...at(args.x, args.y), deltaX: Math.round(args.dx * screen.scaleX), deltaY: Math.round(args.dy * screen.scaleY) }); return {};
    case "press": {
      const keys = [...args.keys as string[], ...gate.held], pressed = chord(keys);
      if (!pressed) return fail("key", "这个按键组合按不了", "This key combination cannot be pressed here");
      return after(await send({ type: "key", ...pressed }));
    }
    case "hold": {
      if (args.key === "mouse") await send({ type: "mouse_down", button: args.button });
      else if (!args.modifier) { const pressed = chord([args.key, ...gate.held]); if (!pressed) return fail("key", "这个键按不住", "This key cannot be held"); await send({ type: "key", ...pressed, holdSeconds: 0.5 }); }
      return {};
    }
    case "release": if ((args.key === "mouse" || args.key === "all") && gate.mouse) await send({ type: "mouse_up", button: args.button ?? "left" }); return {};
    case "open": {
      const name = (args.text as string).trim(), link = plannerLink(name, screen.window.exe || screen.window.app) ?? name;
      await desktop.enter("act");
      try {
        if (/^(?:https?|mailto):/i.test(link) || isFolder(link)) {
          if (!await desktop.openLink(link)) return fail("open", `打不开「${name}」`, `"${name}" could not be opened`);
          return { big: true };
        }
        const opened = await desktop.open(name, signal), window = opened.windows.find((win) => win.focused) ?? opened.windows[0];
        return { big: true, ...(window ? { window: window.id } : {}) };
      } finally { desktop.leave("act"); }
    }
    default: return fail("verb", `这里不能做「${verb}」`, `"${verb}" is not available here`);
  }
}

/** After the person said yes: is it still the same thing? */
export function sameElement(before: Element, screen: Screen): Element | null {
  const found = screen.elements.find((el) => before.rid ? el.rid === before.rid : el.point && before.point && el.point.x === before.point.x && el.point.y === before.point.y);
  return found && describeElement(found) === describeElement(before) && found.enabled !== false ? found : null;
}
