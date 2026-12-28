/** The line above the canvas: what is shown and how far it is. Everything seldom needed waits behind one button. */
import { useRef, type ReactNode } from "react";
import { Ban, FileDown, Images, MoreHorizontal, Redo2, RotateCcw, Save, Spline, Undo2, Workflow, X } from "lucide-react";
import { api, type Job, type Part } from "./api";
import { step, takeBack, toForm, type Bench } from "./bench";
import { growOf } from "./flowWords";
import { duration, useTr } from "./i18n";
import { useEta, useJobActions } from "./pieces";
import { isActive, progressOfRun } from "./stations";
import { remember, useMemory, useRecipe, useStudio } from "./studio";
import { Button, Choice, IconButton, useAction } from "./ui";
import { STATE_WORDS } from "./words";
import { saveText } from "./workflowFile";

/** A button with something behind it; it closes when one leaves it. */
export function Pop({ label, face, up = false, children }: { label: string; face: ReactNode; up?: boolean; children(close: () => void): ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null), close = (): void => { if (box.current) box.current.open = false; };
  return <details ref={box} className="xn-cu-pop" data-up={up || undefined} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) close(); }} onKeyDown={(event) => { if (event.key === "Escape" && box.current?.open) { event.stopPropagation(); close(); box.current.querySelector("summary")?.focus(); } }}>
    <summary aria-label={label} title={label}>{face}</summary><div>{children(close)}</div>
  </details>;
}
export const PopItem = ({ icon, children, onClick, disabled = false }: { icon: ReactNode; children: ReactNode; onClick(): void; disabled?: boolean }) => <li><button type="button" className="xn-cu-pop__item" disabled={disabled} onClick={onClick}>{icon}<span>{children}</span></button></li>;

/** Everything that is being made or waits for it, with a way to call each off. */
function Queue({ jobs }: { jobs: readonly Job[] }) {
  const { l, pick } = useTr(), act = useAction();
  return <Pop label={l("排队的任务", "Waiting jobs")} face={<span>{l(`队列 ${jobs.length}`, `Queue ${jobs.length}`)}</span>}>{(close) => <><ul className="xn-cu-queue">{jobs.map((job) => <li key={job.id}><button type="button" onClick={() => { remember({ shown: job.id, board: "run", stage: null }); close(); }}><strong>{job.title || l("未命名", "Untitled")}</strong><small>{job.state === "queued" && job.position !== undefined ? l(`前面还有 ${job.position} 个`, `${job.position} ahead`) : pick(STATE_WORDS[job.state])}</small></button><IconButton label={l(`取消「${job.title}」`, `Cancel "${job.title}"`)} onClick={() => { void act.run(job.id, () => api.cancel(job.id)); }}><X size={14} aria-hidden="true" /></IconButton></li>)}</ul>
    <Button kind="quiet" icon={<Ban size={13} aria-hidden="true" />} busy={act.busy === "all"} onClick={() => { void act.run("all", () => api.cancelAll()); close(); }}>{l("全部取消", "Cancel all")}</Button></>}</Pop>;
}

/** The name a workflow is kept and saved under. */
export function useFlowName(bench: Bench): { title: string; name: string } {
  const { l, pick } = useTr(), { workflow, plan } = useMemory(), { recipe } = useRecipe(), own = bench.from === "own" ? workflow : null;
  const title = bench.from === "plan" ? plan?.title || plan?.workflow?.title && pick(plan.workflow.title) || l("计划里的工作流", "The plan's workflow") : own ? own.title || l("改过的工作流", "A changed workflow") : recipe ? pick(recipe.title) : l("工作流", "Workflow");
  return { title, name: own ? own.title || own.base?.title || (recipe ? pick(recipe.title) : "") : title };
}

