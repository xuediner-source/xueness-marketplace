/** One bot: say what it should do, and everything that belongs to it. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, Square } from "lucide-react";
import { api, type Bot, type BotPatch, type View } from "./api";
import { LookPicker, Memories, ModelPicker, RightsPart, Skills } from "./Parts";
import { Face } from "./Face";
import type { Tab } from "./nav";
import { Routines } from "./Routines";
import { WaitingList } from "./Waiting";
import { doing, type L, moment, moodOf, stampOf } from "./words";

/** What was being written survives a look at another page. */
const drafts = new Map<string, string>();

/** The workbench's microphone channel, drawn by it; absent where there is none. */
export type LiveVoice = (props: { label?: string; disabled?: boolean; onText(text: string): void }) => ReactNode;
function Speak({ bot, view, l, open, fail, liveVoice }: { bot: Bot; view: View; l: L; open(talk: string): void; fail(error: unknown): void; liveVoice?: LiveVoice }) {
  const [text, setText] = useState(drafts.get(bot.id) ?? ""), [busy, setBusy] = useState(false), box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { drafts.set(bot.id, text); }, [bot.id, text]);
  const send = (event?: FormEvent): void => { event?.preventDefault(); if (!text.trim() || busy || !view.canRun) return; setBusy(true); api.talk(bot.id, text.trim()).then(({ id }) => { drafts.delete(bot.id); setText(""); open(id); }, fail).finally(() => setBusy(false)); };
  return <form className="xn-ens-speak" onSubmit={send}>
    <textarea ref={box} rows={2} value={text} maxLength={20_000} aria-label={l(`让 ${bot.name} 做什么`, `What ${bot.name} should do`)} placeholder={l(`让 ${bot.name} 做什么？`, `What should ${bot.name} do?`)} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event); }} />
    <div className="xn-ens-row">{bot.skills.slice(0, 4).map((skill) => <button key={skill.slug} type="button" className="xn-ens-chip" title={skill.summary} onClick={() => { setText(l(`用「${skill.title}」这个技能：`, `Use your “${skill.title}” skill: `)); box.current?.focus(); }}>{skill.title}</button>)}<span className="xn-ens-grow" />
      {liveVoice?.({ label: l(`跟 ${bot.name} 说话`, `Speak to ${bot.name}`), disabled: !view.canRun, onText: (words) => { api.talk(bot.id, words).then(({ id }) => open(id), fail); } })}
      <button type="submit" className="xn-ens-send" disabled={!text.trim() || busy || !view.canRun} aria-label={l("开始", "Start")}><ArrowUp size={17} aria-hidden="true" /></button></div>
  </form>;
}

function Talks({ bot, view, l, open, act }: { bot: Bot; view: View; l: L; open(talk: string): void; act(work: Promise<unknown>): void }) {
  const rows = view.talks.filter((row) => row.botId === bot.id), broken = view.broken.filter((row) => row.botId === bot.id), routine = (id: string | null) => view.routines.find((row) => row.id === id);
  if (!rows.length && !broken.length) return <p className="xn-ens-note">{l("还没有对话。在上面写一句，就会开始。", "No conversations yet. Write something above to start one.")}</p>;
  return <ul className="xn-ens-talks">{broken.map((row) => <li key={row.id} data-broken=""><p className="xn-ens-grow">{row.why === "gone" ? l("这个对话的文件不见了，打不开", "The file of this conversation is gone; it cannot be opened") : l("这个对话的文件坏了，打不开", "The file of this conversation is damaged; it cannot be opened")}<small>{l(`编号 ${row.id.slice(0, 8)}… · ${moment(row.at, l)}`, `No. ${row.id.slice(0, 8)}… · ${moment(row.at, l)}`)}</small></p><button type="button" className="xn-ens-btn" onClick={() => act(api.dropTalk(row.id))}>{l("从列表里拿掉", "Take it off the list")}</button></li>)}{rows.map((row) => <li key={row.id}><button type="button" onClick={() => open(row.id)}><span className="xn-ens-dot" data-state={view.waiting.some((ask) => ask.talk === row.id) ? "waiting" : row.running ? "running" : undefined} aria-hidden="true" /><span className="xn-ens-grow">{row.title}{bot.main === row.id && <em>{l("正在用的", "current")}</em>}</span><small>{row.running ? l("正在做", "Working") : [row.routineId && (routine(row.routineId) ? l("定时", "Routine") : null), row.from && l("别的机器人问的", "Asked by another bot"), moment(stampOf(row.updatedAt), l)].filter(Boolean).join(" · ")}</small></button>
    {row.running && <button type="button" className="xn-ens-icon" title={l("停下", "Stop")} aria-label={l(`停下「${row.title}」`, `Stop “${row.title}”`)} onClick={() => act(api.stop(row.id))}><Square size={13} fill="currentColor" aria-hidden="true" /></button>}</li>)}</ul>;
}

