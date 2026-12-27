/** What a bot's conversation shows around the messages: its name at the top, what it did for itself in between, and its details at the side. */
import { type ReactNode, useState } from "react";
import { AlarmClock, Brain, ChevronRight, FileText, FolderOpen, MessageSquarePlus, MessagesSquare, Settings2, X } from "lucide-react";
import { api, type Bot, type Look, type Routine, said, useView, type View } from "./api";
import { Face, type Mood } from "./Face";
import { goTo, type Tab } from "./nav";
import { Asked } from "./Waiting";
import { doing, type L, moment, moodOf, sentence, stampOf, useTr } from "./words";

const botOf = (view: View | null, session: string): Bot | undefined => { const talk = view?.talks.find((row) => row.id === session); return view?.bots.find((bot) => bot.id === talk?.botId || bot.main === session); };
/** `…/portrait/3-4`: the look is in the address, so a face needs no request of its own. */
const lookOf = (url: string | null): Look => { const found = /\/portrait\/(\d)-(\d)$/.exec(url ?? ""); return { field: Number(found?.[1] ?? 0), line: Number(found?.[2] ?? 0) }; };
export function BotFace({ url, size, moving = false, waiting = false }: { url: string | null; size: number; moving?: boolean; waiting?: boolean }) { return <Face look={lookOf(url)} size={size} mood={waiting ? "waiting" : moving ? "working" : "resting"} />; }

export function BotChatHeader({ sessionId, name, url, running, detailsOpen, onDetails, onPage }: { sessionId: string; name: string; url: string | null; running: boolean; detailsOpen: boolean; onDetails(): void; onPage(): void }) {
  const { l, english } = useTr(), { view } = useView(english), bot = botOf(view, sessionId), now = bot && view ? doing(bot, view, l) : null, mood: Mood = running ? now?.state === "waiting" ? "waiting" : "working" : now ? moodOf(now) : "resting";
  const beside = bot && bot.main !== sessionId ? view?.talks.find((row) => row.id === sessionId) : undefined, line = mood === "working" ? l("正在做…", "Working…") : mood === "waiting" ? now!.text : beside ? beside.title : bot?.summary ?? "";
  return <div className="xn-ens-chat-head"><button type="button" aria-expanded={detailsOpen} title={l("它的定时、记忆和文件", "Its routines, memory and files")} onClick={onDetails}><Face look={bot?.look ?? lookOf(url)} size={30} mood={mood} /><span><strong>{bot?.name ?? name}</strong>{line && <small data-mood={mood}>{line}</small>}</span></button>
    {beside && bot?.main && <button type="button" className="xn-ens-chat-head__main" onClick={() => { void api.choose(sessionId); }}>{l("以后接着这个聊", "Go on with this one")}</button>}
    <button type="button" className="xn-topbar__icon xn-ens-chat-head__new" aria-label={l("换个话题，新开一个对话", "Change the subject in a new conversation")} data-tip={l("新对话", "New conversation")} onClick={() => { if (bot) goTo({ at: "bot", id: bot.id, tab: "talks" }); onPage(); }}><MessageSquarePlus size={16} aria-hidden="true" /></button></div>;
}

/** What this conversation waits for, above the line to write in. */
export function BotAsked({ sessionId, children }: { sessionId: string; children?: ReactNode }) {
  const { l, english } = useTr(), { view, refresh } = useView(english), [trouble, setTrouble] = useState<string | null>(null), rows = view?.waiting.filter((row) => row.talk === sessionId && row.kind === "approval") ?? [];
  // Until the plugin has heard of it, the workbench's own card stands in.
  if (!rows.length) return <>{children}</>;
  return <section className="xn-ens-waiting xn-ens-waiting--chat" aria-label={l("等你处理", "Waiting for you")}><ul>{rows.map((row) => <Asked key={row.callId} here row={row} bot={view!.bots.find((bot) => bot.id === row.botId)} l={l} open={() => undefined} fail={(error) => setTrouble(said(error, english))} done={() => { setTrouble(null); void refresh(); }} />)}</ul>{trouble && <p role="alert">{trouble}</p>}</section>;
}

export interface Step { id: string; name: string; input: Record<string, unknown>; output: string; ok: boolean }
const text = (value: unknown): string => typeof value === "string" ? value : "";
/** What a bot did for itself reads as an event in the conversation, not as a step of its work. */
export function BotEvents({ steps }: { steps: readonly Step[] }) {
  const { l } = useTr(), rows = steps.flatMap((step) => {
    if (!step.ok) return [];
    if (step.name === "bot_remember") return [{ id: step.id, Icon: Brain, title: l("记住了", "Remembered"), detail: text(step.input.text) }];
    if (step.name === "bot_routine") { const action = step.input.action, cron = text(step.input.cron); return [{ id: step.id, Icon: AlarmClock, title: action === "remove" ? l("删掉了一个定时任务", "Deleted a routine") : action === "change" ? l("改了定时任务", "Changed a routine") : l("加了定时任务", "Added a routine"), detail: [text(step.input.title), cron && sentence(cron, l)].filter(Boolean).join(" · ") }]; }
    if (step.name === "bot_ask") return [{ id: step.id, Icon: MessagesSquare, title: l(`请教了 ${text(step.input.bot)}`, `Asked ${text(step.input.bot)}`), detail: text(step.input.message) }];
    return [];
  });
  return rows.length ? <ul className="xn-ens-events">{rows.map(({ id, Icon, title, detail }) => <li key={id}><Icon size={15} aria-hidden="true" /><strong>{title}</strong>{detail && <span>{detail}</span>}</li>)}</ul> : null;
}