/** `both`: there is a run and a workflow to go back and forth between. `dark`: it lies over the node graph. */
export function BoardHead({ draft, both, thinking, dark, parts, bench, onKeep }: { draft: boolean; both: boolean; thinking: boolean; dark: boolean; parts: readonly Part[]; bench: Bench; onKeep(): void }) {
  const { l, pick } = useTr(), { status } = useStudio(), memory = useMemory(), { workflow } = memory, { title, name } = useFlowName(bench), own = bench.from === "own" && workflow, job = parts.find((part) => isActive(part.job))?.job ?? parts.at(-1)?.job ?? null, actions = useJobActions(job ?? ({ id: "" } as Job)), eta = useEta(job), relay = !!job?.chain && parts.length < job.chain.of && status.relays.some((row) => row.id === job.chain!.id && row.state === "running"), active = !!job && isActive(job) || relay;
  const waiting = status.jobs.filter(isActive), part = active ? progressOfRun(parts) : 0, stages = bench.flow?.stages ?? [], samples = stages.filter((stage) => stage.kind === "sample"), grown = stages.filter((stage) => stage.kind === "resize").map(growOf).reduce<number>((all, grow) => all * (grow ?? 1), 1), last = stages.findLast((stage) => stage.size)?.size, total = bench.flow?.total, first = parts[0]?.job, nodes = memory.bench === "nodes";
  const facts = draft ? [bench.from === "form" ? status.total ? "" : l("线越高噪点越多；往下走，画面就出来了", "The higher the line, the more noise; on its way down the picture appears") : bench.from === "plan" ? l("文本模型定的，还能改", "Set by the text model, still open to changes") : own ? l("按这个画，直到你换回自动", "In force until you go back to automatic") : "", grown > 1.05 && last && `${last.width}×${last.height}`, total && samples.length > 1 && total.times > 1.05 && l(`约是只画一次的 ${total.times} 倍时间`, `about ${total.times}× the time of one sampling`)]
    : [job?.round ? l(`第 ${job.round.number} 轮`, `Round ${job.round.number}`) : "", !job ? "" : active && (job.state === "running" || relay) ? l(`正在画 ${Math.round(part * 100)}%`, `Drawing ${Math.round(part * 100)}%`) : pick(STATE_WORDS[job.state]), eta && l(`大约还要 ${eta}`, `about ${eta} left`), !active && first?.startedAt && job?.finishedAt && l(`用了 ${duration(job.finishedAt - first.startedAt)}`, `took ${duration(job.finishedAt - first.startedAt)}`)];
  return <header className={`xn-cu-head${dark ? " xn-cu-onsky" : ""}`}>
    <div>{draft && own ? <input className="xn-cu-head__title" aria-label={l("工作流名称", "Workflow name")} value={own.title} placeholder={title} onChange={(event) => remember({ workflow: { ...own, title: event.target.value.slice(0, 80) } })} /> : <strong>{draft ? title : job?.title || l("未命名", "Untitled")}</strong>}
      <small role={active && !draft ? "status" : undefined} aria-live="off">{[status.room.doing && pick(status.room.doing), ...facts].filter(Boolean).join(" · ")}</small></div>
    {both && <Choice small label={l("画布上看什么", "What the canvas shows")} value={draft ? "draft" : "run"} onChange={(next) => remember({ board: next, stage: null })} options={[{ id: "run", label: active ? l("正在画的", "Being drawn") : l("画好的", "What was drawn") }, { id: "draft", label: thinking ? l("正在构思", "Planning") : l("接下来要画的", "What is drawn next") }]} />}
    {active && !draft && <Button kind="quiet" icon={<X size={14} aria-hidden="true" />} busy={actions.act.busy === "cancel"} onClick={actions.stop}>{l("取消", "Cancel")}</Button>}
    {waiting.length > 1 && <Queue jobs={waiting} />}
    {draft && own && (own.past.length > 0 || own.future.length > 0) && <><IconButton label={l("撤销", "Undo")} disabled={!own.past.length} onClick={() => step(true)}><Undo2 size={15} aria-hidden="true" /></IconButton><IconButton label={l("重做", "Redo")} disabled={!own.future.length} onClick={() => step(false)}><Redo2 size={15} aria-hidden="true" /></IconButton></>}
    <Pop label={l("更多", "More")} face={<MoreHorizontal size={17} aria-hidden="true" />}>{(close) => { const go = (work: () => void) => (): void => { close(); work(); }; return <ul>
      {draft && <PopItem icon={nodes ? <Spline size={15} aria-hidden="true" /> : <Workflow size={15} aria-hidden="true" />} disabled={!bench.graph} onClick={go(() => remember({ bench: nodes ? "stages" : "nodes" }))}>{nodes ? l("回到画布", "Back to the canvas") : l("看节点图", "Show the node graph")}</PopItem>}
      {!draft && job && !active && <PopItem icon={<Workflow size={15} aria-hidden="true" />} onClick={go(() => actions.openWorkflow())}>{l("拿它的工作流来用", "Use its workflow")}</PopItem>}
      {draft && <PopItem icon={<Save size={15} aria-hidden="true" />} disabled={!bench.graph} onClick={go(onKeep)}>{l("存成我的工作流", "Keep it as my own")}</PopItem>}
      {draft && <PopItem icon={<FileDown size={15} aria-hidden="true" />} disabled={!bench.graph} onClick={go(() => { if (bench.graph) saveText(`${name || "workflow"}.json`, JSON.stringify(bench.graph, null, 2)); })}>{l("存成文件，ComfyUI 能直接打开", "Save as a file ComfyUI opens")}</PopItem>}
      {draft && (own || bench.from === "plan" && !workflow) && <PopItem icon={<RotateCcw size={15} aria-hidden="true" />} onClick={go(() => toForm())}>{l("回到自动", "Automatic again")}</PopItem>}
      {draft && bench.from === "form" && memory.aside && <PopItem icon={<RotateCcw size={15} aria-hidden="true" />} onClick={go(takeBack)}>{l("拿回刚才的工作流", "Take the last workflow back")}</PopItem>}
      <PopItem icon={<Images size={15} aria-hidden="true" />} onClick={go(() => remember({ view: "works" }))}>{l(`仓库里的 ${status.total} 件`, `The gallery, ${status.total} pieces`)}</PopItem>
    </ul>; }}</Pop>
  </header>;
}
