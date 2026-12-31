/**
 * What is different on the screen after the lines of a turn: what is new, what is gone, what changed its state. The model is
 * told, because it does not remember the last screen; without that it presses a button again that has long done its work.
 */
import { kindOf } from "./asks.ts";
import { type Element, elementName, elementRole, quote } from "./lines.ts";
import { head } from "./pytext.ts";
import type { Screen } from "./types.ts";

export interface Changes {
  added: readonly Element[];
  gone: readonly Element[];
  /** The same element with another value or state: how it was, and how it is. */
  changed: readonly { from: Element; to: Element }[];
  /** Another window is in front, or this one shows another page. */
  elsewhere: boolean;
}
const STATES = ["value", "toggle", "selected", "enabled", "expanded"] as const;
const seen = (screen: Screen): Element[] => screen.elements.filter((el) => el.point && !["window", "pane"].includes(elementRole(el)));
/** Of a browser only what the page shows: its tabs and buttons change by themselves. */
const both = (before: Screen, after: Screen): [Element[], Element[]] => { const old = seen(before), now = seen(after), page = (els: Element[]): Element[] => els.filter((el) => el.page || el.dialog); return page(old).length && page(now).length ? [page(old), page(now)] : [old, now]; };
const nameKey = (el: Element): string => `${elementRole(el)}\n${elementName(el)}`;

export function changesOf(before: Screen, after: Screen): Changes {
  const elsewhere = before.window.id !== after.window.id || before.window.title !== after.window.title;
  if (before.window.id !== after.window.id) return { added: seen(after), gone: [], changed: [], elsewhere };
  const [old, now] = both(before, after), byId = new Map(old.filter((el) => el.rid).map((el) => [el.rid as string, el])), left = new Set(old), pairs: [Element, Element][] = [], added: Element[] = [];
  const pair = (from: Element, to: Element): void => { left.delete(from); pairs.push([from, to]); };
  const rest = now.filter((el) => { const from = el.rid ? byId.get(el.rid) : undefined; if (!from || nameKey(from) !== nameKey(el)) return true; pair(from, el); return false; });
  // A page that draws itself anew gives everything another id: what has the same name is the same thing.
  const byName = new Map<string, Element[]>();
  for (const el of left) { const key = nameKey(el), list = byName.get(key); if (list) list.push(el); else byName.set(key, [el]); }
  for (const el of rest) { const from = byName.get(nameKey(el))?.shift(); if (from) pair(from, el); else added.push(el); }
  return { added, gone: [...left], changed: pairs.filter(([from, to]) => STATES.some((key) => (from[key] ?? null) !== (to[key] ?? null))).map(([from, to]) => ({ from, to })), elsewhere };
}
export const unchanged = ({ added, gone, changed, elsewhere }: Changes): boolean => !elsewhere && !added.length && !gone.length && !changed.length;

const MOST = 8, NAME = 60;
const called = (el: Element): string => `${elementRole(el)} ${quote(head(elementName(el), NAME))}`;
const stateOf = (el: Element): string => [el.toggle ? String(el.toggle).toLowerCase() : "", el.selected === true ? "selected" : el.selected === false ? "not selected" : "", el.expanded === true ? "expanded" : el.expanded === false ? "collapsed" : "", el.enabled === false ? "disabled" : "", typeof el.value === "string" && el.value.trim() && !el.password ? `= ${quote(head(el.value, NAME))}` : ""].filter(Boolean).join(", ") || (kindOf(el) === "field" ? "empty" : "plain");
/** For the model, in one line. Names are words of the app. */
export function describeChanges(changes: Changes): string {
  if (unchanged(changes)) return "Nothing on the screen changed since your last lines (only the keyboard focus may have moved).";
  const list = (word: string, els: readonly string[]): string => els.length ? `${word}: ${els.slice(0, MOST).join(", ")}${els.length > MOST ? ` and ${els.length - MOST} more` : ""}` : "";
  // Another page: what is on it stands in the list below anyway.
  const { added, gone, changed, elsewhere } = changes, named = (els: readonly Element[]): string[] => [...new Set(els.filter((el) => elementName(el)).map(called))], many = elsewhere || added.length > 25 && gone.length > 10;
  const parts = many ? ["another page or window is shown now"] : [list("new", named(added)), list("changed", changed.map(({ to }) => `${called(to)} is ${stateOf(to)}`)), list("gone", named(gone))].filter(Boolean);
  return `Your last lines took effect; since then: ${parts.join("; ") || "small changes"}`;
}

/** A program that says it is not ready yet. "Load more" is a button, no sign of that. */
const LOADING = /^(?:(?:正在|努力)[\s\S]{0,8}(?:加载|载入|搜索|查找|查询|处理|生成|提交|连接|刷新|打开|登录|保存|上传|下载)|(?:加载|载入|搜索|查询|处理|生成|提交|连接|刷新)中|(?:数据|页面|内容)?(?:加载|载入)(?:中|\.{2,}|…)|请稍[候等后]|(?:now )?loading(?!\s+more)|please wait|searching|processing|fetching|one moment|just a moment)/iu;
const waits = (el: Element): boolean => { const name = elementName(el); return elementRole(el) === "progressbar" && !el.value || name.length <= 40 && LOADING.test(name.trim()); };
/** Something appeared that says "loading": the next look can wait for what comes after it. */
export const loading = (after: Screen, before: Screen | null): boolean => {
  const found = seen(after).filter(waits);
  if (!found.length || !before || before.window.id !== after.window.id) return found.length > 0;
  const was = new Set(seen(before).filter(waits).map((el) => el.rid ?? nameKey(el)));
  return found.some((el) => !was.has(el.rid ?? nameKey(el)));
};
/** A dialog that was not there before wants something from somebody. */
export const newDialog = (after: Screen, before: Screen): boolean => {
  if (after.dialogOf !== null && after.window.id !== before.window.id) return true;
  const was = new Set(before.elements.map((el) => el.dialog).filter(Boolean));
  return after.elements.some((el) => el.dialog && !was.has(el.dialog) && kindOf(el) !== "text");
};
