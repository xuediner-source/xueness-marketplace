/** One box, a few settings, one button. What it runs is always the workflow shown beside it. */
import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, LoaderCircle, RotateCcw, ScanSearch, SlidersHorizontal, Sparkles, Square, Workflow } from "lucide-react";
import { api, isNumberSpec, type Plan, type Refusal, type Task } from "./api";
import { changeOwn, toForm } from "./bench";
import { exampleFor } from "./examples";
import { flowApi } from "./flowApi";
import { gigabytes, useTr } from "./i18n";
import { ProblemList } from "./Problems";
import type { LoraUse } from "./loraApi";
import { LoraChip, usableLoras, useLoraRecords, usesOf } from "./LoraRack";
import { openReverse } from "./ReverseDialog";
import { SettingsDrawer } from "./SettingsDrawer";
import { SourcePictures } from "./SourcePictures";
import { fitSentence, roleOf, ROLES, scoreWords } from "./modelWords";
import { currentMemory, remember, showFlows, showModels, useMemory, useRecipe, useStudio } from "./studio";
import { thoughtApi, thoughtIn, useThinking } from "./thoughts";
import { Button, Notice, useAction } from "./ui";
import { NO_PROMPT, shapeOf, SHAPES, sides, TASK_WORDS } from "./words";

const TASKS: readonly Task[] = ["t2i", "edit", "i2i", "inpaint", "upscale", "t2v", "i2v", "vupscale"];

/** Queue what a plan, the user's own workflow or the form says. A plan and an own workflow go as the graph that is shown. `loras`: the ones that fit the model in force. */
export async function submitDraft(plan: Plan | null, recipe: string | null, loras?: LoraUse[]): Promise<void> {
  const now = currentMemory(), { runs, request, workflow, params } = now;
  const { jobs } = plan ? await api.submit({ graph: plan.graph, recipe: plan.recipe, task: plan.task, params: plan.params, title: plan.title, request, runs })
    : workflow ? await api.submit({ graph: workflow.graph, task: workflow.task, title: workflow.title, request, runs, words: { fresh: !workflow.keepSeed } })
    : await api.submit({ recipe, params: { ...params, ...(loras ? { loras } : {}), prompt: request }, request, runs });
  // The plan has done its part; its prompt and settings stay with the job, and its thinking with the service.
  if (now.planned) void thoughtApi.settle(now.planned).catch(() => undefined);
  remember({ shown: jobs[0]!.id, plan: null, planned: null });
}

function Menu({ label, value, children }: { label: string; value: ReactNode; children(close: () => void): ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null), close = (): void => { if (ref.current) ref.current.open = false; };
  return <details ref={ref} className="xn-cu-menu" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) close(); }} onKeyDown={(event) => { if (event.key === "Escape" && ref.current?.open) { event.stopPropagation(); close(); ref.current.querySelector("summary")?.focus(); } }}>
    <summary aria-label={label}>{value}<ChevronDown size={13} aria-hidden="true" /></summary><div>{children(close)}</div>
  </details>;
}

/** What the form shows and needs: the recipe's settings, or what the user's own workflow leaves open. */
function useForNow() {
  const memory = useMemory(), { recipe, task, recipes } = useRecipe(), { workflow, params } = memory, places = workflow?.flow.places, size = workflow?.flow.stages.find((stage) => stage.kind === "sample")?.size ?? null;
  const pictures = places?.pictures.filter((row) => !row.video).length ?? 0, clips = places?.pictures.some((row) => row.video) ?? false;
  const width = workflow ? size?.width ?? 0 : params.width ?? recipe?.defaults.width ?? 1024, height = workflow ? size?.height ?? 0 : params.height ?? recipe?.defaults.height ?? 1024;
  return { memory, workflow, recipe, task, recipes, width, height, pictures, clips, speechless: workflow ? places!.prompt.length === 0 : NO_PROMPT.has(task), shapes: workflow ? places!.width.length > 0 && !!size : !!recipe?.params.width };
}

