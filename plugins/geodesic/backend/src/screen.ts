/** Reads the window in front: its picture, its controls with numbers, and which of them lies at a point. */
import { inBox, isPassword, kindOf } from "./asks.ts";
import { type Element, type Elements, elementName, elementRole, quote } from "./lines.ts";
import { head } from "./pytext.ts";
import { type Desktop, GeodesicError, type Look, type Node, type Picture, type Screen, type Win } from "./types.ts";

const DIALOG_ROLES = new Set(["window", "dialog", "sheet", "alert", "popover"]);
const DIALOG_CHARS = 300;

/** The tree as a flat list, each with what it stands in. `dialog`: the words of the dialog all of it belongs to. */
export function elementsOf(look: Pick<Look, "nodes">, dialog = ""): Element[] {
  const above: { depth: number; label: string; dialog: string }[] = [], out: Element[] = [], said = new Map<string, string[]>();
  for (const node of look.nodes) {
    while (above.length && above.at(-1)!.depth >= node.depth) above.pop();
    const label = node.label?.trim() ?? "", parent = [...above].reverse().find((row) => row.label), inside = [...above].reverse().find((row) => row.dialog)?.dialog ?? dialog;
    const el: Element = {
      role: node.role, ...(label ? { title: label } : {}), ...(node.value && !node.password ? { value: node.value } : {}), ...(node.password ? { password: true } : {}),
      ...(node.enabled === false ? { enabled: false } : {}), ...(node.focused ? { focused: true } : {}), ...(node.selected ? { selected: true } : {}), ...(node.toggle ? { toggle: node.toggle } : {}),
      ...(node.expanded !== undefined ? { expanded: node.expanded } : {}), ...(node.rid ? { rid: node.rid } : {}), ...(node.point ? { point: node.point } : { offscreen: true }), ...(node.box ? { box: node.box } : {}),
      ...(parent ? { ancestor: parent.label } : {}), ...(inside ? { dialog: inside } : {}),
    };
    out.push(el);
    // A window inside the window is a dialog of the page or the app. What it says is its title and its first lines.
    const own = node.depth > 0 && DIALOG_ROLES.has(node.role.toLowerCase()) ? label || "dialog" : "";
    if (inside && kindOf(el) === "text" && label) { const lines = said.get(inside) ?? []; lines.push(label); said.set(inside, lines); }
    above.push({ depth: node.depth, label, dialog: own });
  }
  for (const el of out) if (el.dialog) el.dialog = head([el.dialog, ...(said.get(el.dialog) ?? []).filter((line) => line !== el.dialog)].join(" · "), DIALOG_CHARS);
  out.forEach((el, i) => { el.n = i + 1; });
  return out;
}

/** A window whose picture says nothing (minimised, protected, drawn by the graphics card) is still read. */
const useful = (picture: Picture | null): Picture | null => picture && !picture.blankFrame && picture.width > 0 && picture.height > 0 ? picture : null;

/** A message box: a small window with a few words and its buttons. What it says decides what its buttons mean. */
const isBox = ({ window, nodes }: Look): boolean => nodes.length <= 40 && window.bounds.w * window.bounds.h <= 720 * 560 && nodes.some((node) => node.role.toLowerCase().includes("button"));

export function screenOf(look: Look, picture: Picture | null, windows: readonly Win[], owner: Win | null = null): Screen {
  const { window } = look;
  return withPicture({
    window, dialogOf: owner?.id ?? null, elements: elementsOf(look, owner || isBox(look) ? window.title.trim() || "dialog" : ""), truncated: look.truncated, width: 1, height: 1, scaleX: 1, scaleY: 1,
    picture: null, others: windows.filter((win) => win.id !== window.id && !win.minimized), at: Date.now(),
  }, picture);
}

/** The window to work in: the asked one while it is there, the one in front, or the first there is. */
export function chooseWindow(windows: readonly Win[], wanted: string | null): Win | null {
  const open = windows.filter((win) => !win.minimized);
  return open.find((win) => win.id === wanted) ?? open.find((win) => win.focused) ?? open[0] ?? null;
}

