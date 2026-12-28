/** The workflow that is in force, beside the picture: its course as a curve, its stages, its nodes, and every way to change it. */
import { useEffect, useRef, useState } from "react";
import { ChevronRight, CircleHelp, FileDown, FolderOpen, GitCompareArrows, LayoutTemplate, ListTree, Redo2, RotateCcw, Save, Send, Undo2, Workflow } from "lucide-react";
import { api } from "./api";
import { openWorkflow, step, takeBack, toForm, useBench, type Bench } from "./bench";
import { flowApi, type Difference, type Stage } from "./flowApi";
import { differenceWords, growOf, passName, stageTitle } from "./flowWords";
import { useTr } from "./i18n";
import { NodeBench } from "./NodeBench";
import { NoiseCurve } from "./NoiseCurve";
import { ProblemList } from "./Problems";
import { AddDialog, KeepDialog, LoraDialog, SwapDialog } from "./StageDialogs";
import { StageList } from "./StageList";
import { currentMemory, remember, showFlows, useMemory, useRecipe, useStudio } from "./studio";
import { SuggestStrip } from "./Suggestions";
import { ThoughtPanel } from "./ThoughtPanel";
import { useThinking } from "./thoughts";
import { Button, Choice, IconButton, Notice, useAction } from "./ui";
import { readWorkflowFile, saveText } from "./workflowFile";
import "./flow.css";

/** Opens a file of the user's own; the picker is part of the button. */
export function OpenFile({ kind = "plain", label }: { kind?: "plain" | "quiet"; label?: string }) {
  const { l } = useTr(), { status } = useStudio(), act = useAction(), input = useRef<HTMLInputElement>(null), on = status.engine.state === "running";
  const open = (file: File): void => { void act.run("open", async () => { const title = file.name.replace(/\.\w+$/u, ""), found = await api.open(await readWorkflowFile(file), title); openWorkflow(found, { title, task: "custom", origin: { kind: "file", id: file.name, title: { zh: title, en: title } }, keepSeed: true }); }); };
  return <><Button kind={kind} icon={<FolderOpen size={14} aria-hidden="true" />} disabled={!on} title={on ? l("ComfyUI 的 JSON，或 ComfyUI 存的 PNG、WebP（里面带着工作流）", "ComfyUI's JSON, or a PNG or WebP saved by ComfyUI, which carries its workflow") : l("先让 ComfyUI 运行起来", "Get ComfyUI running first")} busy={act.busy === "open"} onClick={() => input.current?.click()}>{label ?? l("打开文件", "Open a file")}</Button>
    <input ref={input} type="file" hidden accept=".json,application/json,image/png,image/webp" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) open(file); }} />
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}</>;
}

