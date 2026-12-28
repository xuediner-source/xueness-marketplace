/** Ensemble's page: all the bots, what waits for an answer, what happened lately; from there to one bot or a new one. */
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { EmptyState } from "@xueness/host";
import { api, said, useView, type View } from "./api";
import { BotPage, type LiveVoice } from "./BotPage";
import { Face } from "./Face";
import { goTo, type Place, type Tab, usePlace } from "./nav";
import { NewBot, TemplateGrid, useTemplates } from "./NewBot";
import { WaitingList } from "./Waiting";
import { doing, happened, type L, LOST, moment, moodOf, useTr } from "./words";
import "./ensemble.css";

export interface EnsemblePageProps { onOpenSession?: (id: string) => void; onOpenModels?: () => void; liveVoice?: LiveVoice }

/** What could not be read when Xueness started. It is kept as it was; the person decides when they have read this. */
function LostNote({ view, l, seen }: { view: View; l: L; seen(): void }) {
  if (!view.lost.length) return null;
  const files = [...new Set(view.lost.map((row) => row.file))], rows = view.lost.filter((row) => row.kind !== "file"), damaged = view.lost.filter((row) => row.kind === "file");
  return <div className="xn-ens-notice" role="status"><div className="xn-ens-grow">
    {rows.length > 0 && <p>{l(`有 ${rows.map((row) => `${row.count} ${LOST[row.kind]![0]}`).join("、")}的编号或内容坏了，没有载入。`, `${rows.map((row) => `${row.count} ${LOST[row.kind]![1]}`).join(", ")} had a wrong id or damaged content and were not loaded.`)}</p>}
    {damaged.length > 0 && <p>{damaged.some((row) => !row.saved) ? l("有一份记录坏得读不出来，也没有可用的上一份。", "One record is too damaged to read, and there was no earlier copy to use.") : l("有一份记录坏了，已经换回上一份，最后一次改动可能不在里面。", "One record was damaged; the previous copy took its place, so the last change may be missing.")}</p>}
    <p>{l("原来的内容一个字没删，存在：", "Nothing of it was deleted. It is kept in:")} {files.map((file) => <code key={file}>{file}</code>)}</p></div>
    <button type="button" className="xn-ens-btn" onClick={seen}>{l("知道了", "Got it")}</button></div>;
}

function Roster({ view, l, go }: { view: View; l: L; go(id: string): void }) {
  return <ul className="xn-ens-roster">{view.bots.map((bot) => { const now = doing(bot, view, l); return <li key={bot.id}><button type="button" onClick={() => go(bot.id)}><Face look={bot.look} size={60} mood={moodOf(now)} /><span className="xn-ens-roster__words"><strong>{bot.name}</strong><span>{bot.summary}</span><span className="xn-ens-now" data-state={now.state}><i className="xn-ens-dot" aria-hidden="true" />{now.text}</span></span></button></li>; })}</ul>;
}
function Lately({ view, l, go, open }: { view: View; l: L; go(id: string): void; open(talk: string): void }) {
  const [all, setAll] = useState(false), rows = view.events.filter((row) => view.bots.some((bot) => bot.id === row.botId)).slice(0, all ? 120 : 8);
  if (!rows.length) return null;
  return <section className="xn-ens-lately"><h3>{l("最近", "Lately")}</h3><ol>{rows.map((row) => { const bot = view.bots.find((item) => item.id === row.botId)!; return <li key={row.id}><time>{moment(row.at, l)}</time><p><button type="button" className="xn-ens-link" onClick={() => go(bot.id)}>{bot.name}</button> {happened(row, l)}</p>{row.talk && <button type="button" className="xn-ens-link" onClick={() => open(row.talk!)}>{l("看对话", "Open")}</button>}</li>; })}</ol>
    {!all && view.events.length > rows.length && <button type="button" className="xn-ens-link" onClick={() => setAll(true)}>{l("看更多", "Show more")}</button>}</section>;
}

