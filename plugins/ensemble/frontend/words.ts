/** Both languages side by side, times and schedules as people say them, and what a bot asks for. */
import { useLocale } from "@xueness/host";
import type { Area, Bot, Happening, Right, RunState, View, Waiting } from "./api";
import type { Mood } from "./Face";

export type L = (zh: string, en: string) => string;
export function useTr(): { english: boolean; l: L } { const english = useLocale() === "en"; return { english, l: (zh, en) => english ? en : zh }; }

// ── Schedules ───────────────────────────────────────────────────────────────
export type Repeat = "daily" | "weekdays" | "weekly" | "monthly" | "hourly" | "custom";
export interface When { repeat: Repeat; time: string; weekday: number; monthDay: number; cron: string }
export const FIRST_WHEN: When = { repeat: "weekdays", time: "09:00", weekday: 1, monthDay: 1, cron: "0 9 * * 1-5" };
const DAYS: readonly [string, string][] = [["星期日", "Sunday"], ["星期一", "Monday"], ["星期二", "Tuesday"], ["星期三", "Wednesday"], ["星期四", "Thursday"], ["星期五", "Friday"], ["星期六", "Saturday"]];
export const dayName = (day: number, l: L): string => l(...DAYS[day]!);
export const repeatName = (repeat: Repeat, l: L): string => ({ daily: l("每天", "Every day"), weekdays: l("每个工作日", "Every weekday"), weekly: l("每星期", "Every week"), monthly: l("每个月", "Every month"), hourly: l("每小时", "Every hour"), custom: l("自己写 cron", "A cron line of your own") })[repeat];
export function cronOf(when: When): string {
  const [hour, minute] = when.time.split(":").map(Number) as [number, number];
  switch (when.repeat) {
    case "hourly": return "0 * * * *";
    case "daily": return `${minute} ${hour} * * *`;
    case "weekdays": return `${minute} ${hour} * * 1-5`;
    case "weekly": return `${minute} ${hour} * * ${when.weekday}`;
    case "monthly": return `${minute} ${hour} ${when.monthDay} * *`;
    default: return when.cron.trim().replace(/\s+/g, " ");
  }
}
/** The picker's answers for a schedule it can show; any other stays the line it is. */
export function whenOf(cron: string): When {
  const [minute, hour, day, month, weekday] = cron.trim().split(/\s+/), plain = (field: string | undefined, low: number, high: number): number | null => field !== undefined && /^\d{1,2}$/.test(field) && Number(field) >= low && Number(field) <= high ? Number(field) : null, own: When = { ...FIRST_WHEN, repeat: "custom", cron };
  if (month !== "*") return own;
  if (minute === "0" && hour === "*" && day === "*" && weekday === "*") return { ...own, repeat: "hourly" };
  const m = plain(minute, 0, 59), h = plain(hour, 0, 23);
  if (m === null || h === null) return own;
  const time = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  if (day === "*" && weekday === "*") return { ...own, repeat: "daily", time };
  if (day === "*" && weekday === "1-5") return { ...own, repeat: "weekdays", time };
  const w = plain(weekday, 0, 6), d = plain(day, 1, 28);
  return day === "*" && w !== null ? { ...own, repeat: "weekly", time, weekday: w } : weekday === "*" && d !== null ? { ...own, repeat: "monthly", time, monthDay: d } : own;
}
export function sentence(cron: string, l: L): string {
  const when = whenOf(cron);
  switch (when.repeat) {
    case "hourly": return l("每小时整点", "Every hour, on the hour");
    case "daily": return l(`每天 ${when.time}`, `Every day at ${when.time}`);
    case "weekdays": return l(`每个工作日 ${when.time}`, `Every weekday at ${when.time}`);
    case "weekly": return l(`每${dayName(when.weekday, l)} ${when.time}`, `Every ${dayName(when.weekday, l)} at ${when.time}`);
    case "monthly": return l(`每个月 ${when.monthDay} 号 ${when.time}`, `On day ${when.monthDay} of every month at ${when.time}`);
    default: return cron;
  }
}

// ── Times ───────────────────────────────────────────────────────────────────
const clock = (at: Date): string => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
/** A moment to come or gone by: today 08:30, yesterday 21:05, Wednesday 09:00, 3 Dec 09:00. */
export function moment(seconds: number, l: L): string {
  const at = new Date(seconds * 1000), day = (value: Date): number => Math.round(new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime() / 86_400_000), away = day(at) - day(new Date());
  if (away === 0) return l(`今天 ${clock(at)}`, `today ${clock(at)}`);
  if (away === 1) return l(`明天 ${clock(at)}`, `tomorrow ${clock(at)}`);
  if (away === -1) return l(`昨天 ${clock(at)}`, `yesterday ${clock(at)}`);
  if (Math.abs(away) < 7) return `${dayName(at.getDay(), l)} ${clock(at)}`;
  return l(`${at.getMonth() + 1} 月 ${at.getDate()} 日 ${clock(at)}`, `${at.getDate()} ${at.toLocaleString("en-US", { month: "short" })} ${clock(at)}`);
}
export const stampOf = (iso: string): number => Math.floor(new Date(iso).getTime() / 1000) || 0;

