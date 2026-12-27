/** The bots in the workbench's sidebar, above every other conversation: a face and a name. A click goes on with the conversation. */
import { useState } from "react";
import { SmilePlus } from "lucide-react";
import { type Bot, useView, type View } from "./api";
import { Face } from "./Face";
import { goTo, usePlace } from "./nav";
import { doing, moodOf, useTr } from "./words";

export interface BotsSidebarProps {
  /** The conversations as the workbench lists them: which have something new in them. */
  sessions: readonly { id: string; unread?: boolean }[];
  /** The open conversation, and whether Ensemble's page is what is shown. */
  activeId: string | null; page: boolean;
  onOpen(session: string): void; onPage(): void;
}
/** More than these fold away, so that the projects below stay in sight. */
const SHOWN = 7;
let unfolded = false;

export function BotsSidebar({ sessions, activeId, page, onOpen, onPage }: BotsSidebarProps) {
  const { l, english } = useTr(), { view } = useView(english), [all, setAll] = useState(unfolded), place = usePlace();
  if (!view) return null;
  const talkOf = (id: string | null): View["talks"][number] | undefined => id ? view.talks.find((row) => row.id === id) : undefined, open = page ? place.at === "bot" ? place.id : null : talkOf(activeId)?.botId ?? null, fresh = new Set(sessions.filter((row) => row.unread).map((row) => row.id));
  const unread = (bot: Bot): boolean => view.talks.some((row) => row.botId === bot.id && !row.from && row.id !== activeId && fresh.has(row.id));
  const go = (bot: Bot): void => { if (bot.main) onOpen(bot.main); else { goTo({ at: "bot", id: bot.id, tab: "talks" }); onPage(); } };
  // The open one is never folded away.
  const shown = all ? view.bots : view.bots.filter((bot, at) => at < SHOWN || bot.id === open), more = view.bots.length - shown.length;
  return <nav className="xn-ens-side" aria-label={l("机器人", "Bots")}><ul>
    {shown.map((bot) => { const now = doing(bot, view, l), news = unread(bot); return <li key={bot.id}><button type="button" data-sidebar-navigate="true" aria-current={open === bot.id ? "page" : undefined} data-unread={news || undefined} title={[now.text, bot.last?.text].filter(Boolean).join("\n")} onClick={() => go(bot)}>
      <Face look={bot.look} size={26} mood={moodOf(now)} badge={now.state === "waiting"} /><span>{bot.name}</span>{(news || now.state === "waiting") && <i className="xn-ens-sr">{now.state === "waiting" ? now.text : l("有新消息", "New messages")}</i>}</button></li>; })}
    {more > 0 && <li><button type="button" className="xn-ens-side__quiet" onClick={() => { unfolded = true; setAll(true); }}><b aria-hidden="true">⋯</b><span>{l(`还有 ${more} 个`, `${more} more`)}</span></button></li>}
    <li><button type="button" className="xn-ens-side__quiet" data-sidebar-navigate="true" aria-current={page && !open ? "page" : undefined} onClick={() => { goTo(view.bots.length ? { at: "choose" } : { at: "all" }); onPage(); }}><SmilePlus size={19} aria-hidden="true" /><span>{view.bots.length ? l("新机器人", "New bot") : l("做一个机器人", "Make a bot")}</span></button></li>
  </ul></nav>;
}
