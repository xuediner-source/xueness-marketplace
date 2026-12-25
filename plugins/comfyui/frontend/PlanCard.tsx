/** What the text model proposes, open to changes before anything is drawn. */
import { useState } from "react";
import { Download, Play, RefreshCw, Workflow, X } from "lucide-react";
import type { ParamKey, Plan, Refusal } from "./api";
import { submitDraft } from "./Composer";
import { useTr } from "./i18n";
import { loraName, useLoraRecords, usesOf } from "./LoraRack";
import { ProblemList } from "./Problems";
import { remember, showWorkflow, useMemory, useStudio } from "./studio";
import { Button, IconButton, Notice, useAction } from "./ui";
import { PARAM_WORDS, TASK_WORDS, VIDEO_TASKS } from "./words";

const SHOWN: readonly ParamKey[] = ["width", "height", "seconds", "steps", "denoise", "scale", "batch", "turbo"];

export function PlanCard({ plan, onAgain }: { plan: Plan; onAgain(): void }) {
  const { l, pick } = useTr(), { models, getModels } = useStudio(), { request } = useMemory(), { records } = useLoraRecords(), act = useAction(), [refused, setRefused] = useState<Refusal | null>(null);
  const recipe = models?.recipes.find((row) => row.id === plan.recipe), family = models?.families.find((row) => row.id === recipe?.family), changed = plan.changes && plan.changes.diff.added.length + plan.changes.diff.changed.length + plan.changes.diff.removed.length > 0;
  // A prompt edited here also belongs into the workflow, when the text model extended that.
  const edit = (patch: Partial<Plan["params"]>): void => remember({ plan: { ...plan, params: { ...plan.params, ...patch }, ...(patch.prompt !== undefined && changed ? { graph: Object.fromEntries(Object.entries(plan.graph).map(([id, node]) => [id, { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).map(([key, value]) => [key, value === plan.params.prompt ? patch.prompt : value])) }])) } : {}) } });
  const missing = plan.missing.filter((id) => !models?.files[id]?.there), others = plan.problems.filter((row) => row.code !== "missing_model"), fixedNegative = !recipe?.params.negative && !(plan.params.cfg > 1);
  const facts = SHOWN.filter((key) => recipe?.params[key] !== undefined).flatMap((key) => {
    const value = plan.params[key];
    if (key === "height" || value === "" || value === false || (key === "batch" && value === 1)) return [];
    return [{ key, name: key === "width" ? l("尺寸", "Size") : pick(PARAM_WORDS[key]!.name), value: key === "width" ? `${plan.params.width}×${plan.params.height}` : key === "seconds" ? l(`${value} 秒`, `${value} s`) : value === true ? l("开", "on") : String(value) }];
  });
  const draw = (): void => { setRefused(null); void act.run("draw", async () => { try { await submitDraft(plan, plan.recipe); } catch (cause) { if ((cause as Refusal).payload?.problems) { setRefused(cause as Refusal); return; } throw cause; } }); };

  return <section className="xn-cu-plan" aria-label={l("计划", "Plan")}>
    <header><div><small>{pick(TASK_WORDS[plan.task].name)} · {family?.name ?? plan.recipe}</small><h3>{plan.title}</h3></div><IconButton label={l("不要这个计划", "Discard the plan")} onClick={() => remember({ plan: null })}><X size={15} aria-hidden="true" /></IconButton></header>
    {plan.note && <p className="xn-cu-plan__note">{plan.note}</p>}
    <label>{l("提示词", "Prompt")}<textarea rows={3} value={plan.params.prompt} onChange={(event) => edit({ prompt: event.target.value })} /></label>
    {VIDEO_TASKS.has(plan.task) && (plan.camera || plan.motion) && <dl className="xn-cu-plan__film">{plan.motion && <div><dt>{l("动作", "Motion")}</dt><dd>{plan.motion}</dd></div>}{plan.camera && <div><dt>{l("镜头", "Camera")}</dt><dd>{plan.camera}</dd></div>}</dl>}
    {fixedNegative ? <p className="xn-cu-hint">{l("这个模型以贴合度 1 运行，写「不想要的」没有作用，所以没有这一栏。", "This model runs at guidance 1, where listing things to avoid has no effect.")}</p>
      : <label>{pick(PARAM_WORDS.negative!.name)}<textarea rows={2} value={plan.params.negative} onChange={(event) => edit({ negative: event.target.value })} /></label>}
    <dl className="xn-cu-plan__facts">{facts.map((row) => <div key={row.key}><dt>{row.name}</dt><dd>{row.value}</dd></div>)}{usesOf(plan.params).map((use) => <div key={use.name}><dt>LoRA</dt><dd title={use.name}>{loraName(use.name, records)} · λ {use.strength}</dd></div>)}</dl>
    {plan.changes?.summary && <Notice tone={changed ? "info" : "warn"}>{changed ? l("工作流另外改了：", "Also changed in the workflow: ") : l("想加的部分没做成：", "One addition did not work out: ")}{plan.changes.summary}</Notice>}
    {missing.length > 0 && <Notice tone="warn" action={<Button icon={<Download size={14} aria-hidden="true" />} onClick={() => getModels({ files: missing })}>{l("下载", "Download")}</Button>}>{l("还差模型文件，下载完就能画。", "Model files are missing; it can be drawn once they are here.")}</Notice>}
    {others.length > 0 && <ProblemList problems={others} graph={plan.graph} onFixed={(next) => remember({ plan: { ...plan, graph: next.graph, problems: next.problems, changes: { summary: next.summary, diff: next.diff } } })} />}
    <footer>
      <Button kind="main" icon={<Play size={14} aria-hidden="true" />} disabled={missing.length > 0 || others.length > 0} busy={act.busy === "draw"} onClick={draw}>{l("开始画", "Draw")}</Button>
      <Button icon={<RefreshCw size={14} aria-hidden="true" />} onClick={onAgain}>{l("重新想", "Think again")}</Button>
      <Button kind="quiet" icon={<Workflow size={14} aria-hidden="true" />} onClick={() => showWorkflow({ graph: plan.graph, title: plan.title, recipe: plan.recipe, fields: [], problems: plan.problems, diff: plan.changes?.diff ?? null, download: [], request })}>{l("看工作流", "Show the workflow")}</Button>
    </footer>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {refused?.payload?.problems && <ProblemList problems={refused.payload.problems} graph={plan.graph} />}
  </section>;
}