function RoutineRow({ row, l }: { row: Routine; l: L }) {
  const [on, setOn] = useState(row.enabled);
  return <li><div><strong>{row.title}</strong><small>{sentence(row.cron, l)}{on && row.nextAt ? l(` · 下次 ${moment(row.nextAt, l)}`, ` · next ${moment(row.nextAt, l)}`) : on ? "" : l(" · 关着", " · off")}</small></div>
    <label className="xn-ens-switch"><input type="checkbox" role="switch" checked={on} aria-label={l(`开着「${row.title}」`, `“${row.title}” is on`)} onChange={(event) => { const next = event.target.checked; setOn(next); api.routine({ id: row.id, enabled: next }).catch(() => setOn(!next)); }} /><span aria-hidden="true" /></label></li>;
}
export interface BotDetailsProps { sessionId: string; files: readonly string[]; onOpenFile?(path: string): void; onBrowseFiles?(): void; onOpen(session: string): void; onPage(): void; onClose(): void }
export function BotDetails({ sessionId, files, onOpenFile, onBrowseFiles, onOpen, onPage, onClose }: BotDetailsProps) {
  const { l, english } = useTr(), { view } = useView(english), bot = botOf(view, sessionId);
  if (!view || !bot) return null;
  const now = doing(bot, view, l), routines = view.routines.filter((row) => row.botId === bot.id), talks = view.talks.filter((row) => row.botId === bot.id && row.id !== sessionId).slice(0, 6), to = (tab: Tab): void => { goTo({ at: "bot", id: bot.id, tab }); onPage(); };
  const title = (words: string, tab: Tab, count?: number) => <button type="button" className="xn-ens-details__title" onClick={() => to(tab)}>{words}{count ? <small>{count}</small> : null}<ChevronRight size={14} aria-hidden="true" /></button>;
  return <aside className="xn-ens-details" aria-label={bot.name}><button type="button" className="xn-ens-icon xn-ens-details__close" aria-label={l("关上", "Close")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
    <header><Face look={bot.look} size={84} mood={moodOf(now)} /><h2>{bot.name}</h2>{bot.summary && <p>{bot.summary}</p>}<p className="xn-ens-now" data-state={now.state}><span className="xn-ens-dot" aria-hidden="true" />{now.text}</p></header>
    <section>{title(l("定时任务", "Routines"), "routines", routines.length)}{routines.length ? <ul>{routines.map((row) => <RoutineRow key={`${row.id}:${row.enabled}`} row={row} l={l} />)}</ul> : <p>{l("跟它说「每天早上……」就能设。", "Tell it “every morning…” to set one.")}</p>}</section>
    <section>{title(l("记忆", "Memory"), "memory", bot.memories)}{!bot.memories && <p>{l("还没有记住什么。", "Nothing remembered yet.")}</p>}</section>
    <section>{title(l("能做什么", "What it may do"), "rights")}</section>
    {(files.length > 0 || onBrowseFiles) && <section><h3>{l("文件", "Files")}{onBrowseFiles && <button type="button" className="xn-ens-icon" title={l("看它的文件夹", "Browse its folder")} aria-label={l("看它的文件夹", "Browse its folder")} onClick={onBrowseFiles}><FolderOpen size={14} aria-hidden="true" /></button>}</h3>
      {files.length ? <ul>{files.slice(-8).reverse().map((path) => <li key={path}><button type="button" className="xn-ens-details__file" disabled={!onOpenFile} title={path} onClick={() => onOpenFile?.(path)}><FileText size={14} aria-hidden="true" /><span>{path.split(/[\\/]/).pop()}</span></button></li>)}</ul> : <p>{l("这个对话里还没有写过文件。", "No files written in this conversation yet.")}</p>}</section>}
    {talks.length > 0 && <section>{title(l("别的对话", "Other conversations"), "talks")}<ul>{talks.map((row) => <li key={row.id}><button type="button" className="xn-ens-details__file" onClick={() => onOpen(row.id)}><span>{row.title}</span><small>{moment(stampOf(row.updatedAt), l)}</small></button></li>)}</ul></section>}
    <button type="button" className="xn-ens-btn" onClick={() => to("self")}><Settings2 size={15} aria-hidden="true" />{l("说明、模型和样子", "Instructions, model and look")}</button>
  </aside>;
}
