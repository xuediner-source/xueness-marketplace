/** Workflows worth trying for what the person wants to make, their card and the models they have. */
import { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Download, ExternalLink } from "lucide-react";
import { api, type Task } from "./api";
import { openWorkflow } from "./bench";
import { flowApi, type Goal, type Suggestion } from "./flowApi";
import { chainWords, GOAL_WORDS } from "./flowWords";
import { gigabytes, useTr } from "./i18n";
import { NoiseCurve } from "./NoiseCurve";
import { currentMemory, showFlows, useMemory, useStudio } from "./studio";
import { Button, Notice, useAction, useLoad } from "./ui";

export function useSuggestions(task: Task, goal: Goal | "", request: string) {
  const { status } = useStudio(), { recipe } = useMemory(), ready = status.downloads.filter((row) => row.state === "done").length, wanted = task === "custom" ? "t2i" : task;
  return useLoad((signal) => flowApi.suggest({ task: wanted, request, goal, recipe: recipe ?? "" }, signal), [wanted, goal, request, recipe, ready, status.engine.state, status.engine.nodes, status.settings.commercialOnly]);
}
/** The words of the form, once they have stopped changing for a moment. */
export function useSettled(value: string, ms = 700): string {
  const [seen, setSeen] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSeen(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return seen;
}

/** Puts a suggestion in force, with the words and the shape of the form. */
export function useUse() {
  const { locale, pick } = useTr(), act = useAction();
  return { act, use: (row: Suggestion, request?: string): void => { void act.run(row.id, async (signal) => {
    const { params, recipe } = currentMemory();
    if (row.template) { const found = await api.openTemplate(row.template); if (!signal.aborted) openWorkflow(found, { title: pick(row.title), task: row.task, origin: { kind: "template", id: row.template, title: row.title }, ...(request ? { request } : {}) }); return; }
    const built = await flowApi.build({ idea: row.id, params: { ...params, prompt: request ?? currentMemory().request }, recipe, language: locale }, signal);
    if (!signal.aborted) openWorkflow(built, { title: built.title, task: built.task, origin: built.origin, ...(request ? { request } : {}) });
  }); } };
}

/** Whether it can run right now, and if not, what is in the way. */
export function stateWords(row: Suggestion, vram: number | null, l: ReturnType<typeof useTr>["l"]): string {
  if (row.template) return l("官方模板，打开时检查缺什么", "Official template; what is missing shows when it is opened");
  const fit = row.total?.fit, room = fit === "good" ? l("显卡放得下", "fits your card") : fit === "slow" ? l(`要借内存（一段最多要 ${row.total!.whole} GB${vram ? `，你有 ${vram.toFixed(0)}` : ""}）`, `borrows RAM (a stage needs up to ${row.total!.whole} GB${vram ? `, you have ${vram.toFixed(0)}` : ""})`) : fit === "tight" ? l(`显存可能不够（最少 ${row.total!.least} GB）`, `may not fit (${row.total!.least} GB at least)`) : "";
  return [row.lacks.length ? l("要先更新 ComfyUI", "ComfyUI has to be updated first") : row.ready ? l("模型都在", "All models are here") : l(`还差 ${gigabytes(row.missingBytes)}`, `${gigabytes(row.missingBytes)} to download`), room, row.total && row.total.times > 1.05 && l(`时间约 ${row.total.times} 倍`, `about ${row.total.times}× the time`)].filter(Boolean).join(" · ");
}

export function SuggestionCard({ row, busy, onUse }: { row: Suggestion; busy: boolean; onUse(request?: string): void }) {
  const { l, pick } = useTr(), { status, models, getModels } = useStudio(), [open, setOpen] = useState(false), missing = row.missing.flatMap((id) => models?.files[id] ?? []);
  return <article className="xn-cu-idea" data-ready={row.ready || undefined}>
    <div className="xn-cu-idea__curve xn-ph-dark">{row.steps.length ? <NoiseCurve steps={row.steps} height={72} /> : <i className="xn-ph-formula" aria-hidden="true">{GOAL_WORDS[row.goals[0] ?? "control"].mark}</i>}</div>
    <h4>{pick(row.title)}</h4>
    <p>{pick(row.good)}</p>
    {row.steps.length > 0 && <small className="xn-cu-idea__chain">{chainWords(row.steps, l)}</small>}
    <small data-tight={row.total?.fit === "tight" || undefined}>{stateWords(row, status.machine.vram, l)}</small>
    <div className="xn-cu-row"><Button kind="main" busy={busy} disabled={!!row.template && status.engine.state !== "running"} onClick={() => onUse()}>{l("用它", "Use it")}</Button>
      {missing.length > 0 && <Button icon={<Download size={13} aria-hidden="true" />} onClick={() => getModels({ files: row.missing })}>{l("下载", "Download")}</Button>}
      <Button kind="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{l("为什么", "Why")}<ChevronDown size={13} aria-hidden="true" /></Button></div>
    {open && <div className="xn-cu-idea__more">
      <p>{pick(row.why)}</p>
      {row.note && <p className="xn-cu-hint">{pick(row.note)}</p>}
      <div className="xn-cu-idea__try"><span>{l("试试这一句：", "Try this:")}</span><q>{pick(row.example)}</q><Button kind="quiet" icon={<ArrowRight size={13} aria-hidden="true" />} disabled={busy || !!row.template && status.engine.state !== "running"} onClick={() => onUse(pick(row.example))}>{l("填进去", "Fill it in")}</Button></div>
      {missing.length > 0 && <ul className="xn-cu-stagefiles">{missing.map((file) => <li key={file.id}><code>{file.name}</code><small>{gigabytes(file.bytes)}</small></li>)}</ul>}
      {row.licences.length > 0 && <p className="xn-cu-hint">{row.licences.map((item) => item.commercial === "no" ? l(`${item.name} 不能商用`, `${item.name}: no commercial use`) : l(`${item.name} 商用有条件`, `${item.name}: commercial use with conditions`)).join(l("；", "; "))}</p>}
      <p className="xn-cu-idea__from"><span>{l("来源", "From")}</span>{row.sources.map((source) => <a key={source.url + source.name.en} href={source.url} target="_blank" rel="noreferrer">{pick(source.name)}{source.date && <small> {source.date}</small>}<ExternalLink size={11} aria-hidden="true" /></a>)}</p>
    </div>}
  </article>;
}

/** Two of them beside the workflow in force; the page of workflows has all. */
export function SuggestStrip({ task }: { task: Task }) {
  const { l, pick } = useTr(), { status } = useStudio(), memory = useMemory(), request = useSettled(memory.request), found = useSuggestions(task, "", request), { act, use } = useUse(), now = memory.workflow?.origin?.id, rows = (found.data?.suggestions ?? []).filter((row) => row.id !== now && row.id !== "fast").slice(0, 3);
  if (!rows.length) return null;
  return <section className="xn-cu-strip-ideas" aria-label={l("工作流建议", "Suggested workflows")}>
    <header><h4>{l("试试别的做法", "Other ways to make it")}</h4><Button kind="quiet" onClick={() => showFlows(task)}>{l(`看全部 ${found.data!.suggestions.length} 个`, `See all ${found.data!.suggestions.length}`)}</Button></header>
    <ul>{rows.map((row) => <li key={row.id}><button type="button" disabled={act.busy !== null || !!row.template && status.engine.state !== "running"} aria-busy={act.busy === row.id || undefined} onClick={() => use(row)}>
      <i className="xn-ph-formula" aria-hidden="true">{GOAL_WORDS[row.goals[0] ?? "detail"].mark}</i><span><strong>{pick(row.title)}</strong><small>{pick(row.good)}</small><small data-tight={row.total?.fit === "tight" || undefined}>{stateWords(row, status.machine.vram, l)}</small></span></button></li>)}</ul>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </section>;
}
