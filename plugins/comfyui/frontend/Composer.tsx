/** One box, a few settings, one button. */
import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, LayoutTemplate, ScanSearch, SlidersHorizontal, Sparkles, Square, Workflow } from "lucide-react";
import { api, isNumberSpec, type Plan, type Refusal, type Task } from "./api";
import { exampleFor } from "./examples";
import { gigabytes, useTr } from "./i18n";
import { ProblemList } from "./Problems";
import type { LoraUse } from "./loraApi";
import { LoraChip, usableLoras, useLoraRecords, usesOf } from "./LoraRack";
import { ReverseDialog } from "./ReverseDialog";
import { SettingsDrawer } from "./SettingsDrawer";
import { SourcePictures } from "./SourcePictures";
import { fitSentence, roleOf, ROLES, scoreWords } from "./modelWords";
import { currentMemory, remember, showModels, useMemory, useRecipe, useStudio } from "./studio";
import { Button, Notice, useAction } from "./ui";
import { NO_PROMPT, shapeOf, SHAPES, sides, TASK_WORDS } from "./words";

const TASKS: readonly Task[] = ["t2i", "edit", "i2i", "inpaint", "upscale", "t2v", "i2v", "vupscale"];

/** Queue what a plan or the form says. `loras`: the ones that fit the model in force; the others stay listed but sit this one out. */
export async function submitDraft(plan: Plan | null, recipe: string, loras?: LoraUse[]): Promise<void> {
  const now = currentMemory(), runs = now.runs;
  const { jobs } = plan ? await api.submit({ ...(plan.changes?.diff.added.length || plan.changes?.diff.changed.length ? { graph: plan.graph, task: plan.task } : { recipe: plan.recipe }), params: plan.params, title: plan.title, request: now.request, runs })
    : await api.submit({ recipe, params: { ...now.params, ...(loras ? { loras } : {}), prompt: now.request }, request: now.request, runs });
  // The plan has done its part; its prompt and settings stay with the job.
  remember({ shown: jobs[0]!.id, plan: null });
}

function Menu({ label, value, children }: { label: string; value: ReactNode; children(close: () => void): ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null), close = (): void => { if (ref.current) ref.current.open = false; };
  return <details ref={ref} className="xn-cu-menu" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) close(); }} onKeyDown={(event) => { if (event.key === "Escape" && ref.current?.open) { event.stopPropagation(); close(); ref.current.querySelector("summary")?.focus(); } }}>
    <summary aria-label={label}>{value}<ChevronDown size={13} aria-hidden="true" /></summary><div>{children(close)}</div>
  </details>;
}