function Self({ bot, view, l, save, gone, fail }: { bot: Bot; view: View; l: L; save(patch: BotPatch): Promise<boolean>; gone(): void; fail(error: unknown): void }) {
  const [name, setName] = useState(bot.name), [summary, setSummary] = useState(bot.summary), [instructions, setInstructions] = useState(bot.instructions), [folder, setFolder] = useState(bot.folder ?? ""), changed = name !== bot.name || summary !== bot.summary || instructions !== bot.instructions || folder !== (bot.folder ?? "");
  const folders = [...new Set([...view.folders, ...(bot.folder ? [bot.folder] : [])])], keep = (event: FormEvent): void => { event.preventDefault(); void save({ name, summary, instructions, folder: folder || null }); };
  return <section className="xn-ens-part"><form className="xn-ens-form" onSubmit={keep}>
    <label><span>{l("名字", "Name")}</span><input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label><span>{l("一句话介绍", "In one sentence")}</span><input maxLength={200} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
    <label><span>{l("说明：它管什么、怎么做、不做什么", "Instructions: its job, how it works, what it leaves alone")}</span><textarea className="xn-ens-long" rows={5} maxLength={12_000} value={instructions} onChange={(event) => setInstructions(event.target.value)} /></label>
    <label><span>{l("文件夹", "Folder")}</span><select value={folder} onChange={(event) => setFolder(event.target.value)}><option value="">{l("它自己的一个文件夹", "One of its own")}</option>{folders.map((path) => <option key={path} value={path}>{path}</option>)}</select></label>
    <div className="xn-ens-row xn-ens-row--end"><button type="submit" className="xn-ens-btn xn-ens-btn--main" disabled={!changed || !name.trim()}>{l("保存", "Save")}</button></div></form>
    <div className="xn-ens-form"><label><span>{l("模型", "Model")}</span><ModelPicker value={bot.model} models={view.models} l={l} change={(model) => void save({ model })} /></label>
      <div className="xn-ens-field"><span>{l("样子：一滴液体，工作时会按自己的频率晃动", "Look: a drop of liquid that vibrates at its own frequency while it works")}</span><LookPicker look={bot.look} l={l} change={(look) => void save({ look })} /></div></div>
    <div className="xn-ens-danger"><p>{l("删掉以后，它的记忆、技能和定时任务都没有了；以前的对话和文件夹会留着。", "Deleting it removes its memory, skills and routines; its conversations and folder stay.")}</p><button type="button" className="xn-ens-btn" onClick={() => { if (globalThis.confirm(l(`删除 ${bot.name}？它的记忆、技能和定时任务都会没有，不能恢复。`, `Delete ${bot.name}? Its memory, skills and routines go with it. This cannot be undone.`))) api.remove(bot.id).then(gone, fail); }}>{l(`删除 ${bot.name}`, `Delete ${bot.name}`)}</button></div>
  </section>;
}

export function BotPage({ bot, view, tab, l, setTab, back, open, fail, changed, liveVoice }: { liveVoice?: LiveVoice; bot: Bot; view: View; tab: Tab; l: L; setTab(tab: Tab): void; back(): void; open(talk: string): void; fail(error: unknown): void; changed(): void }) {
  const now = doing(bot, view, l), routines = view.routines.filter((row) => row.botId === bot.id), act = (work: Promise<unknown>): void => { work.then(changed, fail); }, save = (patch: BotPatch): Promise<boolean> => api.change(bot.id, patch).then(() => { changed(); return true; }, (error) => { fail(error); return false; });
  const tabs: [Tab, string, number?][] = [["talks", l("对话", "Conversations")], ["routines", l("定时", "Routines"), routines.length], ["memory", l("记忆", "Memory"), bot.memories], ["skills", l("技能", "Skills"), bot.skills.length], ["rights", l("能做什么", "What it may do")], ["self", l("设置", "Settings")]];
  return <div className="xn-ens-bot">
    <button type="button" className="xn-ens-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />{l("所有机器人", "All bots")}</button>
    <header><Face look={bot.look} size={88} mood={moodOf(now)} /><div className="xn-ens-grow"><h2>{bot.name}</h2>{bot.summary && <p>{bot.summary}</p>}<p className="xn-ens-now" data-state={now.state}><span className="xn-ens-dot" aria-hidden="true" />{now.text}</p></div>
      {routines.length > 0 && <button type="button" className="xn-ens-btn" aria-pressed={bot.paused} onClick={() => void save({ paused: !bot.paused })}>{bot.paused ? l("恢复定时任务", "Resume its routines") : l("暂停定时任务", "Pause its routines")}</button>}</header>
    <Speak key={bot.id} bot={bot} view={view} l={l} open={open} fail={fail} {...(liveVoice ? { liveVoice } : {})} />
    <WaitingList view={view} botId={bot.id} l={l} open={open} fail={fail} done={changed} />
    <nav className="xn-ens-tabs" role="tablist" aria-label={bot.name}>{tabs.map(([id, label, count]) => <button key={id} type="button" role="tab" id={`xn-ens-tab-${id}`} aria-selected={tab === id} aria-controls="xn-ens-tab" onClick={() => setTab(id)}>{label}{count ? <small>{count}</small> : null}</button>)}</nav>
    <div id="xn-ens-tab" role="tabpanel" aria-labelledby={`xn-ens-tab-${tab}`}>
      {tab === "talks" ? <Talks bot={bot} view={view} l={l} open={open} act={act} /> : tab === "routines" ? <Routines bot={bot} view={view} l={l} open={open} fail={fail} changed={changed} /> : tab === "memory" ? <Memories bot={bot} l={l} open={open} fail={fail} /> : tab === "skills" ? <Skills bot={bot} l={l} save={save} /> : tab === "rights" ? <RightsPart bot={bot} view={view} l={l} save={save} /> : <Self key={bot.id} bot={bot} view={view} l={l} save={save} gone={back} fail={fail} />}
    </div>
  </div>;
}
