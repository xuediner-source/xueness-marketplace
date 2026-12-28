/** What the text model proposes, open to changes before anything is drawn. */
import { useState } from "react";
import { Download, Play, RefreshCw, Workflow, X } from "lucide-react";
import type { ParamKey, Plan, Refusal, Thought } from "./api";
import { openWorkflow, reword, wordsIn } from "./bench";
import { submitDraft } from "./drawing";
import { differenceWords, passName, stageFacts } from "./flowWords";
import { useTr } from "./i18n";
import { loraName, useLoraRecords, usesOf } from "./LoraRack";
import { ProblemList } from "./Problems";
import { remember, useMemory, useStudio } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { thoughtApi } from "./thoughts";
import { Button, IconButton, Notice, useAction } from "./ui";
import { PARAM_WORDS, TASK_WORDS, VIDEO_TASKS } from "./words";

const SHOWN: readonly ParamKey[] = ["width", "height", "seconds", "steps", "denoise", "scale", "batch", "turbo"];

export function PlanCard({ plan, thought, onAgain }: { plan: Plan; thought: Thought | null; onAgain(): void }) {
  const { l, pick, locale } = useTr(), { models, getModels } = useStudio(), { planned } = useMemory(), { records } = useLoraRecords(), act = useAction(), [refused, setRefused] = useState<Refusal | null>(null);
  const recipe = models?.recipes.find((row) => row.id === plan.recipe), family = models?.families.find((row) => row.id === recipe?.family), changed = plan.changes && plan.changes.diff.added.length + plan.changes.diff.changed.length + plan.changes.diff.removed.length > 0, samples = plan.flow.stages.filter((stage) => stage.kind === "sample"), several = !recipe || samples.length > 1 && plan.workflow !== null, { places } = plan.flow, { negative } = places;
  // Read from the graph and written into it, so that what stands here is what runs.
  const words = { prompt: wordsIn(plan.graph, places.prompt) || plan.params.prompt, negative: wordsIn(plan.graph, places.negative) }, edit = (key: "prompt" | "negative", value: string): void => remember({ plan: { ...plan, params: { ...plan.params, [key]: value }, graph: reword(plan.graph, places[key], value), flow: { ...plan.flow, stages: plan.flow.stages.map((stage) => ({ ...stage, settings: stage.settings.map((row) => row.key === key && row.value === words[key] ? { ...row, value } : row) })) } } });
  const missing = plan.missing.filter((id) => !models?.files[id]?.there), others = plan.problems.filter((row) => row.code !== "missing_model"), fixedNegative = plan.recipe ? !recipe?.params.negative && !(plan.params.cfg > 1) : !negative.length;
  const facts = several ? [] : SHOWN.filter((key) => recipe!.params[key] !== undefined).flatMap((key) => {
    const value = plan.params[key];
    if (key === "height" || value === "" || value === false || (key === "batch" && value === 1)) return [];
    return [{ key, name: key === "width" ? l("尺寸", "Size") : pick(PARAM_WORDS[key]!.name), value: key === "width" ? `${plan.params.width}×${plan.params.height}` : key === "seconds" ? l(`${value} 秒`, `${value} s`) : value === true ? l("开", "on") : String(value) }];
  });
  const draw = (): void => { setRefused(null); void act.run("draw", async () => { try { await submitDraft(plan, plan.recipe); } catch (cause) { if ((cause as Refusal).payload?.problems) { setRefused(cause as Refusal); return; } throw cause; } }); };
  const away = (): void => { if (planned) void thoughtApi.settle(planned).catch(() => undefined); remember({ plan: null, planned: null }); };
  /** The plan's workflow as one of the user's own, to go on working with it. */
  const take = (): void => { const title = (plan.workflow && pick(plan.workflow.title)) || plan.title; if (planned) void thoughtApi.settle(planned).catch(() => undefined); openWorkflow({ graph: plan.graph, flow: plan.flow, problems: plan.problems, fields: [], checked: true, download: [] }, { title, task: plan.task, origin: plan.recipe && recipe ? { kind: "form", id: recipe.id, title: recipe.title } : null, request: words.prompt }); };

  return <section className="xn-cu-plan" aria-label={l("计划", "Plan")}>
    <header><div><small>{[plan.task === "custom" ? "" : pick(TASK_WORDS[plan.task].name), plan.workflow && pick(plan.workflow.title) ? pick(plan.workflow.title) : family?.name ?? ""].filter(Boolean).join(" · ")}</small><h3>{plan.title}</h3></div><IconButton label={l("不要这个计划", "Discard the plan")} onClick={away}><X size={15} aria-hidden="true" /></IconButton></header>
    {plan.note && <p className="xn-cu-plan__note">{plan.note}</p>}
    {plan.decided?.length > 0 && <div className="xn-cu-plan__did"><small>{l("它替你定的，点开那一段还能改", "What it decided for you; open the stage to change it")}</small><ul>{plan.decided.map((row, at) => <li key={at}>{differenceWords(row, l, pick)}</li>)}</ul></div>}
    <label>{l("提示词", "Prompt")}<textarea rows={3} value={words.prompt} onChange={(event) => edit("prompt", event.target.value)} /></label>
    {(VIDEO_TASKS.has(plan.task) || plan.camera || plan.motion) && (plan.camera || plan.motion) && <dl className="xn-cu-plan__film">{plan.motion && <div><dt>{l("动作", "Motion")}</dt><dd>{plan.motion}</dd></div>}{plan.camera && <div><dt>{l("镜头", "Camera")}</dt><dd>{plan.camera}</dd></div>}</dl>}
    {fixedNegative ? plan.recipe && <p className="xn-cu-hint">{l("这个模型以贴合度 1 运行，写「不想要的」没有作用，所以没有这一栏。", "This model runs at guidance 1, where listing things to avoid has no effect.")}</p>
      : <label>{pick(PARAM_WORDS.negative!.name)}<textarea rows={2} value={words.negative} onChange={(event) => edit("negative", event.target.value)} /></label>}
    {several && <dl className="xn-cu-plan__stages">{samples.map((stage) => <div key={stage.id}><dt>{samples.length > 1 ? passName(stage.pass ?? 1, l) : l("采样", "Sampling")}</dt><dd><strong>{stage.name}</strong> <small>{stageFacts(stage, l, locale)}</small></dd></div>)}</dl>}
    {!several && <dl className="xn-cu-plan__facts">{facts.map((row) => <div key={row.key}><dt>{row.name}</dt><dd>{row.value}</dd></div>)}{usesOf(plan.params).map((use) => <div key={use.name}><dt>LoRA</dt><dd title={use.name}>{loraName(use.name, records)} · λ {use.strength}</dd></div>)}</dl>}
    {plan.changes?.summary && <Notice tone={changed ? "info" : "warn"}>{changed ? l("工作流另外改了：", "Also changed in the workflow: ") : l("想加的部分没做成：", "One addition did not work out: ")}{plan.changes.summary}</Notice>}
    {missing.length > 0 && <Notice tone="warn" action={<Button icon={<Download size={14} aria-hidden="true" />} onClick={() => getModels({ files: missing })}>{l("下载", "Download")}</Button>}>{l("还差模型文件，下载完就能画。", "Model files are missing; it can be drawn once they are here.")}</Notice>}
    {others.length > 0 && <ProblemList problems={others} graph={plan.graph} slot="fix" />}
    <footer>
      <Button kind="main" icon={<Play size={14} aria-hidden="true" />} disabled={missing.length > 0 || others.length > 0} busy={act.busy === "draw"} onClick={draw}>{l("开始画", "Draw")}</Button>
      <Button icon={<RefreshCw size={14} aria-hidden="true" />} onClick={onAgain}>{l("重新想", "Think again")}</Button>
      <Button kind="quiet" icon={<Workflow size={14} aria-hidden="true" />} title={l("以后都按这个工作流画，还能接着改", "Keeps drawing with this workflow, which can be changed further")} onClick={take}>{l("留用这个工作流", "Keep this workflow")}</Button>
    </footer>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {refused?.payload?.problems && <ProblemList problems={refused.payload.problems} graph={plan.graph} slot="fix" />}
    {thought && <ThoughtPanel key={thought.id} thought={thought} compact history />}
  </section>;
}