export function EnsemblePage({ onOpenSession, onOpenModels, liveVoice }: EnsemblePageProps) {
  const { l, english } = useTr(), { view, error, refresh } = useView(english), templates = useTemplates(), here = usePlace(), [trouble, setTrouble] = useState<string | null>(null);
  const go = (next: Place): void => { setTrouble(null); goTo(next); }, all = (): void => go({ at: "all" }), toBot = (id: string, tab: Tab = "talks"): void => go({ at: "bot", id, tab }), fail = (cause: unknown): void => setTrouble(said(cause, english)), open = (talk: string): void => onOpenSession?.(talk), changed = (): void => { setTrouble(null); void refresh().catch(fail); };
  if (!view) return <div className="xn-ens">{error ? <EmptyState tone="error" title={l("系综没有回应", "Ensemble does not answer")} hint={error} /> : <p className="xn-ens-hint" role="status">{l("正在打开…", "Opening…")}</p>}</div>;
  const bot = here.at === "bot" ? view.bots.find((row) => row.id === here.id) : undefined, first = view.bots.length === 0;
  return <div className="xn-ens"><div className="xn-ens-main">
    {error && <p className="xn-ens-hint" role="status">{l("和后台的连接断了，正在重连…", "The connection broke; reconnecting…")}</p>}
    {!view.canRun ? <div className="xn-ens-notice" role="status"><p>{l("还没有能用的模型。机器人可以先做好，说话之前要先加一个模型。", "There is no model to work with yet. You can make bots now; add a model before talking to them.")}</p>{onOpenModels && <button type="button" className="xn-ens-btn" onClick={onOpenModels}>{l("添加模型", "Add a model")}</button>}</div> : null}
    <LostNote view={view} l={l} seen={() => { api.sawLost().then(changed, fail); }} />
    {trouble && <div className="xn-ens-trouble" role="alert"><p>{trouble}</p><button type="button" className="xn-ens-icon" aria-label={l("知道了", "Dismiss")} onClick={() => setTrouble(null)}><X size={15} aria-hidden="true" /></button></div>}
    {here.at === "new" ? <NewBot key={here.template?.id ?? "blank"} template={here.template} view={view} english={english} l={l} back={() => go(first ? { at: "all" } : { at: "choose" })} made={(id) => { changed(); toBot(id); }} fail={fail} />
      : here.at === "choose" && !first ? <><button type="button" className="xn-ens-back" onClick={all}>{l("所有机器人", "All bots")}</button><h2>{l("新机器人从哪里开始？", "Where should the new bot start?")}</h2><TemplateGrid templates={templates} english={english} l={l} pick={(template) => go({ at: "new", template })} /></>
        : bot && here.at === "bot" ? <BotPage bot={bot} view={view} tab={here.tab} l={l} setTab={(tab) => go({ ...here, tab })} back={all} open={open} fail={fail} changed={changed} {...(liveVoice ? { liveVoice } : {})} />
          : first ? <div className="xn-ens-hello"><h2>{l("做一个帮你管一件事的机器人", "Make a bot that looks after one thing for you")}</h2><p>{l("它有自己的说明、记忆和技能，能按时间做事。能碰什么由你定，要你点头的会停下来等你。", "It has its own instructions, memory and skills, and can work on a schedule. You decide what it may touch, and it waits for you whenever it needs your word.")}</p><TemplateGrid templates={templates} english={english} l={l} pick={(template) => go({ at: "new", template })} /></div>
            : <><WaitingList view={view} l={l} open={open} fail={fail} done={changed} /><div className="xn-ens-row xn-ens-top"><h2 className="xn-ens-grow">{l("机器人", "Bots")}</h2><button type="button" className="xn-ens-btn" onClick={() => go({ at: "choose" })}><Plus size={15} aria-hidden="true" />{l("新机器人", "New bot")}</button></div>
              <Roster view={view} l={l} go={toBot} /><Lately view={view} l={l} go={toBot} open={open} /></>}
  </div></div>;
}
