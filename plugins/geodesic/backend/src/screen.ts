/** Reads the window in front: its picture, its controls with numbers, and which of them lies at a point. */
import { inBox, isPassword, kindOf } from "./asks.ts";
import { isBrowserApp } from "./gate.ts";
import { type Element, type Elements, elementName, elementRole, quote } from "./lines.ts";
import { head } from "./pytext.ts";
import { type Desktop, type Display, GeodesicError, type Look, type Node, type Picture, type Screen, type Win } from "./types.ts";

const DIALOG_ROLES = new Set(["window", "dialog", "sheet", "alert", "popover"]);
const DIALOG_CHARS = 300;
/** What a browser shows, as against the browser's own bars. */
const PAGE_ROLES = new Set(["document", "axwebarea", "webarea"]);

const holds = (outer: Node["box"], inner: Node["box"]): boolean => !!outer && !!inner && inner.x >= outer.x - 2 && inner.y >= outer.y - 2 && inner.x + inner.w <= outer.x + outer.w + 2 && inner.y + inner.h <= outer.y + outer.h + 2;
const area = (node: Node): number => node.box ? node.box.w * node.box.h : 0;
/** Words and single controls hold nothing worth naming as a place. */
const HOLDS_NOTHING = new Set(["text", "statictext", "axstatictext", "edit", "image", "axtextfield", "separator"]);
/**
 * What each element stands in, by its place in the list. Some readers give the tree with its depth; the Windows one gives a
 * flat list without any. There the smallest frame around an element is what it stands in, so that a "Yes" is known to belong
 * to its dialog and a page can be told from the browser around it.
 */
function parentsOf(nodes: readonly Node[]): { parents: (number | null)[]; flat: boolean } {
  const flat = nodes.length > 1 && nodes.every((node) => node.depth === nodes[0]!.depth);
  if (flat) return { flat, parents: nodes.map((node, at) => {
    let best: number | null = null;
    for (let i = 0; i < nodes.length; i += 1) {
      const other = nodes[i]!;
      if (i === at || HOLDS_NOTHING.has(other.role.toLowerCase()) || !holds(other.box, node.box)) continue;
      // Of two equal frames the one that is listed first is outside.
      if (area(other) < area(node) || area(other) === area(node) && i > at) continue;
      if (best === null || area(other) < area(nodes[best]!) || area(other) === area(nodes[best]!) && i > best) best = i;
    }
    return best;
  }) };
  const above: number[] = [];
  return { flat, parents: nodes.map((node, at) => { while (above.length && nodes[above.at(-1)!]!.depth >= node.depth) above.pop(); const parent = above.at(-1) ?? null; above.push(at); return parent; }) };
}