// ── States ──────────────────────────────────────────────────────────────────
export const runWords = (state: RunState, l: L): string => ({ running: l("正在做", "Working"), done: l("做完了", "Done"), quiet: l("没有新消息", "Nothing new"), waiting: l("等你处理", "Waits for you"), failed: l("没做成", "Failed"), stopped: l("停下了", "Stopped"), skipped: l("上一次还没完，跳过", "Skipped; the one before was still going"), missed: l("当时没开着，错过了", "Missed; Xueness was closed") })[state];
export interface Doing { state: "waiting" | "working" | "paused" | "resting"; text: string }
export const moodOf = (now: Doing): Mood => now.state;
/** One line about a bot: what it does now, or when it is next at work. */
export function doing(bot: Bot, view: View, l: L): Doing {
  const waiting = view.waiting.filter((row) => row.botId === bot.id).length, busy = view.talks.find((row) => row.botId === bot.id && row.running);
  if (waiting) return { state: "waiting", text: l(`有 ${waiting} 件事等你`, waiting === 1 ? "1 thing waits for you" : `${waiting} things wait for you`) };
  if (busy) return { state: "working", text: l(`正在做：${busy.title}`, `Working: ${busy.title}`) };
  const next = view.routines.filter((row) => row.botId === bot.id && row.enabled && row.nextAt !== null).sort((a, b) => a.nextAt! - b.nextAt!)[0], last = view.talks.find((row) => row.botId === bot.id);
  if (bot.paused) return { state: "paused", text: l("定时任务暂停中", "Routines are paused") };
  if (next) return { state: "resting", text: l(`${moment(next.nextAt!, l)} 做「${next.title}」`, `${next.title}, ${moment(next.nextAt!, l)}`) };
  return { state: "resting", text: last ? l(`上次说话：${moment(stampOf(last.updatedAt), l)}`, `Last talked ${moment(stampOf(last.updatedAt), l)}`) : l("还没说过话", "No conversation yet") };
}

export function happened(row: Happening, l: L): string {
  switch (row.kind) {
    case "made": return l("加入了", "joined");
    case "answered": return l(`回答了「${row.text}」`, `answered “${row.text}”`);
    case "routine": return `${l(`定时任务「${row.text}」`, `routine “${row.text}”: `)}${row.state ? runWords(row.state, l).toLowerCase() : ""}`;
    case "routine-off": return l(`「${row.text}」连续失败十次，已经关掉`, `“${row.text}” failed ten times in a row and was switched off`);
    case "remembered": return l(`记住了：${row.text}`, `remembered: ${row.text}`);
    case "let-go": return l(`记忆满了，放下了没钉住的一条：${row.text}`, `its memory was full; it let go of one that was not pinned: ${row.text}`);
    case "screen": return l(`让测地线做：${row.text}`, `had Geodesic do: ${row.text}`);
    case "asked": return l(`请教了 ${row.text}`, `asked ${row.text}`);
    default: return row.text;
  }
}

// ── What a bot may do ───────────────────────────────────────────────────────
export const AREAS: readonly Area[] = ["files", "commands", "web", "connectors", "browser", "computer", "helpers"];
export const LEVELS: Readonly<Record<Area, readonly Right[]>> = { files: ["free", "ask", "never"], commands: ["ask", "never"], web: ["free", "ask", "never"], browser: ["ask", "never"], computer: ["ask", "never"], connectors: ["ask", "never"], helpers: ["ask", "never"] };
export const areaWords = (area: Area, l: L): [string, string] => ({
  files: [l("写文件", "Writing files"), l("在它的文件夹里新建和修改。看文件不受限制。", "Creating and changing files in its folder. Reading them is always allowed.")] as [string, string],
  commands: [l("运行命令", "Running commands"), l("在这台电脑上跑命令和脚本。", "Commands and scripts on this computer.")] as [string, string],
  web: [l("上网", "The web"), l("搜索和打开网页。", "Searching and opening pages.")] as [string, string],
  connectors: [l("连接器", "Connectors"), l("邮件、日历这类 MCP 服务，发送和修改都经过它。", "MCP services such as mail and calendars, for sending and changing too.")] as [string, string],
  browser: [l("浏览器", "The browser"), l("在 Xueness 自己的浏览器里点击和填写。", "Clicking and filling in, in Xueness's own browser.")] as [string, string],
  computer: [l("电脑", "The computer"), l("看屏幕、动鼠标和键盘。", "The screen, mouse and keyboard.")] as [string, string],
  helpers: [l("找帮手", "Helpers"), l("请教别的机器人，或者派出子智能体。", "Asking your other bots, or sending out sub-agents.")] as [string, string],
})[area];
export const rightWords = (right: Right, l: L): string => right === "free" ? l("直接做", "Without asking") : right === "ask" ? l("先问我", "Ask me first") : l("不许", "Never");

