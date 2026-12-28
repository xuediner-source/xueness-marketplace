/** What went wrong, in plain words, with the buttons that help. */
import { useState } from "react";
import { BookOpen, Download, PackagePlus, Play, RotateCcw, Shrink, Sparkles } from "lucide-react";
import { api, type Graph, type Job, type Problem } from "./api";
import { useTr } from "./i18n";
import { remember, useStudio } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { useThinking } from "./thoughts";
import { ADVICE } from "./troubles";
import { Button, Notice, useAction } from "./ui";
import { VIDEO_TASKS } from "./words";

export const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

export function Advice({ codes, still = false }: { codes: readonly string[] | undefined; /** For a picture, what only helps videos is left out. */ still?: boolean }) {
  const { pick } = useTr(), rows = (codes ?? []).filter((code) => !still || code !== "shorter_video").flatMap((code) => ADVICE[code] ? [ADVICE[code]] : []);
  return rows.length ? <ul className="xn-cu-advice">{rows.map((row) => <li key={row.en}>{pick(row)}</li>)}</ul> : null;
}

/** A failed job on the stage. */
export function ProblemCard({ problem, job }: { problem: Problem; job: Job }) {
  const { l, pick, locale } = useTr(), { status, models, getModels, findPacks } = useStudio(), act = useAction(), think = useThinking(status, `repair:${job.id}`), file = Object.values(models?.files ?? {}).find((row) => row.name === baseName(problem.value ?? ""));
  const fix = (): void => { void think.start("repair", job.title, { job: job.id, language: locale }); };
  const again = (how: { lighter?: boolean }): void => { void act.run(how.lighter ? "lighter" : "again", async () => { const { jobs } = await api.again(job.id, how); remember({ shown: jobs[0]?.id ?? null, board: "run", stage: null }); }); };
  const stopped = ["engine_stopped", "engine_gone"].includes(problem.code) && status.engine.state !== "running";
  return <div className="xn-cu-problem" role="alert">
    <span className="xn-cu-problem__mark xn-ph-formula" aria-hidden="true">⟨ψ|?</span>
    <h3>{pick(problem.text)}</h3>
    <Advice codes={problem.advice} still={job.task !== "custom" && !VIDEO_TASKS.has(job.task)} />
    <div className="xn-cu-problem__acts">
      {stopped && <Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} onClick={() => { void act.run("start", () => api.engine("start")); }}>{l("启动 ComfyUI", "Start ComfyUI")}</Button>}
      {problem.code === "out_of_memory" && <Button kind="main" icon={<Shrink size={14} aria-hidden="true" />} busy={act.busy === "lighter"} onClick={() => again({ lighter: true })}>{l("缩小一号再画", "Draw a smaller version")}</Button>}
      {problem.code === "missing_model" && problem.value && <Button kind="main" icon={<Download size={14} aria-hidden="true" />} onClick={() => { if (file) getModels({ files: [file.id] }); else remember({ view: "models" }); }}>{l("去下载模型", "Get the model")}</Button>}
      {(problem.code === "missing_node" || problem.code === "missing_package") && problem.classType && <Button kind="main" icon={<PackagePlus size={14} aria-hidden="true" />} onClick={() => findPacks([problem.classType!])}>{l("查它属于哪个扩展", "Find its extension")}</Button>}
      {!stopped && status.engine.state === "running" && <Button icon={<RotateCcw size={14} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => again({})}>{l("原样再试一次", "Try again")}</Button>}
      {status.canThink && status.engine.state === "running" && !["engine_stopped", "forgotten"].includes(problem.code) && <Button icon={<Sparkles size={14} aria-hidden="true" />} busy={think.busy} onClick={fix}>{l("让文本模型修", "Let the text model fix it")}</Button>}
      <Button kind="quiet" icon={<BookOpen size={14} aria-hidden="true" />} onClick={() => remember({ view: "learn", lesson: "troubles" })}>{l("排错教程", "Troubleshooting")}</Button>
    </div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {!think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {think.thought?.state === "done" && <p role="status">{l("改好的工作流已经放在创作页的工作流里，看过再画。", "The repaired workflow is in place on the Create page; look it over before drawing.")}</p>}
    {think.thought && <ThoughtPanel key={think.thought.id} thought={think.thought} compact />}
    {problem.raw && <details><summary>{l("ComfyUI 的原话", "What ComfyUI said")}{problem.classType ? ` · ${problem.classType}` : ""}</summary><pre>{problem.raw}</pre></details>}
  </div>;
}