/** The controls as a list, each with what it stands in. `dialog`: the words of the dialog all of it belongs to. */
export function elementsOf(look: Pick<Look, "nodes">, dialog = ""): Element[] {
  const { nodes } = look, { parents, flat } = parentsOf(nodes), said = new Map<string, string[]>();
  const up = (at: number): Node[] => { const out: Node[] = [], met = new Set<number>(); for (let i = parents[at]; i !== null && i !== undefined && !met.has(i); i = parents[i]) { met.add(i); out.push(nodes[i]!); } return out; };
  /** A window inside the window is a dialog of the page or the app. What it says is its title and its first lines. */
  const own = (node: Node): string => parents[nodes.indexOf(node)] !== null && DIALOG_ROLES.has(node.role.toLowerCase()) ? node.label?.trim() || "dialog" : "";
  const list = nodes.map((node, at): Element => {
    const label = node.label?.trim() ?? "", above = up(at), parent = above.find((row) => row.label?.trim()), inside = above.map(own).find(Boolean) ?? dialog;
    return {
      role: node.role, ...(label ? { title: label } : {}), ...(node.value && !node.password ? { value: node.value } : {}), ...(node.password ? { password: true } : {}),
      ...(node.enabled === false ? { enabled: false } : {}), ...(node.focused ? { focused: true } : {}), ...(node.selected ? { selected: true } : {}), ...(node.toggle ? { toggle: node.toggle } : {}),
      ...(node.expanded !== undefined ? { expanded: node.expanded } : {}), ...(node.rid ? { rid: node.rid } : {}), ...(node.point ? { point: node.point } : { offscreen: true }), ...(node.box ? { box: node.box } : {}),
      ...(parent ? { ancestor: parent.label!.trim() } : {}), ...(inside ? { dialog: inside } : {}), ...(above.some((row) => PAGE_ROLES.has(row.role.toLowerCase())) ? { page: true } : {}),
    };
  });
  const out = flat ? inReadingOrder(list) : list;
  for (const el of out) if (el.dialog && kindOf(el) === "text" && el.title) { const lines = said.get(el.dialog) ?? []; lines.push(el.title); said.set(el.dialog, lines); }
  for (const el of out) if (el.dialog) el.dialog = head([el.dialog, ...(said.get(el.dialog) ?? []).filter((line) => line !== el.dialog)].join(" · "), DIALOG_CHARS);
  out.forEach((el, i) => { el.n = i + 1; });
  return out;
}
/** From top to bottom and left to right; what has no place on the screen comes last. */
function inReadingOrder(list: readonly Element[]): Element[] {
  const row = (el: Element): number => el.point ? Math.round(el.point.y / 14) : Infinity;
  return list.map((el, at) => ({ el, at })).sort((a, b) => row(a.el) - row(b.el) || (a.el.point?.x ?? 0) - (b.el.point?.x ?? 0) || a.at - b.at).map(({ el }) => el);
}

/** A window whose picture says nothing (minimised, protected, drawn by the graphics card) is still read. */
const useful = (picture: Picture | null): Picture | null => picture && !picture.blankFrame && picture.width > 0 && picture.height > 0 ? picture : null;

/** A message box: a small window with a few words and its buttons. What it says decides what its buttons mean. */
const isBox = ({ window, nodes }: Look): boolean => nodes.length <= 40 && window.bounds.w * window.bounds.h <= 720 * 560 && nodes.some((node) => node.role.toLowerCase().includes("button"));

export function screenOf(look: Look, picture: Picture | null, windows: readonly Win[], owner: Win | null = null): Screen {
  const { window } = look;
  return withPicture({
    window, dialogOf: owner?.id ?? null, elements: elementsOf(look, owner || isBox(look) ? window.title.trim() || "dialog" : ""), truncated: look.truncated, width: 1, height: 1, scaleX: 1, scaleY: 1, originX: 0, originY: 0, display: null,
    picture: null, others: windows.filter((win) => win.id !== window.id && !win.minimized), at: Date.now(),
  }, picture);
}

/** The window to work in: the asked one while it is there, the one in front, or the first there is. */
export function chooseWindow(windows: readonly Win[], wanted: string | null): Win | null {
  const open = windows.filter((win) => !win.minimized);
  return open.find((win) => win.id === wanted) ?? open.find((win) => win.focused) ?? open[0] ?? null;
}

