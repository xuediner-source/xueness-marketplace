/**
 * Locking, sleeping, signing out, restarting, shutting down and force quitting end what the person is doing and cannot be
 * undone from here. Such a line runs only when the person's own request names the action, and then only after a yes.
 * Titles count in the system's own menus and dialogs; a Restart button in a game is the game's.
 */
import type { Element } from "./lines.ts";
import { elementNames } from "./lines.ts";
import { dialogOf, kindOf } from "./asks.ts";
import { python, type Rule, whole } from "./pyregex.ts";
import { normalize, readings } from "./risk.ts";
import { IDS, PC_TITLES, REQUESTS, SYSTEM_DIALOGS, SYSTEM_UI, TITLES } from "./words-power.ts";

export type Power = "log out" | "lock" | "sleep" | "restart" | "shut down" | "force quit";
const NAMES = Object.keys(TITLES) as Power[];
const each = (lists: Record<string, readonly string[]>, entire: boolean): Map<Power, Rule> =>
  new Map(Object.entries(lists).map(([name, list]) => [name as Power, (entire ? whole : python)(list.map(normalize).join("|"))]));
/** Chinese as Windows and Android write it, next to the lists. */
const MORE: Partial<Record<Power, readonly string[]>> = {
  "log out": ["退出当前账户", "切换用户", "登出(?:.*)?"], lock: ["锁定(?:.*)?", "鎖定(?:.*)?"], restart: ["更新并重启", "重新启动.*"], "shut down": ["更新并关机", "关闭电源", "關閉電源"], "force quit": ["结束任务", "結束工作", "结束进程", "結束處理程序"],
};
const joined = Object.fromEntries(NAMES.map((name) => [name, [...TITLES[name]!, ...(PC_TITLES[name] ?? []), ...(MORE[name] ?? [])]]));
const TITLE = each(joined, true), MAC_TITLE = each(TITLES, true), REQUEST = each(REQUESTS, false);
const ID = new Map(Object.entries(IDS).map(([name, list]) => [name as Power,
  whole(`(?:show |do )?(?:${list})(?: (?:requested|request|panel|computer|now|immediately|application|applications|dialog|menu item|item|button))*`)]));
const DIALOG = python(`${normalize(SYSTEM_DIALOGS)}|关闭 ?windows|關閉 ?windows|您希望计算机做什么|shut down windows|what do you want the computer to do`);

const EDGE = /^[ .…!?:"'“”„«»「」『』‘’]+|[ .…!?:"'“”„«»「」『』‘’]+$/g;
const titles = (text: string): string[] => [...new Set(readings(text).map((read) => read.replaceAll("’", "'").replaceAll("_", " ").replace(/\s+/g, " ").replace(EDGE, "")).filter(Boolean))];

export function titlePower(title: string, windows: boolean): Power | "" {
  if (!title.trim() || title.length > 120) return "";
  const read = titles(title);
  return NAMES.find((name) => read.some((text) => (windows ? TITLE : MAC_TITLE).get(name)!.test(text))) ?? "";
}
export function idPower(id: unknown): Power | "" {
  if (typeof id !== "string" || !id.trim() || id.length > 120) return "";
  const text = id.trim().replace(/(?<=[a-z0-9])(?=[A-Z])/g, " ").replace(/[_\-.:\s]+/g, " ").trim().toLowerCase();
  return NAMES.find((name) => ID.get(name)!.test(text)) ?? "";
}
const CHORDS: Record<"mac" | "windows", readonly (readonly [readonly string[], Power])[]> = {
  mac: [[["cmd", "shift", "q"], "log out"], [["control", "cmd", "q"], "lock"], [["cmd", "option", "escape"], "force quit"]],
  windows: [[["cmd", "l"], "lock"], [["control", "option", "forwarddelete"], "log out"], [["control", "option", "delete"], "log out"]],
};
export const chordPower = (keys: ReadonlySet<string>, windows: boolean): Power | "" => CHORDS[windows ? "windows" : "mac"].find(([combo]) => combo.every((key) => keys.has(key)))?.[1] ?? "";

export const hostName = (app: string): string => app.trim().toLowerCase().replaceAll("\\", "/").split("/").pop()!.replace(/\.exe$/, "");
const systemDialog = (text: unknown): boolean => typeof text === "string" && !!text.trim() && readings(text.slice(0, 600)).some((read) => DIALOG.test(read));
/** May the title alone name a system action here? */
function inSystem(el: Element, screen: readonly Element[], app: string): boolean {
  return SYSTEM_UI.has(hostName(app)) || hostName(app) === "taskmgr" || systemDialog(dialogOf(el))
    || screen.some((other) => ["title", "value", "label", "dialog"].some((key) => systemDialog(other[key])));
}
export function elementPower(el: Element, screen: readonly Element[], app: string, windows: boolean): Power | "" {
  const byId = idPower(el.id);
  if (byId) return byId;
  if (["cell", "text", "field"].includes(kindOf(el)) || !inSystem(el, screen, app)) return "";
  for (const name of elementNames(el)) { const found = titlePower(name, windows); if (found) return found; }
  return "";
}
/** Does the person's own request name it? */
export const asksFor = (request: string, power: Power): boolean => !!request.trim() && readings(request).some((read) => REQUEST.get(power)!.test(read));