export function Composer() {
  const { l, pick, locale } = useTr(), { status, models, getModels } = useStudio(), { memory, workflow, recipe, task, recipes, width, height, pictures: slots, clips, speechless, shapes } = useForNow(), act = useAction(), box = useId(), [refused, setRefused] = useState<Refusal | null>(null), think = useThinking(status, "plan"), reverse = thoughtIn(status, "reverse");
  const { params } = memory, set = (patch: Partial<typeof params>): void => remember((now) => ({ params: { ...now.params, ...patch } }));
  const seconds = params.seconds ?? recipe?.defaults.seconds ?? 5, shape = width && height ? shapeOf(width, height) : null;
  // The menu holds the picks, what is here and the choice in force; all others are one click away.
  const advice = task === "custom" ? undefined : models?.advice[task], place = (id: string): number => { const at = ROLES.findIndex((role) => role.id === roleOf(advice, id)); return at < 0 ? ROLES.length : at; }, offered = recipes.filter((row) => row.ready || row.id === memory.recipe || roleOf(advice, row.id)).sort((a, b) => place(a.id) - place(b.id));
  const ready = status.engine.state === "running", given = params.images?.length ?? 0, wantsPicture = workflow ? slots > given && !workflow.flow.places.pictures.some((row) => /^xueness\//u.test(String(workflow.graph[row.node]?.inputs[row.input] ?? ""))) : (recipe?.pictures?.min ?? 0) > given;
  const lacks = !speechless && !memory.request.trim() ? "words" : wantsPicture ? "picture" : !workflow && recipe?.takes.mask && !params.mask ? "mask" : (workflow ? clips && !params.video && !workflow.flow.places.pictures.some((row) => row.video && /^xueness\//u.test(String(workflow.graph[row.node]?.inputs[row.input] ?? ""))) : recipe?.takes.video && !params.video) ? "video" : null;
  const found = useLoraRecords(), loras = usableLoras(recipe, usesOf(params), found.records), gone = [...new Set((workflow?.problems ?? []).filter((row) => row.code === "missing_model").map((row) => String(row.value).split(/[\\/]/u).at(-1)!))];
  const missing = workflow ? Object.values(models?.files ?? {}).filter((file) => gone.includes(file.name) && !file.there).map((file) => file.id) : recipe && !recipe.ready && !(recipe.takes.checkpoint && params.checkpoint) ? recipe.missing : [], broken = workflow ? workflow.problems.filter((row) => !["missing_model", "need_file"].includes(row.code)).length : 0, blocked = gone.length > 0 || missing.length > 0;
  const smart = status.canThink && !speechless;

  const draw = async (): Promise<void> => {
    if (!workflow && !recipe) return;
    setRefused(null);
    await act.run("draw", async () => { try { await submitDraft(null, recipe?.id ?? null, loras); } catch (cause) { if ((cause as Refusal).payload?.problems) { setRefused(cause as Refusal); return; } throw cause; } });
  };
  const plan = (): void => {
    setRefused(null); act.clear(); remember({ plan: null, planned: null });
    const now = currentMemory();
    void think.start("plan", now.request.trim().slice(0, 80), { request: now.request, task: now.workflow?.task ?? now.task, recipe: now.recipe, params: { ...now.params, loras }, runs: now.runs, language: locale, ...(now.workflow ? { graph: now.workflow.graph, workflow: now.workflow.title, keepSeed: now.workflow.keepSeed } : {}) });
  };
  const fetchFiles = (): void => { if (missing.length || workflow?.download.length) getModels({ files: missing, hints: (workflow?.download ?? []).filter((hint) => gone.includes(hint.name) && !missing.some((id) => models?.files[id]?.name === hint.name)) }); };
  const go = (): void => { if (act.busy || think.busy || !ready || lacks || broken) return; if (blocked) { fetchFiles(); return; } if (smart) plan(); else void draw(); };
  const resize = (size: { width: number; height: number }): void => {
    if (!workflow) { set(size); return; }
    void act.run("size", async (signal) => { const { diff: _diff, ...seen } = await flowApi.change({ graph: workflow.graph, change: { op: "size", ...size }, params, task: workflow.task }, signal); if (!signal.aborted) changeOwn(seen.graph, seen); });
  };
  const why = !ready ? l("先让 ComfyUI 运行起来", "Get ComfyUI running first") : lacks === "words" ? l("先写一句你想要什么", "Say what you want first") : lacks === "picture" ? l("先放一张图片进来", "Add a picture first") : lacks === "mask" ? l("先涂出要重画的地方", "Paint the part to redraw first") : lacks === "video" ? l("先放一段视频进来", "Add a video first") : broken ? l("工作流还有问题，看右边红色的地方", "The workflow still has a problem; see the red marks beside it") : null;
  const grid = recipe?.multiple ?? 16, area = workflow ? width * height : (recipe?.defaults.width ?? 1024) * (recipe?.defaults.height ?? 1024);

  return <section className="xn-cu-composer" aria-label={l("创作", "Create")}>
    <div className="xn-cu-composer__body">
    {workflow ? <div className="xn-cu-inforce"><i className="xn-ph-formula" aria-hidden="true">σ</i><p><small>{l("按这个工作流画", "Drawn with this workflow")}</small><strong>{workflow.title || (workflow.base?.title ? workflow.base.title : l("改过的工作流", "A changed workflow"))}</strong></p>
      <div><Button icon={<Sparkles size={13} aria-hidden="true" />} onClick={() => showFlows(workflow.task)}>{l("换一个", "Another one")}</Button><Button kind="quiet" icon={<RotateCcw size={13} aria-hidden="true" />} onClick={() => toForm()}>{l("回到自动", "Automatic")}</Button></div></div>
      : <div className="xn-cu-tasks" role="group" aria-label={l("要做什么", "What to make")}>
        <button type="button" aria-pressed={memory.task === null} title={l("看你写了什么、放了什么图来决定", "Decided by what you write and add")} onClick={() => remember({ task: null, recipe: null })}>{l("自动", "Auto")}</button>
        {TASKS.map((id) => <button key={id} type="button" aria-pressed={memory.task === id} title={pick(TASK_WORDS[id].hint)} onClick={() => remember({ task: id, recipe: null, plan: null })}>{pick(TASK_WORDS[id].name)}</button>)}
      </div>}
    {(!workflow || slots > 0 || clips) && <SourcePictures recipe={workflow ? null : recipe} task={task} {...(workflow ? { slots: { pictures: slots, video: clips } } : {})} />}
    {!speechless && <textarea id={box} className="xn-cu-prompt" rows={3} value={memory.request} aria-label={l("想要什么", "What you want")} placeholder={pick(exampleFor(task))}
      onChange={(event) => remember({ request: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); go(); } }} />}
    {!speechless && <Button kind="quiet" className="xn-cu-reverse-open" icon={reverse?.state === "running" ? <LoaderCircle size={14} className="xn-cu-spin" aria-hidden="true" /> : <ScanSearch size={14} aria-hidden="true" />} title={l("放一张图，得到能画出类似图片的提示词", "Give a picture and get a prompt that makes a similar one")} onClick={() => openReverse(null, reverse)}>{reverse?.state === "running" ? l("正在看图，点开看进度", "Reading the picture; open it") : reverse?.open && reverse.state === "done" ? l("图片反推好了，点开看", "The picture is read; open it") : l("从图片反推", "Prompt from a picture")}</Button>}
    <div className="xn-cu-quick">
      {shapes && <Menu label={l("画面形状", "Shape")} value={<>{act.busy === "size" ? <LoaderCircle size={12} className="xn-cu-spin" aria-hidden="true" /> : <i className="xn-cu-shape" style={{ aspectRatio: `${width} / ${height}` }} aria-hidden="true" />}{shape ?? `${width}×${height}`}</>}>{(close) => <ul className="xn-cu-shapes">{SHAPES.map((row) => { const size = sides(row.ratio, area, grid); return <li key={row.id}><button type="button" aria-pressed={shape === row.id} onClick={() => { resize(size); close(); }}><i className="xn-cu-shape" style={{ aspectRatio: String(row.ratio) }} aria-hidden="true" /><span>{pick(row.name)}</span><small>{row.id} · {size.width}×{size.height}</small></button></li>; })}</ul>}</Menu>}
      {!workflow && isNumberSpec(recipe?.params.seconds) && <Menu label={l("时长", "Length")} value={l(`${seconds} 秒`, `${seconds} s`)}>{(close) => <ul>{[...new Set([2, 3, 5, 8, 10, 15].filter((value) => isNumberSpec(recipe!.params.seconds) && value <= recipe!.params.seconds.max))].map((value) => <li key={value}><button type="button" aria-pressed={seconds === value} onClick={() => { set({ seconds: value }); close(); }}>{l(`${value} 秒`, `${value} seconds`)}</button></li>)}</ul>}</Menu>}
      <Menu label={l("做几份", "How many")} value={l(`${memory.runs} 份`, `×${memory.runs}`)}>{(close) => <ul>{[1, 2, 4, 8].map((value) => <li key={value}><button type="button" aria-pressed={memory.runs === value} onClick={() => { remember({ runs: value }); close(); }}>{l(`${value} 份${value > 1 ? "，每份种子不同" : ""}`, value > 1 ? `${value}, each with its own seed` : "One")}</button></li>)}</ul>}</Menu>
      {!workflow && recipe && <Menu label={l("模型", "Model")} value={<>{models?.families.find((row) => row.id === recipe.family)?.name ?? recipe.family}{memory.recipe === null && <small>{l("自动", "auto")}</small>}</>}>{(close) => <ul className="xn-cu-recipes">
        <li><button type="button" aria-pressed={memory.recipe === null} onClick={() => { remember({ recipe: null }); close(); }}><span>{l("自动挑最合适的", "Choose the best fit")}</span><small>{l("先看已经下载的，再看显卡", "Downloaded ones first, then what suits the card")}</small></button></li>
        {offered.map((row) => { const role = ROLES.find((item) => item.id === roleOf(advice, row.id)); return <li key={row.id}><button type="button" aria-pressed={memory.recipe === row.id} onClick={() => { remember({ recipe: row.id, plan: null }); close(); }}><span>{role && <i className="xn-ph-formula" aria-hidden="true">{role.mark}</i>}{models?.families.find((item) => item.id === row.family)?.name}{role && <em>{pick(role.name)}</em>}</span><small data-fit={row.fit}>{[row.ready ? l("已下载", "Downloaded") : l(`下载 ${gigabytes(row.missingBytes)}`, `${gigabytes(row.missingBytes)} to get`), scoreWords(row, l)].join(" · ")}</small>{models && <small>{fitSentence(row, models.machine, l)}</small>}</button></li>; })}
        <li><button type="button" onClick={() => { close(); showModels(task, memory.recipe); }}><span>{l(`看全部 ${recipes.length} 个`, `See all ${recipes.length}`)} →</span><small>{l("比较分数、速度、显存和许可证", "Compare scores, speed, memory and licences")}</small></button></li></ul>}</Menu>}
      {!workflow && <LoraChip />}
      <span className="xn-cu-quick__gap" />
      {!workflow && <Button kind="quiet" aria-expanded={memory.settings} aria-pressed={memory.settings} icon={<SlidersHorizontal size={14} aria-hidden="true" />} onClick={() => remember({ settings: !memory.settings })}>{l("更多设置", "More settings")}</Button>}
      {!memory.flow && <Button kind="quiet" icon={<Workflow size={14} aria-hidden="true" />} onClick={() => remember({ flow: true })}>{l("显示工作流", "Show the workflow")}</Button>}
      {!workflow && <Button kind="quiet" icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => showFlows(task)}>{l("挑个工作流", "Choose a workflow")}</Button>}
    </div>
    {!workflow && memory.settings && <SettingsDrawer />}
    </div>
    <footer className="xn-cu-composer__foot">
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {!think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {refused?.payload?.problems && <ProblemList problems={refused.payload.problems} graph={null} slot="fix" />}
    <div className="xn-cu-go">
      <p id={`${box}-why`}>{why ?? (blocked ? missing.length || workflow?.download.length ? l("还差模型文件，会先给你看来源和大小", "Model files are missing; their source and size are shown first") : l("还差模型文件，没有下载地址，要自己放进文件夹", "Model files are missing and no address is known; put them into the folder yourself") : smart ? workflow ? l("文本模型只写提示词，工作流照你选的", "The text model writes the prompt; the workflow stays yours") : l("先由文本模型写成提示词和工作流", "A text model turns this into a prompt and a workflow first") : workflow ? l("照这个工作流画", "Drawn with this workflow") : l("会照你写的原样画", "Drawn exactly as written"))}</p>
      {think.busy ? <Button icon={<Square size={12} aria-hidden="true" />} onClick={think.stop}>{l("停下", "Stop")}</Button>
        : <>{smart && <Button disabled={!ready || !!lacks || blocked || broken > 0} busy={act.busy === "draw"} title={l("不经过文本模型，照原文画", "Skip the text model and draw the text as it is")} onClick={() => void draw()}>{l("照原文画", "Draw as written")}</Button>}
          <Button kind="main" disabled={!ready || !!lacks || broken > 0} busy={act.busy === "draw" && !status.canThink} aria-describedby={`${box}-why`} title={l("Ctrl + Enter", "Ctrl + Enter")} icon={blocked ? <Download size={15} aria-hidden="true" /> : smart ? <Sparkles size={15} aria-hidden="true" /> : undefined} onClick={go}>{blocked ? l("下载模型", "Get the model") : smart ? l("构思", "Plan it") : l("开始画", "Draw")}</Button></>}
    </div>
    </footer>
  </section>;
}