/** Everything that keeps a workflow from running, grouped by what solves it. */
export function ProblemList({ problems, graph, hints = [], slot }: { problems: readonly Problem[]; graph: Graph | null; hints?: { name: string; folder: string; url: string }[]; /** Where the text model may be asked to repair it. */ slot?: "fix" }) {
  const { l, pick, locale } = useTr(), { status, models, getModels, findPacks } = useStudio(), think = useThinking(status, slot ?? "none"), [open, setOpen] = useState(false);
  const missing = problems.filter((row) => row.code === "missing_model"), nodes = [...new Set(problems.filter((row) => row.code === "missing_node").map((row) => row.classType ?? ""))].filter(Boolean), rest = problems.filter((row) => !["missing_model", "missing_node"].includes(row.code));
  const names = [...new Set(missing.map((row) => baseName(row.value ?? "")))], own = Object.values(models?.files ?? {}).filter((file) => names.includes(file.name) && !file.there), other = hints.filter((hint) => names.includes(hint.name) && !own.some((file) => file.name === hint.name)), known = own.length + other.length;
  const shown = open ? rest : rest.slice(0, 4);
  if (!problems.length) return null;
  return <div className="xn-cu-problems" role="status">
    {names.length > 0 && <Notice tone="warn" action={known > 0 ? <Button kind="main" icon={<Download size={14} aria-hidden="true" />} onClick={() => getModels({ files: own.map((file) => file.id), hints: other })}>{l("下载", "Download")}</Button> : undefined}>
      <strong>{l(`缺 ${names.length} 个模型文件`, names.length === 1 ? "1 model file is missing" : `${names.length} model files are missing`)}</strong>
      <span>{names.join(l("、", ", "))}{known < names.length ? l("。没有下载地址的，请自己下载后放进对应的模型文件夹", ". Where no address is known, download it yourself and put it in the matching model folder") : ""}</span>
    </Notice>}
    {nodes.length > 0 && <Notice tone="warn" action={<Button icon={<PackagePlus size={14} aria-hidden="true" />} onClick={() => findPacks(nodes)}>{l("查来源", "Find them")}</Button>}>
      <strong>{l(`缺 ${nodes.length} 种节点`, nodes.length === 1 ? "1 node type is missing" : `${nodes.length} node types are missing`)}</strong><span>{nodes.slice(0, 6).join(l("、", ", "))}{nodes.length > 6 ? " …" : ""}</span>
    </Notice>}
    {shown.map((row, index) => <Notice key={`${row.code}${row.nodeId ?? ""}${row.input ?? ""}${index}`} tone="error">{row.nodeId ? <code>#{row.nodeId}</code> : null} {pick(row.text)}</Notice>)}
    {rest.length > 4 && <Button kind="quiet" onClick={() => setOpen(!open)}>{open ? l("收起", "Show fewer") : l(`还有 ${rest.length - 4} 个`, `${rest.length - 4} more`)}</Button>}
    {graph && slot && status.canThink && (rest.length > 0 || nodes.length > 0) && <Button icon={<Sparkles size={14} aria-hidden="true" />} busy={think.busy} onClick={() => { void think.start("repair", l("修工作流", "Repair the workflow"), { graph, language: locale }); }}>{l("让文本模型修", "Let the text model fix it")}</Button>}
    {slot && !think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {slot && think.busy && think.thought && <ThoughtPanel thought={think.thought} compact />}
  </div>;
}