/** Windows of the system that nobody sees: the input method of Windows lies over the whole screen, in front of everything. */
const UNSEEN = new Set(["textinputhost", "windowsinputexperience"]);
export const seenWindows = (windows: readonly Win[]): Win[] => windows.filter((win) => !UNSEEN.has((win.exe || win.app).replace(/\.exe$/i, "").replace(/\s+/g, "").toLowerCase()));
/** The window at a point of the screen; the list goes from the front to the back. */
export const windowAt = (windows: readonly Win[], x: number, y: number): Win | null => windows.find(({ minimized, bounds: b }) => !minimized && x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h) ?? null;
/** The screen that shows most of the window. */
export function displayOf(displays: readonly Display[], window: Win | null): Display | null {
  const share = ({ bounds: d }: Display): number => { if (!window) return 0; const b = window.bounds; return Math.max(0, Math.min(b.x + b.w, d.x + d.w) - Math.max(b.x, d.x)) * Math.max(0, Math.min(b.y + b.h, d.y + d.h) - Math.max(b.y, d.y)); };
  const best = [...displays].sort((a, b) => share(b) - share(a))[0];
  return best && share(best) > 0 ? best : displays.find((one) => one.primary) ?? displays[0] ?? null;
}
/** A place in the picture, in points of the window, and back. */
export const toWindow = (screen: Screen, x: number, y: number): { x: number; y: number } => ({ x: x * screen.scaleX + screen.originX, y: y * screen.scaleY + screen.originY });
export const toPicture = (screen: Screen, x: number, y: number): { x: number; y: number } => ({ x: (x - screen.originX) / screen.scaleX, y: (y - screen.originY) / screen.scaleY });

/** The same screen with its picture; the model points in the picture's pixels. `display`: the picture shows all of that screen. */
export function withPicture(screen: Screen, picture: Picture | null, display: Display | null = null): Screen {
  const seen = useful(picture), { bounds } = screen.window;
  if (seen && display) {
    const shown = seen.bounds ?? display.bounds;
    return { ...screen, width: seen.width, height: seen.height, scaleX: shown.w / seen.width, scaleY: shown.h / seen.height, originX: shown.x - bounds.x, originY: shown.y - bounds.y, display, picture: seen };
  }
  const width = seen?.width ?? Math.max(1, bounds.w), height = seen?.height ?? Math.max(1, bounds.h);
  return { ...screen, width, height, scaleX: (seen?.bounds?.w ?? bounds.w) / width, scaleY: (seen?.bounds?.h ?? bounds.h) / height, originX: 0, originY: 0, display: null, picture: seen };
}

export interface ReadOptions { wanted?: string | null; /** Whatever came to the front is where things go on: a link's new window, the dialog of another program. */ follow?: boolean; /** Nothing is open: this screen is looked at all the same. */ empty?: () => Promise<Display | null>; signal?: AbortSignal }
export async function readScreen(desktop: Desktop, { wanted = null, follow = false, empty, signal }: ReadOptions): Promise<Screen> {
  const windows = seenWindows(await desktop.windows(signal)), front = windows.find((win) => win.focused && !win.minimized)?.id ?? null;
  const window = chooseWindow(windows, follow ? front ?? wanted : wanted ?? front);
  const bare = window ? null : await empty?.();
  if (bare) return screenOf({ window: { id: "", title: "", app: "the desktop", bounds: bare.bounds, focused: false }, nodes: [], truncated: false }, null, windows);
  if (!window) throw new GeodesicError(409, "no_window", "没有打开的窗口可以操作", "There is no open window to work in");
  let look = await desktop.look(window.id, signal), owner: Win | null = null;
  if (look.dialog && look.dialog.id !== window.id) { owner = look.window; look = await desktop.look(look.dialog.id, signal); }
  return screenOf(look, null, windows, owner);
}

/** Elements the model may name by number: what is on the screen and is not only words. */
const listed = (el: Element): boolean => !!el.point && (kindOf(el) !== "text" || !!el.title);
/** Frames without a name, lines between things and the dots of a list tell the model nothing; a word said by what is around it is said once. */
const FRAMES = new Set(["pane", "group", "separator", "toolbar", "titlebar", "window", "document", "list", "tab", "custom", "tree", "table", "statusbar", "thumb", "scrollbar"]);
const telling = (el: Element): boolean => {
  const role = elementRole(el), name = elementName(el);
  if (role === "separator" || role === "pane" && !el.focused) return false;
  if (FRAMES.has(role) && !name) return false;
  return kindOf(el) !== "text" || /[\p{L}\p{N}]/u.test(name) && !String(el.ancestor ?? "").includes(name);
};
export const tableOf = (screen: Screen): Elements => ({ table: screen, get: (n) => { const el = screen.elements[n - 1]; return el && listed(el) ? el : undefined; } });