export function Composer({ onThinking }: { onThinking(value: boolean): void }) {
  const { l, pick, locale } = useTr(), { status, models, getModels, browseTemplates } = useStudio(), memory = useMemory(), { recipe, task, recipes } = useRecipe(), act = useAction(), box = useId(), [refused, setRefused] = useState<Refusal | null>(null), [reversing, setReversing] = useState(false);
  const { params } = memory, set = (patch: Partial<typeof params>): void => remember((now) => ({ params: { ...now.params, ...patch } }));
  const width = params.width ?? recipe?.defaults.width ?? 1024, height = params.height ?? recipe?.defaults.height ?? 1024, seconds = params.seconds ?? recipe?.defaults.seconds ?? 5, shape = shapeOf(width, height);
  // The menu holds the picks, what is here and the choice in force; all others are one click away.
  const advice = task === "custom" ? undefined : models?.advice[task], place = (id: string): number => { const at = ROLES.findIndex((role) => role.id === roleOf(advice, id)); return at < 0 ? ROLES.length : at; }, offered = recipes.filter((row) => row.ready || row.id === memory.recipe || roleOf(advice, row.id)).sort((a, b) => place(a.id) - place(b.id));
  const ready = status.engine.state === "running", speechless = NO_PROMPT.has(task), pictures = recipe?.pictures, wantsPicture = (pictures?.min ?? 0) > (params.images?.length ?? 0), lacks = !speechless && !memory.request.trim() ? "words" : wantsPicture ? "picture" : recipe?.takes.mask && !params.mask ? "mask" : recipe?.takes.video && !params.video ? "video" : null;
  const found = useLoraRecords(), loras = usableLoras(recipe, usesOf(params), found.records);
  const missing = recipe && !recipe.ready && !(recipe.takes.checkpoint && params.checkpoint) ? recipe.missing : [];

  const draw = async (plan: Plan | null): Promise<void> => {
    if (!recipe) return;
    setRefused(null);
    await act.run("draw", async () => { try { await submitDraft(plan, recipe.id, loras); } catch (cause) { if ((cause as Refusal).payload?.problems) { setRefused(cause as Refusal); return; } throw cause; } });
  };
  const think = async (): Promise<void> => {
    setRefused(null); onThinking(true); remember({ plan: null });
    try {
      const now = currentMemory(), plan = await act.run("think", (signal) => api.plan({ request: now.request, task: now.task, recipe: now.recipe, params: { ...now.params, loras }, language: locale }, signal));
      if (!plan) return;
      remember({ plan });
      if (!status.settings.reviewPlan && !plan.problems.length && !plan.missing.length) await draw(plan);
    } finally { onThinking(false); }
  };
  const go = (): void => { if (act.busy || !ready || lacks) return; if (missing.length) { getModels({ files: missing }); return; } void (status.canThink && !speechless ? think() : draw(null)); };
  const why = !ready ? l("先让 ComfyUI 运行起来", "Get ComfyUI running first") : lacks === "words" ? l("先写一句你想要什么", "Say what you want first") : lacks === "picture" ? l("先放一张图片进来", "Add a picture first") : lacks === "mask" ? l("先涂出要重画的地方", "Paint the part to redraw first") : lacks === "video" ? l("先放一段视频进来", "Add a video first") : null;

  return <section className="xn-cu-composer" aria-label={l("创作", "Create")}>
    <div className="xn-cu-composer__body">
    <div className="xn-cu-tasks" role="group" aria-label={l("要做什么", "What to make")}>
      <button type="button" aria-pressed={memory.task === null} title={l("看你写了什么、放了什么图来决定", "Decided by what you write and add")} onClick={() => remember({ task: null, recipe: null })}>{l("自动", "Auto")}</button>
      {TASKS.map((id) => <button key={id} type="button" aria-pressed={memory.task === id} title={pick(TASK_WORDS[id].hint)} onClick={() => remember({ task: id, recipe: null, plan: null })}>{pick(TASK_WORDS[id].name)}</button>)}
    </div>
    <SourcePictures recipe={recipe} task={task} />
    {!speechless && <textarea id={box} className="xn-cu-prompt" rows={3} value={memory.request} aria-label={l("想要什么", "What you want")} placeholder={pick(exampleFor(task))}
      onChange={(event) => remember({ request: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); go(); } }} />}
    {!speechless && <Button kind="quiet" className="xn-cu-reverse-open" icon={<ScanSearch size={14} aria-hidden="true" />} title={l("放一张图，得到能画出类似图片的提示词", "Give a picture and get a prompt that makes a similar one")} onClick={() => setReversing(true)}>{l("从图片反推", "Prompt from a picture")}</Button>}
    <div className="xn-cu-quick">
      {recipe?.params.width && <Menu label={l("画面形状", "Shape")} value={<><i className="xn-cu-shape" style={{ aspectRatio: `${width} / ${height}` }} aria-hidden="true" />{shape ?? `${width}×${height}`}</>}>{(close) => <ul className="xn-cu-shapes">{SHAPES.map((row) => { const size = sides(row.ratio, recipe.defaults.width * recipe.defaults.height, recipe.multiple); return <li key={row.id}><button type="button" aria-pressed={shape === row.id} onClick={() => { set(size); close(); }}><i className="xn-cu-shape" style={{ aspectRatio: String(row.ratio) }} aria-hidden="true" /><span>{pick(row.name)}</span><small>{row.id} · {size.width}×{size.height}</small></button></li>; })}</ul>}</Menu>}
      {isNumberSpec(recipe?.params.seconds) && <Menu label={l("时长", "Length")} value={l(`${seconds} 秒`, `${seconds} s`)}>{(close) => <ul>{[...new Set([2, 3, 5, 8, 10, 15].filter((value) => isNumberSpec(recipe!.params.seconds) && value <= recipe!.params.seconds.max))].map((value) => <li key={value}><button type="button" aria-pressed={seconds === value} onClick={() => { set({ seconds: value }); close(); }}>{l(`${value} 秒`, `${value} seconds`)}</button></li>)}</ul>}</Menu>}
      <Menu label={l("做几份", "How many")} value={l(`${memory.runs} 份`, `×${memory.runs}`)}>{(close) => <ul>{[1, 2, 4, 8].map((value) => <li key={value}><button type="button" aria-pressed={memory.runs === value} onClick={() => { remember({ runs: value }); close(); }}>{l(`${value} 份${value > 1 ? "，每份种子不同" : ""}`, value > 1 ? `${value}, each with its own seed` : "One")}</button></li>)}</ul>}</Menu>
      {recipe && <Menu label={l("模型", "Model")} value={<>{models?.families.find((row) => row.id === recipe.family)?.name ?? recipe.family}{memory.recipe === null && <small>{l("自动", "auto")}</small>}</>}>{(close) => <ul className="xn-cu-recipes">
        <li><button type="button" aria-pressed={memory.recipe === null} onClick={() => { remember({ recipe: null }); close(); }}><span>{l("自动挑最合适的", "Choose the best fit")}</span><small>{l("先看已经下载的，再看显卡", "Downloaded ones first, then what suits the card")}</small></button></li>
        {offered.map((row) => { const role = ROLES.find((item) => item.id === roleOf(advice, row.id)); return <li key={row.id}><button type="button" aria-pressed={memory.recipe === row.id} onClick={() => { remember({ recipe: row.id, plan: null }); close(); }}><span>{role && <i className="xn-ph-formula" aria-hidden="true">{role.mark}</i>}{models?.families.find((item) => item.id === row.family)?.name}{role && <em>{pick(role.name)}</em>}</span><small data-fit={row.fit}>{[row.ready ? l("已下载", "Downloaded") : l(`下载 ${gigabytes(row.missingBytes)}`, `${gigabytes(row.missingBytes)} to get`), scoreWords(row, l)].join(" · ")}</small>{models && <small>{fitSentence(row, models.machine, l)}</small>}</button></li>; })}
        <li><button type="button" onClick={() => { close(); showModels(task, memory.recipe); }}><span>{l(`看全部 ${recipes.length} 个`, `See all ${recipes.length}`)} →</span><small>{l("比较分数、速度、显存和许可证", "Compare scores, speed, memory and licences")}</small></button></li></ul>}</Menu>}
      <LoraChip />
      <span className="xn-cu-quick__gap" />
      <Button kind="quiet" aria-expanded={memory.settings} aria-pressed={memory.settings} icon={<SlidersHorizontal size={14} aria-hidden="true" />} onClick={() => remember({ settings: !memory.settings })}>{l("更多设置", "More settings")}</Button>
      <Button kind="quiet" aria-pressed={memory.flow} icon={<Workflow size={14} aria-hidden="true" />} onClick={() => remember({ flow: !memory.flow })}>{l("工作流", "Workflow")}</Button>
      <Button kind="quiet" icon={<LayoutTemplate size={14} aria-hidden="true" />} disabled={!ready} onClick={browseTemplates}>{l("官方模板", "Templates")}</Button>
    </div>
    {memory.settings && <SettingsDrawer />}
    </div>
    <footer className="xn-cu-composer__foot">
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {refused?.payload?.problems && <ProblemList problems={refused.payload.problems} graph={null} />}
    <div className="xn-cu-go">
      <p id={`${box}-why`}>{why ?? (missing.length ? l("还差模型文件，会先给你看来源和大小", "Model files are missing; their source and size are shown first") : status.canThink && !speechless ? l("先由文本模型写成提示词和工作流", "A text model turns this into a prompt and a workflow first") : l("会照你写的原样画", "Drawn exactly as written"))}</p>
      {act.busy === "think" ? <Button icon={<Square size={12} aria-hidden="true" />} onClick={() => { act.stop(); onThinking(false); }}>{l("停下", "Stop")}</Button>
        : <>{status.canThink && !speechless && <Button disabled={!ready || !!lacks || missing.length > 0} busy={act.busy === "draw"} title={l("不经过文本模型，照原文画", "Skip the text model and draw the text as it is")} onClick={() => void draw(null)}>{l("照原文画", "Draw as written")}</Button>}
          <Button kind="main" disabled={!ready || !!lacks} busy={act.busy === "draw" && !status.canThink} aria-describedby={`${box}-why`} title={l("Ctrl + Enter", "Ctrl + Enter")} icon={missing.length ? <Download size={15} aria-hidden="true" /> : status.canThink && !speechless ? <Sparkles size={15} aria-hidden="true" /> : undefined} onClick={go}>{missing.length ? l("下载模型", "Get the model") : status.canThink && !speechless ? l("构思", "Plan it") : l("开始画", "Draw")}</Button></>}
    </div>
    </footer>
    {reversing && <ReverseDialog onClose={() => setReversing(false)} />}
  </section>;
}