/** A change in a sentence, worked out by the text model step by step. */
function AskChange({ bench }: { bench: Bench }) {
  const { l, locale } = useTr(), { status } = useStudio(), { workflow } = useMemory(), think = useThinking(status, "edit"), changed = bench.from === "own" && !!workflow?.note, [words, setWords] = useState(""), on = status.engine.state === "running";
  const ask = (): void => { if (!words.trim() || think.busy || !bench.graph) return; void think.start("edit", words.trim(), { graph: bench.graph, instruction: words.trim(), language: locale }).then((id) => { if (id) setWords(""); }); };
  if (!status.canThink) return null;
  return <div className="xn-cu-askflow">
    {think.busy ? think.thought && <ThoughtPanel thought={think.thought} compact />
      : <form className="xn-cu-flow__ask" onSubmit={(event) => { event.preventDefault(); ask(); }}><input value={words} aria-label={l("用一句话改工作流", "Change the workflow with a sentence")} placeholder={l("用一句话改，例如：最后放大两倍再保存", "Change it with a sentence, such as: enlarge twice before saving")} onChange={(event) => setWords(event.target.value)} /><Button type="submit" icon={<Send size={14} aria-hidden="true" />} disabled={!words.trim() || !on || !bench.graph}>{l("改", "Change")}</Button></form>}
    {!think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {!think.busy && think.thought && (think.thought.state === "stopped" ? think.thought.open : think.thought.state === "done" && changed) && <ThoughtPanel key={think.thought.id} thought={think.thought} compact />}
  </div>;
}

/** What is different from the workflow this one was made from. */
function Differences() {
  const { l, pick } = useTr(), { workflow } = useMemory(), [rows, setRows] = useState<Difference[] | null>(null), base = workflow?.base ?? null, graph = workflow?.graph ?? null;
  useEffect(() => {
    if (!base || !graph) { setRows(null); return; }
    const abort = new AbortController(), timer = setTimeout(() => { flowApi.compare({ before: base.graph, after: graph }, abort.signal).then(({ differences }) => { if (!abort.signal.aborted) setRows(differences); }, () => undefined); }, 500);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [base, graph]);
  if (!rows?.length || !base) return null;
  return <details className="xn-cu-differs"><summary><GitCompareArrows size={13} aria-hidden="true" />{base.title ? l(`和原来的「${base.title}」有 ${rows.length} 处不同`, `${rows.length} ${rows.length === 1 ? "difference" : "differences"} from "${base.title}"`) : l(`改了 ${rows.length} 处`, `${rows.length} ${rows.length === 1 ? "change" : "changes"}`)}</summary>
    <ul>{rows.map((row, index) => <li key={index}>{differenceWords(row, l, pick)}</li>)}</ul>
    <Button kind="quiet" icon={<RotateCcw size={13} aria-hidden="true" />} onClick={() => { const now = currentMemory().workflow; if (now?.base) void api.preview({ graph: now.base.graph }).then((seen) => openWorkflow(seen, { title: now.title, task: now.task, origin: now.origin, base: now.base, saved: now.saved, stay: true })); }}>{l("变回原来的", "Back to how it was")}</Button></details>;
}

export function FlowPanel() {
  const { l, pick, locale } = useTr(), { status, browseTemplates } = useStudio(), memory = useMemory(), { recipe, task } = useRecipe(), bench = useBench(), { workflow, bench: tab } = memory, act = useAction(), [asking, setAsking] = useState<{ what: "swap" | "add" | "lora"; stage: Stage } | null>(null), [keeping, setKeeping] = useState(false), [help, setHelp] = useState(false);
  const running = status.jobs.find((job) => job.state === "running"), at = running?.progress ?? null, busy = act.busy !== null, own = bench.from === "own" && workflow, stages = bench.flow?.stages ?? [], samples = stages.filter((stage) => stage.kind === "sample");
  // Node names only mean the same while it is this very workflow that runs.
  const mine = running && at?.nodeId && stages.some((stage) => stage.nodes.includes(at.nodeId!)) && (!running.passes || running.passes.every((pass) => stages.some((stage) => stage.id === pass.node))) ? at : null, busyStage = mine ? stages.find((stage) => stage.nodes.includes(mine.nodeId!)) : undefined;
  const apply = (key: string, work: (signal: AbortSignal) => Promise<void>): void => { void act.run(key, async (signal) => { await work(signal); if (!signal.aborted) setAsking(null); }); };
  const error = act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>, grown = stages.filter((stage) => stage.kind === "resize").map(growOf).reduce<number>((all, grow) => all * (grow ?? 1), 1), last = stages.findLast((stage) => stage.size)?.size, { total } = bench.flow ?? { total: null };
  const title = bench.from === "plan" ? memory.plan?.workflow?.title ? pick(memory.plan.workflow.title) || l("计划里的工作流", "The plan's workflow") : l("计划里的工作流", "The plan's workflow") : own ? workflow.title || l("改过的工作流", "A changed workflow") : recipe ? pick(recipe.title) : l("工作流", "Workflow");
  const name = own ? workflow.title || (workflow.base?.title ? workflow.base.title : recipe ? pick(recipe.title) : "") : title;

  return <div className="xn-cu-flow">
    <div className="xn-cu-flow__head">
      <div>{own ? <input className="xn-cu-flow__title" aria-label={l("工作流名称", "Workflow name")} value={workflow.title} placeholder={title} onChange={(event) => remember({ workflow: { ...workflow, title: event.target.value.slice(0, 80) } })} /> : <strong>{title}</strong>}
        <small>{[bench.from === "form" ? l("跟着左边的设置走", "Follows the settings on the left") : bench.from === "plan" ? l("文本模型定的，还能改", "Set by the text model, still open to changes") : own ? l("按这个画，直到你换回自动", "In force until you go back to automatic") : "", samples.length > 1 && l(`${samples.length} 次采样`, `${samples.length} samplings`), grown > 1.05 && last && `${last.width}×${last.height}`, total && samples.length > 1 && total.times > 1.05 && l(`约是只画一次的 ${total.times} 倍时间`, `about ${total.times}× the time of one sampling`)].filter(Boolean).join(" · ")}</small></div>
      {own && <><IconButton label={l("撤销", "Undo")} disabled={!workflow.past.length} onClick={() => step(true)}><Undo2 size={15} aria-hidden="true" /></IconButton><IconButton label={l("重做", "Redo")} disabled={!workflow.future.length} onClick={() => step(false)}><Redo2 size={15} aria-hidden="true" /></IconButton></>}
    </div>
    <div className="xn-cu-flow__bar">
      <Choice small label={l("怎么看", "View")} value={tab} onChange={(next) => remember({ bench: next })} options={[{ id: "stages", label: l("步骤", "Stages"), icon: <ListTree size={13} aria-hidden="true" /> }, { id: "nodes", label: l("节点图", "Nodes"), icon: <Workflow size={13} aria-hidden="true" /> }]} />
      <span />
      <IconButton label={l("存成我的工作流", "Keep it as my own")} disabled={!bench.graph} onClick={() => setKeeping(true)}><Save size={15} aria-hidden="true" /></IconButton>
      <IconButton label={l("存成文件（ComfyUI 可以直接打开）", "Save as a file (ComfyUI opens it)")} disabled={!bench.graph} onClick={() => bench.graph && saveText(`${name || "workflow"}.json`, JSON.stringify(bench.graph, null, 2))}><FileDown size={15} aria-hidden="true" /></IconButton>
      {(own || bench.from === "plan" && !workflow) && <Button kind="quiet" icon={<RotateCcw size={13} aria-hidden="true" />} onClick={() => toForm()}>{l("回到自动", "Automatic again")}</Button>}
      {bench.from === "form" && memory.aside && <Button kind="quiet" icon={<RotateCcw size={13} aria-hidden="true" />} onClick={takeBack}>{l("拿回刚才的", "Take the last one back")}</Button>}
    </div>
    {bench.flow && samples.length > 0 && <figure className="xn-cu-flow__curve xn-ph-dark"><NoiseCurve flow={bench.flow} chosen={memory.stage} at={mine && busyStage?.kind === "sample" && mine.max > 0 ? { id: busyStage.id, part: Math.min(1, mine.value / mine.max) } : null} onChoose={(id) => remember({ stage: memory.stage === id ? null : id, bench: "stages" })} />
      <IconButton label={l("这条线是什么", "What this line is")} aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp size={14} aria-hidden="true" /></IconButton>
      {help && <figcaption>{l("线的高度是画面里还剩多少噪点，从左到右是时间。第一次采样从全是噪点降到零；二采再加回一点噪点，又降一次，所以能补细节。每一段的宽度大约是它占的时间（估算）。", "The height is how much noise is left in the picture, and time runs to the right. The first sampling falls from pure noise to none; a second one puts some back and falls again, which is how it adds detail. The width of each part is roughly the time it takes (estimated).")}</figcaption>}</figure>}
    {bench.from === "own" && workflow?.note && <Notice tone="ok" onClose={() => remember({ workflow: { ...workflow, note: "", diff: null } })}>{workflow.note}</Notice>}
    <ProblemList problems={bench.problems.filter((row) => bench.from !== "form" || row.code !== "missing_model")} graph={bench.graph} hints={bench.download} slot="fix" />
    {!bench.checked && bench.flow && <p className="xn-cu-hint">{l("ComfyUI 还没运行，所以先不检查；启动以后会自动核对一遍。", "ComfyUI is not running, so nothing is checked yet; it will be once it runs.")}</p>}
    {!bench.flow ? <p className="xn-cu-hint" role="status">{l("正在排工作流…", "Laying out the workflow…")}</p>
      : tab === "nodes" ? <NodeBench bench={bench} active={mine?.nodeId ?? null} />
      : <StageList bench={bench} busy={busy} active={mine?.nodeId ? { node: mine.nodeId, words: mine.max > 1 ? l(`正在画，第 ${mine.value} 步，共 ${mine.max} 步`, `Drawing, step ${mine.value} of ${mine.max}`) : l("正在做这一段", "At work on this") } : null} onSwap={(stage) => setAsking({ what: "swap", stage })} onAdd={(stage) => setAsking({ what: "add", stage })} onLora={(stage) => setAsking({ what: "lora", stage })} onRemove={(stage) => apply("remove", (signal) => bench.change({ op: "remove", stage: stage.id }, signal))} />}
    {!asking && error}
    <Differences />
    <AskChange bench={bench} />
    {tab === "stages" && <SuggestStrip task={bench.from === "own" && bench.task !== "custom" ? bench.task : task} />}
    <div className="xn-cu-flow__run"><Button kind="quiet" icon={<LayoutTemplate size={14} aria-hidden="true" />} disabled={status.engine.state !== "running"} onClick={browseTemplates}>{l("官方模板", "Templates")}</Button><OpenFile kind="quiet" /><Button kind="quiet" onClick={() => showFlows(task)}>{l("更多工作流", "More workflows")}<ChevronRight size={13} aria-hidden="true" /></Button></div>

    {asking?.what === "swap" && <SwapDialog stage={asking.stage} busy={busy} error={error} onClose={() => { act.stop(); act.clear(); setAsking(null); }} onPick={(id) => apply("swap", (signal) => bench.change({ op: "swap", stage: asking.stage.id, recipe: id }, signal))} />}
    {asking?.what === "add" && <AddDialog after={stageTitle(asking.stage, l, samples.length < 2)} video={stages.some((stage) => stage.id === asking.stage.id) && endsInVideo(bench, asking.stage)} busy={busy} error={error} onClose={() => { act.stop(); act.clear(); setAsking(null); }} onAdd={(next) => apply("add", (signal) => bench.change({ op: "add", after: endsInVideo(bench, asking.stage) ? stages.findLast((stage) => stage.kind === "save")!.id : asking.stage.id, step: next }, signal))} />}
    {asking?.what === "lora" && <LoraDialog stage={asking.stage} busy={busy} error={error} onClose={() => { act.stop(); act.clear(); setAsking(null); }} onPick={(file, strength) => apply("lora", (signal) => bench.change({ op: "lora", stage: asking.stage.id, name: file, strength }, signal))} />}
    {keeping && bench.graph && <KeepDialog graph={bench.graph} title={name || passName(1, l)} task={bench.task} base={workflow?.base ?? null} saved={workflow?.saved ?? null} onClose={() => setKeeping(false)} onKept={(row) => { setKeeping(false); if (currentMemory().workflow) remember((now) => ({ workflow: now.workflow && { ...now.workflow, title: row.title, saved: row.id } })); }} />}
    <span className="xn-cu-sr" role="status">{busy ? locale === "en" ? "Changing the workflow" : "正在改工作流" : ""}</span>
  </div>;
}
/** Behind the last decoding of a clip the next thing works on the clip as a whole. */
const endsInVideo = (bench: Bench, stage: Stage): boolean => { const { graph } = bench, stages = bench.flow?.stages ?? [], save = stages.findLast((row) => row.kind === "save"); return !!graph && !!save && /^SaveVideo/u.test(graph[save.id]?.class_type ?? "") && !stages.slice(stages.indexOf(stage) + 1).some((row) => row.kind === "sample"); };