const LINES = 140, AROUND = 40, NAME = 80, VALUE = 60;
/** The list for the model. `place`: a point of the window as the model writes it. */
export function describeElements(screen: Screen, place: (x: number, y: number) => string): { lines: string[]; more: boolean } {
  const lines: string[] = [];
  let more = screen.truncated;
  // A browser has a hundred buttons of its own; the page comes first and the browser after it, or the page would not fit.
  // The words beside a field are its name already, and typing into them goes nowhere.
  const fields = new Set(screen.elements.filter((el) => listed(el) && kindOf(el) === "field").map(elementName)), all = screen.elements.filter((el) => listed(el) && telling(el) && !(kindOf(el) === "text" && fields.has(elementName(el)))), page = all.filter((el) => el.page), around = page.length ? all.filter((el) => !el.page) : [], shown = page.length ? [...page.slice(0, LINES - Math.min(AROUND, around.length)), ...around] : all;
  if (shown.length < all.length) more = true;
  for (const el of shown) {
    if (lines.length >= LINES) { more = true; break; }
    if (page.length && el === around[0]) lines.push("The window around the page:");
    const name = elementName(el), notes = [
      isPassword(el) ? "password, the user types it" : "", el.enabled === false ? "disabled" : "", el.focused ? "has keyboard focus" : "", el.selected ? "selected" : "", el.toggle ? String(el.toggle).toLowerCase() : "",
      el.expanded === true ? "expanded" : el.expanded === false ? "collapsed" : "",
    ].filter(Boolean);
    lines.push(`#${el.n} ${elementRole(el)}${name ? ` ${quote(head(name, NAME))}` : ""}${el.value && String(el.value).trim() !== name ? ` = ${quote(head(String(el.value), VALUE))}` : ""}${notes.length ? ` (${notes.join(", ")})` : ""} @ ${place(el.point.x, el.point.y)}`);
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
  if (near.length === 1) return near;
  // A reader that gives nothing but middles (macOS before Xueness 0.2.15): whatever the point may be on counts, so that a
  // press a little off the middle of "Pay" is still a press on "Pay".
  return screen.elements.some((el) => el.box) ? [] : screen.elements.filter((el) => el.point && kindOf(el) !== "text" && Math.abs(el.point.x - x) <= REACH_X && Math.abs(el.point.y - y) <= REACH_Y);
}
/** Half of a wide button, and of a tall one. */
const REACH_X = 120, REACH_Y = 24;
/** A browser whose page nobody could read, only its own bars: nothing is known of what a point in it is on. */
export const unseenPage = (screen: Pick<Screen, "window" | "elements">, platform: string): boolean => platform === "darwin" && isBrowserApp(screen.window.exe || screen.window.app) && !screen.elements.some((el) => el.page);
export const focusOf = (screen: Screen): Element | null => {
  const all = screen.elements.filter((el) => el.focused), inner = all.filter((el) => !["window", "pane", "group"].includes(elementRole(el)));
  return inner.at(-1) ?? null;
};
/** Did anything change between two looks? Words, states and places, not the picture. */
export const fingerprint = (screen: Pick<Screen, "window" | "elements">): string => JSON.stringify([screen.window.id, screen.window.title, screen.elements.map((el) => [el.role, el.title, el.value, el.enabled, el.focused, el.selected, el.toggle, el.point])]);
/** The same without where the keyboard is and how far it is scrolled: what one would call the same place. */
export const whereabouts = (screen: Pick<Screen, "window" | "elements">): string => JSON.stringify([screen.window.id, screen.window.title, screen.elements.filter((el) => el.point).map((el) => [el.role, el.title, el.value, el.enabled, el.selected, el.toggle]).sort((a, c) => String(a) < String(c) ? -1 : 1)]);
export type { Node };
