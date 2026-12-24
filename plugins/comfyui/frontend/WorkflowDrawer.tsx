/** The workflow behind a picture: look at it, change it by hand or with a sentence, open and save files, run it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDown, FolderOpen, LayoutTemplate, ListTree, Play, Plus, Redo2, Send, Undo2, Workflow } from "lucide-react";
import { api, type Diff, type Field, type Graph, type NodeSpec, type Opened, type Problem, type Refusal } from "./api";
import { GraphCanvas } from "./GraphCanvas";
import { useTr } from "./i18n";
import { FileValue, NodeFinder } from "./NodeFinder";
import { NodeInspector } from "./NodeInspector";
import { inputName, named, nodeTitle } from "./nodeWords";
import { ProblemList } from "./Problems";
import { currentMemory, remember, showWorkflow, useMemory, useRecipe, useStudio } from "./studio";
import { Button, IconButton, Notice, NumberInput, useAction } from "./ui";
import { NO_WORDS, readWorkflowFile, saveText, withoutStandIn } from "./workflowFile";

const known = new Map<string, NodeSpec>();
/** Definitions of the nodes in use, asked for once each. */
export function useSpecs(graph: Graph | null): ReadonlyMap<string, NodeSpec> {
  const names = useMemo(() => [...new Set(Object.values(graph ?? {}).map((node) => node.class_type))].sort(), [graph]), key = names.join(), [, redraw] = useState(0), { status } = useStudio(), size = status.engine.nodes;
  useEffect(() => {
    if (size === null) return;
    let live = true;
    void Promise.all(names.filter((name) => !known.has(name)).map(async (name) => { const { nodes } = await api.nodes(name); const found = nodes.find((row) => row.name === name); if (found) known.set(name, found); })).then(() => { if (live) redraw((now) => now + 1); }, () => undefined);
    return () => { live = false; };
  }, [key, size]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for `names`
  return known;
}
export const forgetSpecs = (): void => known.clear();
export const openInDrawer = (opened: Opened): void => showWorkflow({ graph: opened.graph, title: opened.title, recipe: null, fields: opened.fields, problems: opened.problems, download: opened.download, request: "" });

export function WorkflowDrawer() {
  const { l, locale } = useTr(), { status, browseTemplates } = useStudio(), memory = useMemory(), { recipe } = useRecipe(), { workflow } = memory, act = useAction(), specs = useSpecs(workflow?.graph ?? null), [chosen, setChosen] = useState<string | null>(null), [words, setWords] = useState(""), [adding, setAdding] = useState(false), [list, setList] = useState(false), [future, setFuture] = useState<Graph[]>([]), file = useRef<HTMLInputElement>(null);
  const on = status.engine.state === "running", running = status.jobs.find((job) => job.state === "running"), live = running && workflow?.jobs?.includes(running.id) ? running.progress?.nodeId ?? null : null;

  // Without a workflow of its own the drawer shows what the form would run right now.
  const draft = JSON.stringify([recipe?.id, memory.params, memory.request]);
  useEffect(() => {
    if (workflow || !on || !recipe) return;
    const timer = setTimeout(() => { api.preview({ recipe: recipe.id, params: { ...currentMemory().params, prompt: currentMemory().request || NO_WORDS, images: currentMemory().params.images?.length ? currentMemory().params.images! : recipe.pictures ? ["picture.png"] : [], mask: currentMemory().params.mask || "mask.png", video: currentMemory().params.video || "video.mp4" } }).then((found) => setForm(found), () => setForm(null)); }, 250);
    return () => clearTimeout(timer);
  }, [draft, on, workflow === null]); // eslint-disable-line react-hooks/exhaustive-deps -- `draft` stands for the form
  const [form, setForm] = useState<{ graph: Graph; problems: Problem[]; fields: Field[] } | null>(null), formSpecs = useSpecs(workflow ? null : form?.graph ?? null);

  const check = useRef(0);
  const change = useCallback((graph: Graph, diff: Diff | null = null, more: { past?: Graph[]; problems?: Problem[]; fields?: Field[]; request?: string; note?: string } = {}): void => {
    const now = currentMemory().workflow;
    if (!now) return;
    const mine = check.current += 1;
    remember({ workflow: { ...now, graph, diff, recipe: null, past: more.past ?? [...now.past, now.graph].slice(-40), problems: more.problems ?? now.problems, fields: more.fields ?? now.fields, request: more.request ?? now.request, note: more.note ?? "", jobs: [] } });
    if (!more.past) setFuture([]);
    if (more.problems) return;
    setTimeout(() => { if (mine === check.current) api.preview({ graph }).then((found) => { const latest = currentMemory().workflow; if (mine === check.current && latest) remember({ workflow: { ...latest, problems: found.problems, fields: found.fields } }); }, () => undefined); }, 350);
  }, []);
  const undo = (): void => { if (!workflow?.past.length) return; setFuture([workflow.graph, ...future]); change(workflow.past.at(-1)!, null, { past: workflow.past.slice(0, -1) }); };
  const redo = (): void => { const [next, ...rest] = future; if (!next || !workflow) return; setFuture(rest); change(next, null, { past: [...workflow.past, workflow.graph] }); };
  const remove = (id: string): void => { const { [id]: _gone, ...rest } = workflow!.graph; setChosen(null); change(Object.fromEntries(Object.entries(rest).map(([key, node]) => [key, { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).filter(([, value]) => !(Array.isArray(value) && value[0] === id))) }]))); };
  const add = (spec: NodeSpec): void => { known.set(spec.name, spec); const id = String(Math.max(0, ...Object.keys(workflow!.graph).map((key) => Number.parseInt(key, 10) || 0)) + 1); setAdding(false); change({ ...workflow!.graph, [id]: { class_type: spec.name, inputs: Object.fromEntries(spec.inputs.filter((input) => input.default !== undefined && input.default !== null && !input.dynamic).map((input) => [input.name, input.default])) } }, { added: [id], removed: [], changed: [] }); setChosen(id); };
  const ask = (): void => { void act.run("ask", async (signal) => { const next = await api.edit({ graph: workflow!.graph, instruction: words, language: locale }, signal); change(next.graph, next.diff, { problems: next.problems, fields: next.fields, request: [workflow!.request, words.trim()].filter(Boolean).join(l("；", "; ")).slice(0, 2000), note: next.summary }); setWords(""); }); };
  const run = (): void => { void act.run("run", async () => { try { const { jobs } = await api.submit({ graph: workflow!.graph, title: workflow!.title, request: workflow!.request, runs: memory.runs }), now = currentMemory().workflow; remember({ shown: jobs[0]!.id, ...(now ? { workflow: { ...now, jobs: jobs.map((job) => job.id) } } : {}) }); } catch (cause) { const found = (cause as Refusal).payload?.problems; if (!found) throw cause; remember({ workflow: { ...currentMemory().workflow!, problems: found } }); } }); };
  const open = (picked: File): void => { void act.run("open", async () => { openInDrawer(await api.open(await readWorkflowFile(picked), picked.name.replace(/\.\w+$/u, ""))); setChosen(null); }); };
  const input = <input ref={file} type="file" hidden accept=".json,application/json,image/png,image/webp" onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; if (picked) open(picked); }} />;
  const openers = <><Button icon={<FolderOpen size={14} aria-hidden="true" />} disabled={!on} busy={act.busy === "open"} onClick={() => file.current?.click()}>{l("打开文件", "Open a file")}</Button><Button icon={<LayoutTemplate size={14} aria-hidden="true" />} disabled={!on} onClick={browseTemplates}>{l("官方模板", "Templates")}</Button></>;
  const problem = act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>;

  if (!workflow) return <div className="xn-cu-flow">{input}
    <p className="xn-cu-hint">{l("这是现在的设置会运行的工作流。要动手改，先复制一份；也可以打开自己的工作流文件，或者 ComfyUI 做的图片（里面带着工作流）。", "This is the workflow your current settings would run. Copy it to change it, or open a workflow file of your own, or a picture made with ComfyUI (it carries its workflow).")}</p>
    <div className="xn-cu-flow__bar">{form && recipe && <Button kind="main" icon={<Workflow size={14} aria-hidden="true" />} onClick={() => showWorkflow({ graph: withoutStandIn(form.graph), title: memory.request.slice(0, 40) || recipe.title[locale], recipe: recipe.id, fields: form.fields.map((field) => field.value === NO_WORDS ? { ...field, value: "" } : field), problems: form.problems, download: [], request: memory.request })}>{l("复制一份来改", "Copy and change")}</Button>}{openers}</div>
    {problem}{!on ? <Notice>{l("ComfyUI 运行起来以后，这里会显示节点图。", "The node graph appears here once ComfyUI is running.")}</Notice> : form && <GraphCanvas graph={form.graph} specs={formSpecs} problems={[]} diff={null} chosen={null} active={null} onChoose={() => undefined} />}
  </div>;

  return <div className="xn-cu-flow">{input}
    <div className="xn-cu-flow__bar"><input className="xn-cu-flow__title" aria-label={l("工作流名称", "Workflow name")} value={workflow.title} onChange={(event) => remember({ workflow: { ...workflow, title: event.target.value.slice(0, 80) } })} />
      <IconButton label={l("撤销", "Undo")} disabled={!workflow.past.length} onClick={undo}><Undo2 size={15} aria-hidden="true" /></IconButton><IconButton label={l("重做", "Redo")} disabled={!future.length} onClick={redo}><Redo2 size={15} aria-hidden="true" /></IconButton>
      <IconButton label={l("加一个节点", "Add a node")} onClick={() => setAdding(true)}><Plus size={15} aria-hidden="true" /></IconButton><IconButton label={l("用列表看", "Show as a list")} aria-pressed={list} onClick={() => setList(!list)}><ListTree size={15} aria-hidden="true" /></IconButton>
      <IconButton label={l("存成文件（ComfyUI 可以直接打开）", "Save as a file (ComfyUI opens it)")} onClick={() => saveText(`${workflow.title || "workflow"}.json`, JSON.stringify(workflow.graph, null, 2))}><FileDown size={15} aria-hidden="true" /></IconButton></div>
    {workflow.diff && workflow.note && <Notice tone="ok" onClose={() => remember({ workflow: { ...workflow, diff: null } })}>{workflow.note}</Notice>}
    {list ? <ol className="xn-cu-nodelist">{Object.entries(workflow.graph).map(([id, node]) => <li key={id}><button type="button" aria-pressed={chosen === id} onClick={() => setChosen(id)}><span>{nodeTitle(workflow.graph, id, specs, locale)}</span><code>{node.class_type}</code></button></li>)}</ol>
      : <GraphCanvas graph={workflow.graph} specs={specs} problems={workflow.problems} diff={workflow.diff} chosen={chosen} active={live} onChoose={setChosen} />}
    <ProblemList problems={workflow.problems} graph={workflow.graph} hints={workflow.download} onFixed={(next) => change(next.graph, next.diff, { problems: next.problems, fields: next.fields, note: next.summary })} />
    {status.canThink && <form className="xn-cu-flow__ask" onSubmit={(event) => { event.preventDefault(); if (words.trim() && !act.busy) ask(); }}><input value={words} aria-label={l("用一句话改工作流", "Change the workflow with a sentence")} placeholder={l("用一句话改，例如：最后放大两倍再保存", "Change it with a sentence, such as: enlarge twice before saving")} onChange={(event) => setWords(event.target.value)} /><Button type="submit" icon={<Send size={14} aria-hidden="true" />} busy={act.busy === "ask"} disabled={!words.trim() || !on}>{l("改", "Change")}</Button></form>}
    {problem}
    {chosen && workflow.graph[chosen] ? <NodeInspector graph={workflow.graph} id={chosen} specs={specs} problems={workflow.problems} onChange={(next) => change(next)} onRemove={remove} />
      : workflow.fields.length > 0 && <fieldset className="xn-cu-fields"><legend>{l("常改的几项", "What is usually changed")}</legend>{workflow.fields.slice(0, 12).map((field) => { const id = `xn-cu-field-${field.node}-${field.input}`, set = (value: unknown): void => change({ ...workflow.graph, [field.node]: { ...workflow.graph[field.node]!, inputs: { ...workflow.graph[field.node]!.inputs, [field.input]: value } } }), value = workflow.graph[field.node]?.inputs[field.input]; return <div key={id} data-wide={typeof field.value !== "number" || undefined}><label htmlFor={id}>{named(field.title, locale)} · {inputName(field.input, locale)}</label>{field.kind === "picture" || field.kind === "video" ? <FileValue id={id} value={String(value ?? "")} video={field.kind === "video"} onChange={set} /> : typeof field.value === "number" ? <NumberInput id={id} value={Number(value)} {...(field.min !== undefined ? { min: field.min } : {})} {...(field.max !== undefined ? { max: field.max } : {})} onChange={set} /> : <textarea id={id} rows={field.multiline ? 3 : 1} value={String(value ?? "")} onChange={(event) => set(event.target.value)} />}</div>; })}</fieldset>}
    <div className="xn-cu-flow__run"><Button kind="main" icon={<Play size={14} aria-hidden="true" />} disabled={!on || workflow.problems.length > 0} busy={act.busy === "run"} onClick={run}>{l("运行这个工作流", "Run this workflow")}</Button>{openers}<Button kind="quiet" onClick={() => { setChosen(null); remember({ workflow: null }); }}>{l("关掉它", "Close it")}</Button></div>
    {adding && <NodeFinder onClose={() => setAdding(false)} onPick={add} />}
  </div>;
}