/** What Geodesic asks while it works for a bot; the same words as on its own page. */
const SCREEN: Record<string, [string, string]> = {
  payment: ["要在屏幕上付款", "Wants to pay on the screen"], credentials: ["要在屏幕上登录或填账号", "Wants to sign in or enter an account"], signature: ["要替你签名", "Wants to sign for you"], sends: ["要在屏幕上发送", "Wants to send on the screen"], deletes: ["要在屏幕上删除", "Wants to delete on the screen"], closes: ["要关掉窗口，没保存的会丢", "Wants to close it; unsaved work would be lost"], power: ["要锁屏、关机或强制退出", "Wants to lock, shut down or force quit"],
};
export const LOST: Record<string, [string, string]> = { bots: ["个机器人", "bots"], routines: ["个定时任务", "routines"], talks: ["条对话记录", "conversation entries"], memories: ["条记忆", "memories"], file: ["个文件", "files"] };
/** What it wants to do, and with what. */
export function wants(row: Waiting, l: L): { title: string; what: string } {
  if (row.kind === "screen") return { title: l(...SCREEN[row.permission] ?? ["在屏幕上有一步拿不准", "Is not sure about a step on the screen"]), what: /"((?:[^"\\]|\\.)*)"/.exec(row.subject)?.[1] ?? row.subject };
  if (row.kind === "question") return { title: l("有个问题要你回答", "It has a question for you"), what: row.subject };
  const server = /^mcp__(.+?)__(.+)$/.exec(row.tool), strip = (text: string): string => text.replace(/^(?:routine|ask): /, "");
  if (server) return { title: l(`要用连接器 ${server[1]} 的「${server[2]}」`, `Wants to use “${server[2]}” of ${server[1]}`), what: row.subject === row.tool ? "" : row.subject };
  if (row.tool === "bot_routine") {
    // As its tool writes it: what to do, the name, five cron fields, a zone, "off", and after the bar the work itself.
    const found = /^(add|change|remove) (.*?)(?: ((?:[\d*/,-]+ ){4}[\d*/,-]+))?(?: ([A-Za-z]+\/\S+))?(?: (off))?(?: \| ([\s\S]*))?$/.exec(strip(row.subject)), [, action, name, cron, zone, off, work] = found ?? [];
    const title = action === "add" ? l("要加一个定时任务", "Wants to add a routine") : action === "remove" ? l("要删掉一个定时任务", "Wants to delete a routine") : l("要改一个定时任务", "Wants to change a routine");
    return { title, what: found ? [[name, cron && sentence(cron, l), zone, off && l("关掉", "switched off")].filter(Boolean).join(" · "), work].filter(Boolean).join("\n") : strip(row.subject) };
  }
  if (row.tool === "bot_geodesic") return { title: l("要用测地线操作你的屏幕", "Wants Geodesic to work your screen"), what: row.subject.replace(/^screen: /, "") };
  if (row.tool === "bot_ask") { const [name = "", ...rest] = strip(row.subject).split(" | "); return { title: l(`要请教 ${name}`, `Wants to ask ${name}`), what: rest.join(" | ") }; }
  const known: Record<string, [string, string]> = { web_fetch: ["要打开网页", "Wants to open a page"], web_search: ["要上网搜索", "Wants to search the web"], task: ["要派出子智能体", "Wants to send out a sub-agent"] };
  if (known[row.tool]) return { title: l(...known[row.tool]!), what: strip(row.subject) };
  const kind = row.tool.startsWith("os_") ? l("要操作电脑", "Wants to use the computer") : row.tool.startsWith("browser_") ? l("要用浏览器", "Wants to use the browser") : row.permission === "write" || row.permission === "edit" ? l("要写文件", "Wants to write a file") : row.permission === "exec" ? l("要运行命令", "Wants to run a command") : l(`要用 ${row.tool}`, `Wants to use ${row.tool}`);
  return { title: kind, what: row.subject };
}
