/** What a bot does on a schedule: when, what, how it went, and the form to change it. */
import { useState, type FormEvent } from "react";
import { Pencil, Play, Plus, Trash2 } from "lucide-react";
import { api, type Bot, type Routine, type RoutineRun, type View } from "./api";
import { cronOf, dayName, FIRST_WHEN, type L, moment, type Repeat, repeatName, runWords, sentence, whenOf } from "./words";

const REPEATS: readonly Repeat[] = ["weekdays", "daily", "weekly", "monthly", "hourly", "custom"];
function RoutineForm({ bot, routine, zone, l, fail, close }: { bot: Bot; routine: Routine | null; zone: string; l: L; fail(error: unknown): void; close(): void }) {
  const [title, setTitle] = useState(routine?.title ?? ""), [instruction, setInstruction] = useState(routine?.instruction ?? ""), [when, setWhen] = useState(() => routine ? whenOf(routine.cron) : FIRST_WHEN), [keep, setKeep] = useState(routine?.keep ?? "same"), [quiet, setQuiet] = useState(routine?.quiet ?? false), [busy, setBusy] = useState(false);
  const timed = !["hourly", "custom"].includes(when.repeat), cron = cronOf(when);
  const save = (event: FormEvent): void => { event.preventDefault(); setBusy(true); api.routine({ ...(routine ? { id: routine.id } : { botId: bot.id }), title, instruction, cron, timeZone: routine?.timeZone ?? zone, keep, quiet }).then(close, (error) => { fail(error); setBusy(false); }); };
  return <form className="xn-ens-form xn-ens-card" onSubmit={save}>
    <label><span>{l("到时间要做什么", "What to do when the time comes")}</span><textarea required rows={3} maxLength={6000} value={instruction} autoFocus placeholder={l("比如：看看今天的日历和邮件，写一份晨报", "For example: read today's calendar and mail and write a morning brief")} onChange={(event) => setInstruction(event.target.value)} /></label>
    <div className="xn-ens-when"><label><span>{l("什么时候", "When")}</span><select value={when.repeat} onChange={(event) => setWhen({ ...when, cron, repeat: event.target.value as Repeat })}>{REPEATS.map((repeat) => <option key={repeat} value={repeat}>{repeatName(repeat, l)}</option>)}</select></label>
      {when.repeat === "weekly" && <label><span>{l("哪一天", "Day")}</span><select value={when.weekday} onChange={(event) => setWhen({ ...when, weekday: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6, 0].map((day) => <option key={day} value={day}>{dayName(day, l)}</option>)}</select></label>}
      {when.repeat === "monthly" && <label><span>{l("几号", "Day of the month")}</span><select value={when.monthDay} onChange={(event) => setWhen({ ...when, monthDay: Number(event.target.value) })}>{Array.from({ length: 28 }, (_, at) => <option key={at} value={at + 1}>{at + 1}</option>)}</select></label>}
      {timed && <label><span>{l("几点", "Time")}</span><input type="time" required value={when.time} onChange={(event) => { if (event.target.value) setWhen({ ...when, time: event.target.value }); }} /></label>}
      {when.repeat === "custom" && <label><span>{l("cron 五段：分 时 日 月 星期", "Five cron fields: minute hour day month weekday")}</span><input required value={when.cron} spellCheck={false} onChange={(event) => setWhen({ ...when, cron: event.target.value })} /></label>}</div>
    <label><span>{l("名字", "Name")}</span><input maxLength={100} value={title} placeholder={l("可以不填", "Optional")} onChange={(event) => setTitle(event.target.value)} /></label>
    <label className="xn-ens-tick"><input type="checkbox" checked={quiet} onChange={(event) => setQuiet(event.target.checked)} /><span>{l("没有新消息就不出声", "Stay silent when there is nothing new")}</span></label>
    <label className="xn-ens-tick"><input type="checkbox" checked={keep === "new"} onChange={(event) => setKeep(event.target.checked ? "new" : "same")} /><span>{l("每次新开一个对话（不勾就写在平时跟它聊的那个对话里）", "Start a new conversation each time (otherwise it reports in the one you usually talk in)")}</span></label>
    <p className="xn-ens-note">{sentence(cron, l)} · {routine?.timeZone ?? zone}{l("。Xueness 开着的时候才会跑，关着时错过的十二小时内补上。", ". It runs while Xueness is open; one missed is made up for within twelve hours.")}</p>
    <div className="xn-ens-row xn-ens-row--end"><button type="button" className="xn-ens-btn" onClick={close}>{l("取消", "Cancel")}</button><button type="submit" className="xn-ens-btn xn-ens-btn--main" disabled={busy || !instruction.trim()}>{l("保存", "Save")}</button></div>
  </form>;
}

function Runs({ runs, l, open }: { runs: RoutineRun[]; l: L; open(talk: string): void }) {
  return <ol className="xn-ens-runs">{[...runs].reverse().slice(0, 12).map((run) => <li key={run.id} data-state={run.state}><span className="xn-ens-dot" aria-hidden="true" /><time>{moment(run.at, l)}</time><span>{runWords(run.state, l)}{run.text && run.state !== "running" ? <small>{run.text}</small> : null}</span>{run.talk && <button type="button" className="xn-ens-link" onClick={() => open(run.talk!)}>{l("看对话", "Open")}</button>}</li>)}</ol>;
}
export function Routines({ bot, view, l, open, fail, changed }: { bot: Bot; view: View; l: L; open(talk: string): void; fail(error: unknown): void; changed(): void }) {
  const [editing, setEditing] = useState<string | null>(null), rows = view.routines.filter((row) => row.botId === bot.id), act = (work: Promise<unknown>): void => { work.then(changed, fail); }, close = (): void => { setEditing(null); changed(); };
  return <section className="xn-ens-part">
    {rows.length === 0 && editing !== "new" && <p className="xn-ens-note">{l("还没有定时任务。可以自己加，也可以在对话里跟它说「每天早上做一次」，它会先问你再设。", "No routines yet. Add one here, or tell it in a conversation to do something every morning; it asks you before it sets one.")}</p>}
    <ul className="xn-ens-list">{rows.map((row) => <li key={row.id}>{editing === row.id ? <RoutineForm bot={bot} routine={row} zone={view.timeZone} l={l} fail={fail} close={close} /> : <article className="xn-ens-card xn-ens-routine" data-off={!row.enabled || undefined}>
      <div className="xn-ens-row"><div className="xn-ens-grow"><h4>{row.title}</h4><p>{sentence(row.cron, l)}{row.timeZone !== view.timeZone && ` · ${row.timeZone}`}{row.enabled && row.nextAt ? <span>{l(` · 下次 ${moment(row.nextAt, l)}`, ` · next ${moment(row.nextAt, l)}`)}</span> : null}{row.createdBy === "bot" && <span>{l(" · 它自己提出的", " · its own idea")}</span>}</p></div>
        <button type="button" className="xn-ens-icon" disabled={row.running} title={l("现在做一次", "Run it now")} aria-label={l(`现在做一次「${row.title}」`, `Run “${row.title}” now`)} onClick={() => act(api.runNow(row.id))}><Play size={15} aria-hidden="true" /></button>
        <button type="button" className="xn-ens-icon" title={l("修改", "Edit")} aria-label={l(`修改「${row.title}」`, `Edit “${row.title}”`)} onClick={() => setEditing(row.id)}><Pencil size={15} aria-hidden="true" /></button>
        <button type="button" className="xn-ens-icon" title={l("删除", "Delete")} aria-label={l(`删除「${row.title}」`, `Delete “${row.title}”`)} onClick={() => { if (globalThis.confirm(l(`删除定时任务「${row.title}」？以前的对话会留着。`, `Delete the routine “${row.title}”? Its conversations stay.`))) act(api.dropRoutine(row.id)); }}><Trash2 size={15} aria-hidden="true" /></button>
        <label className="xn-ens-switch"><input type="checkbox" role="switch" checked={row.enabled} aria-label={l(`开着「${row.title}」`, `“${row.title}” is on`)} onChange={(event) => act(api.routine({ id: row.id, enabled: event.target.checked }))} /><span aria-hidden="true" /></label></div>
      <p className="xn-ens-routine__what">{row.instruction}</p>
      {!row.enabled && row.failures >= 10 && <p className="xn-ens-note" data-tone="warn">{l("连续失败十次，自动关掉了。看看下面最后一次的原因，改好再打开。", "It failed ten times in a row and was switched off. See why in the last run below, fix it and switch it on again.")}</p>}
      {row.runs.length > 0 && <details><summary>{l("最近几次", "Recent runs")}<span data-state={row.runs.at(-1)!.state}>{runWords(row.runs.at(-1)!.state, l)}</span></summary><Runs runs={row.runs} l={l} open={open} /></details>}
    </article>}</li>)}</ul>
    {editing === "new" ? <RoutineForm bot={bot} routine={null} zone={view.timeZone} l={l} fail={fail} close={close} /> : <button type="button" className="xn-ens-btn xn-ens-add" onClick={() => setEditing("new")}><Plus size={15} aria-hidden="true" />{l("加一个定时任务", "Add a routine")}</button>}
  </section>;
}