/** The same screen with its picture; the model points in the picture's pixels. */
export function withPicture(screen: Screen, picture: Picture | null): Screen {
  const seen = useful(picture), { bounds } = screen.window, width = seen?.width ?? Math.max(1, bounds.w), height = seen?.height ?? Math.max(1, bounds.h);
  return { ...screen, width, height, scaleX: (seen?.bounds?.w ?? bounds.w) / width, scaleY: (seen?.bounds?.h ?? bounds.h) / height, picture: seen };
}

export interface ReadOptions { wanted?: string | null; /** Whatever came to the front is where things go on: a link's new window, the dialog of another program. */ follow?: boolean; signal?: AbortSignal }
export async function readScreen(desktop: Desktop, { wanted = null, follow = false, signal }: ReadOptions): Promise<Screen> {
  const windows = await desktop.windows(signal), front = windows.find((win) => win.focused && !win.minimized)?.id ?? null;
  const window = chooseWindow(windows, follow ? front ?? wanted : wanted ?? front);
  if (!window) throw new GeodesicError(409, "no_window", "没有打开的窗口可以操作", "There is no open window to work in");
  let look = await desktop.look(window.id, signal), owner: Win | null = null;
  if (look.dialog && look.dialog.id !== window.id) { owner = look.window; look = await desktop.look(look.dialog.id, signal); }
  return screenOf(look, null, windows, owner);
}

/** Elements the model may name by number: what is on the screen and is not only words. */
const listed = (el: Element): boolean => !!el.point && (kindOf(el) !== "text" || !!el.title);
export const tableOf = (screen: Screen): Elements => ({ table: screen, get: (n) => { const el = screen.elements[n - 1]; return el && listed(el) ? el : undefined; } });

const LINES = 140, NAME = 80, VALUE = 60;
/** The list for the model. `place`: a point of the window as the model writes it. */
export function describeElements(screen: Screen, place: (x: number, y: number) => string): { lines: string[]; more: boolean } {
  const lines: string[] = [];
  let more = screen.truncated;
  for (const el of screen.elements) {
    if (!listed(el)) continue;
    if (lines.length >= LINES) { more = true; break; }
    const name = elementName(el), notes = [
      isPassword(el) ? "password, the user types it" : "", el.enabled === false ? "disabled" : "", el.focused ? "has keyboard focus" : "", el.selected ? "selected" : "", el.toggle ? String(el.toggle).toLowerCase() : "",
      el.expanded === true ? "expanded" : el.expanded === false ? "collapsed" : "",
    ].filter(Boolean);
    lines.push(`#${el.n} ${elementRole(el)}${name ? ` ${quote(head(name, NAME))}` : ""}${el.value ? ` = ${quote(head(String(el.value), VALUE))}` : ""}${notes.length ? ` (${notes.join(", ")})` : ""} @ ${place(el.point.x, el.point.y)}`);
  }
  return { lines, more };
}

/** What lies at a point of the window: the smallest element around it, and what one would press through it. */
export function elementsAt(screen: Screen, x: number, y: number): Element[] {
  const around = screen.elements.filter((el) => el.box && inBox(el.box, x, y)).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
  if (around.length) {
    const first = around.find((el) => !["window", "pane", "group", "document"].includes(elementRole(el)) || kindOf(el) === "field" && elementRole(el) !== "document") ?? around[0]!;
    return [first];
  }
  // Without boxes only a point right at the middle of something is known to be on it.
  const near = screen.elements.filter((el) => el.point && Math.abs(el.point.x - x) <= 6 && Math.abs(el.point.y - y) <= 6);
  return near.length === 1 ? near : [];
}
export const focusOf = (screen: Screen): Element | null => {
  const all = screen.elements.filter((el) => el.focused), inner = all.filter((el) => !["window", "pane", "group"].includes(elementRole(el)));
  return inner.at(-1) ?? null;
};
/** Did anything change between two looks? Words, states and places, not the picture. */
export const fingerprint = (screen: Pick<Screen, "window" | "elements">): string => JSON.stringify([screen.window.id, screen.window.title, screen.elements.map((el) => [el.role, el.title, el.value, el.enabled, el.focused, el.selected, el.toggle, el.point])]);
export type { Node };
