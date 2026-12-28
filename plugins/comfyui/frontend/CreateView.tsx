/**
 * The place to make something. With room: what you want on the left, the picture in the middle, the workflow on the
 * right, each scrolling by itself. Without: one column, the picture first.
 */
import { useEffect, useRef, useState } from "react";
import { Ban, Clapperboard, Maximize2, Minimize2, Play, X } from "lucide-react";
import { api } from "./api";
import { Checklist } from "./Checklist";
import { Composer } from "./Composer";
import { engineWords } from "./EngineView";
import { FlowPanel } from "./FlowPanel";
import { useTr } from "./i18n";
import { PlanCard } from "./PlanCard";
import { progressOf, Stage, Thumb } from "./Stage";
import { currentMemory, remember, useMemory, useStudio } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { useThinking } from "./thoughts";
import { Button, IconButton, Notice, useAction } from "./ui";
import { STATE_WORDS } from "./words";

/** The latest pieces and what still waits, as a strip of film. */
function Strip() {
  const { l, pick } = useTr(), { status } = useStudio(), { shown } = useMemory(), act = useAction(), jobs = status.jobs.slice(0, 14), active = status.jobs.filter((job) => ["waiting", "queued", "running"].includes(job.state)), at = shown ?? status.jobs.find((job) => job.state === "running")?.id ?? jobs[0]?.id;
  if (jobs.length < 2 && !active.length) return null;
  return <div className="xn-cu-strip"><ul aria-label={l("队列和最近的作品", "Queue and latest works")}>{jobs.map((job) => <li key={job.id}><button type="button" aria-pressed={job.id === at} data-state={job.state} title={`${job.title} · ${pick(STATE_WORDS[job.state])}`} aria-label={`${job.title}，${pick(STATE_WORDS[job.state])}`} onClick={() => remember({ shown: job.id })}>
    {job.outputs[0]?.media === "image" ? <Thumb job={job.id} /> : job.outputs[0]?.media === "video" ? <Clapperboard size={16} aria-hidden="true" /> : <span className="xn-ph-formula" aria-hidden="true">{job.state === "running" ? "σ" : job.state === "failed" || job.state === "lost" ? "?" : job.state === "cancelled" ? "∅" : (job.position ?? 0) + 1}</span>}
    {job.state === "running" && <i style={{ transform: `scaleX(${progressOf(job)})` }} aria-hidden="true" />}</button></li>)}</ul>
    {active.length > 1 && <Button kind="quiet" icon={<Ban size={13} aria-hidden="true" />} busy={act.busy !== null} onClick={() => { void act.run("all", () => api.cancelAll()); }}>{l(`全部取消（${active.length}）`, `Cancel all (${active.length})`)}</Button>}
  </div>;
}

/** Bring what just changed into view, in whichever part of the page scrolls. */
const show = (element: HTMLElement | null): void => element?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

export function CreateView() {
  const { l, pick, locale } = useTr(), { status, models, accept } = useStudio(), { plan, planned: from, flow, shown } = useMemory(), [wide, setWide] = useState(false), act = useAction(), think = useThinking(status, "plan"), { engine, settings } = status, thinking = think.busy;
  const stage = useRef<HTMLDivElement>(null), planned = useRef<HTMLDivElement>(null), first = useRef(true);
  const pictures = models?.recipes.some((row) => row.ready), begin = !settings.welcomed && (engine.state !== "running" || !pictures || !status.canThink || status.total === 0), started = status.jobs.length > 0;
  // An open plan takes the resting picture's place; a piece that is being drawn or was chosen stays.
  const busy = status.jobs.some((job) => job.state === "running" || job.id === shown), picture = thinking ? busy : plan ? busy : !begin || started, thought = think.thought, behind = plan ? status.thoughts.find((row) => row.id === from) ?? null : thought && !thinking && (started || thought.open && thought.state !== "done") ? thought : null;
  // A new piece is looked at, so the workflow gives the middle back.
  useEffect(() => { if (!first.current && shown) { setWide(false); show(stage.current); } }, [shown]);
  useEffect(() => { if (!first.current && (plan || thinking)) show(planned.current); }, [plan !== null, thinking]); // eslint-disable-line react-hooks/exhaustive-deps -- only their arrival counts
  useEffect(() => { first.current = false; }, []);

  /** The same question once more; what is there stays until a new plan comes. */
  const again = (): void => {
    const { request, task, recipe, params, runs, workflow } = currentMemory();
    remember({ plan: null, planned: null });
    void think.start("plan", request.trim().slice(0, 80), { request, task: workflow?.task ?? task, recipe, params, runs, language: locale, ...(workflow ? { graph: workflow.graph, workflow: workflow.title, keepSeed: workflow.keepSeed } : {}) });
  };
  return <div className="xn-cu-create" data-flow={flow ? wide ? "wide" : "side" : undefined}>
    <div className="xn-cu-form"><Composer /></div>
    <div className="xn-cu-centre">
      <div className="xn-cu-centre__scroll">
        {begin && <Checklist />}
        {!begin && engine.state !== "running" && <Notice tone={engine.problem ? "error" : "info"} action={status.installation?.startable && engine.state !== "starting" ? <Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} onClick={() => { void act.run("start", async () => accept(await api.engine("start"))); }}>{l("启动", "Start")}</Button> : <Button onClick={() => remember({ view: "engine" })}>{l("去看看", "Take a look")}</Button>}>{engine.problem ? pick(engine.problem.text) : engineWords(status, l)}</Notice>}
        {engine.state === "running" && !engine.connected && <Notice tone="warn">{l("和 ComfyUI 的实时连接断了，正在自动重连。已经排队的不会丢。", "The live connection to ComfyUI broke and is being restored. Queued work is not lost.")}</Notice>}
        {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
        {thinking && thought?.state === "running" && <div ref={planned} className="xn-cu-centre__plan"><ThoughtPanel thought={thought} history /></div>}
        {picture && <div ref={stage} className="xn-cu-centre__stage"><Stage /></div>}
        {plan && !thinking && <div ref={planned} className="xn-cu-centre__plan"><PlanCard key={from ?? plan.title} plan={plan} thought={behind} onAgain={again} /></div>}
        {!plan && !thinking && behind && <div className="xn-cu-centre__plan"><ThoughtPanel key={behind.id} thought={behind} history /></div>}
      </div>
      <Strip />
    </div>
    {flow && <aside className="xn-cu-side" aria-label={l("工作流", "Workflow")}>
      <header><h3>{l("工作流", "Workflow")}</h3><IconButton className="xn-cu-side__wide" label={wide ? l("还原，把画面放回来", "Back beside the picture") : l("放大工作流，占满中间", "Give the workflow the whole width")} aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}</IconButton><IconButton label={l("收起工作流", "Close the workflow")} onClick={() => remember({ flow: false })}><X size={16} aria-hidden="true" /></IconButton></header>
      <FlowPanel />
    </aside>}
  </div>;
}
