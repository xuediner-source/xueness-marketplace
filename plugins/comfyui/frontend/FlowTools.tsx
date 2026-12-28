/** Ways to get another workflow or change this one: a file, a sentence, back to how it was. */
import { useEffect, useRef, useState } from "react";
import { ChevronRight, FolderOpen, GitCompareArrows, LayoutTemplate, RotateCcw, Send } from "lucide-react";
import { api, type Task } from "./api";
import { openWorkflow, type Bench } from "./bench";
import { flowApi, type Difference } from "./flowApi";
import { differenceWords } from "./flowWords";
import { useTr } from "./i18n";
import { currentMemory, showFlows, useMemory, useStudio } from "./studio";
import { ThoughtPanel } from "./ThoughtPanel";
import { useThinking } from "./thoughts";
import { Button, Notice, useAction } from "./ui";
import { readWorkflowFile } from "./workflowFile";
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
export function AskChange({ bench }: { bench: Bench }) {
  const { l, locale } = useTr(), { status } = useStudio(), { workflow } = useMemory(), think = useThinking(status, "edit"), changed = bench.from === "own" && !!workflow?.note, [words, setWords] = useState(""), on = status.engine.state === "running";
  const ask = (): void => { if (!words.trim() || think.busy || !bench.graph) return; void think.start("edit", words.trim(), { graph: bench.graph, instruction: words.trim(), language: locale }).then((id) => { if (id) setWords(""); }); };
  if (!status.canThink) return null;
  return <div className="xn-cu-askflow">
    {think.busy ? think.thought && <ThoughtPanel thought={think.thought} compact />
      : <form className="xn-cu-flow__ask" onSubmit={(event) => { event.preventDefault(); ask(); }}><input value={words} aria-label={l("用一句话改工作流", "Change the workflow with a sentence")} placeholder={l("用一句话改工作流，例如：最后放大两倍再保存", "Change the workflow with a sentence, such as: enlarge twice before saving")} onChange={(event) => setWords(event.target.value)} /><Button type="submit" icon={<Send size={14} aria-hidden="true" />} disabled={!words.trim() || !on || !bench.graph}>{l("改", "Change")}</Button></form>}
    {!think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {!think.busy && think.thought && (think.thought.state === "stopped" ? think.thought.open : think.thought.state === "done" && changed) && <ThoughtPanel key={think.thought.id} thought={think.thought} compact />}
  </div>;
}

/** What is different from the workflow this one was made from. */
export function Differences() {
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

export function MoreFlows({ task }: { task: Task }) {
  const { l } = useTr(), { status, browseTemplates } = useStudio();
  return <div className="xn-cu-flow__run"><Button kind="quiet" icon={<LayoutTemplate size={14} aria-hidden="true" />} disabled={status.engine.state !== "running"} onClick={browseTemplates}>{l("官方模板", "Templates")}</Button><OpenFile kind="quiet" /><Button kind="quiet" onClick={() => showFlows(task)}>{l("更多工作流", "More workflows")}<ChevronRight size={13} aria-hidden="true" /></Button></div>;
}
