/** One box, a few settings, one button. What it runs is always the workflow shown beside it. */
import { useId, useRef, type ReactNode } from "react";
import { ChevronDown, Download, LoaderCircle, RotateCcw, ScanSearch, SlidersHorizontal, Sparkles, Square } from "lucide-react";
import { isNumberSpec, type Task } from "./api";
import { changeOwn, toForm } from "./bench";
import { useDraw } from "./drawing";
import { exampleFor } from "./examples";
import { flowApi } from "./flowApi";
import { gigabytes, useTr } from "./i18n";
import { ProblemList } from "./Problems";
import { LoraChip } from "./LoraRack";
import { openReverse } from "./ReverseDialog";
import { SettingsDrawer } from "./SettingsDrawer";
import { SourcePictures } from "./SourcePictures";
import { fitSentence, roleOf, ROLES, scoreWords } from "./modelWords";
import { remember, showFlows, showModels, useStudio } from "./studio";
import { thoughtIn } from "./thoughts";
import { Button, Notice } from "./ui";
import { shapeOf, SHAPES, sides, TASK_WORDS } from "./words";

const TASKS: readonly Task[] = ["t2i", "edit", "i2i", "inpaint", "upscale", "t2v", "i2v", "vupscale"];

function Menu({ label, value, children }: { label: string; value: ReactNode; children(close: () => void): ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null), close = (): void => { if (ref.current) ref.current.open = false; };
  return <details ref={ref} className="xn-cu-menu" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) close(); }} onKeyDown={(event) => { if (event.key === "Escape" && ref.current?.open) { event.stopPropagation(); close(); ref.current.querySelector("summary")?.focus(); } }}>
    <summary aria-label={label}>{value}<ChevronDown size={13} aria-hidden="true" /></summary><div>{children(close)}</div>
  </details>;
}

export function Composer() {
  const { l, pick } = useTr(), { status, models } = useStudio(), { memory, workflow, recipe, task, recipes, width, height, pictures: slots, clips, speechless, shapes, act, think, refused, blocked, smart, draw, go, say, able, name } = useDraw(), box = useId(), reverse = thoughtIn(status, "reverse");
  const { params } = memory, set = (patch: Partial<typeof params>): void => remember((now) => ({ params: { ...now.params, ...patch } }));
  const seconds = params.seconds ?? recipe?.defaults.seconds ?? 5, shape = width && height ? shapeOf(width, height) : null;
  // The menu holds the picks, what is here and the choice in force; all others are one click away.
  const advice = task === "custom" ? undefined : models?.advice[task], place = (id: string): number => { const at = ROLES.findIndex((role) => role.id === roleOf(advice, id)); return at < 0 ? ROLES.length : at; }, offered = recipes.filter((row) => row.ready || row.id === memory.recipe || roleOf(advice, row.id)).sort((a, b) => place(a.id) - place(b.id));
  const resize = (size: { width: number; height: number }): void => {
    if (!workflow) { set(size); return; }
    void act.run("size", async (signal) => { const { diff: _diff, ...seen } = await flowApi.change({ graph: workflow.graph, change: { op: "size", ...size }, params, task: workflow.task }, signal); if (!signal.aborted) changeOwn(seen.graph, seen); });
  };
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
      {!workflow && <Button kind="quiet" icon={<Sparkles size={14} aria-hidden="true" />} onClick={() => showFlows(task)}>{l("挑个工作流", "Choose a workflow")}</Button>}
    </div>
    {!workflow && memory.settings && <SettingsDrawer />}
    </div>
    <footer className="xn-cu-composer__foot">
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {!think.busy && think.error && <Notice tone="error" onClose={think.clear}>{think.error}</Notice>}
    {refused?.payload?.problems && <ProblemList problems={refused.payload.problems} graph={null} slot="fix" />}
    <div className="xn-cu-go">
      <p id={`${box}-why`}>{say}</p>
      {think.busy ? <Button icon={<Square size={12} aria-hidden="true" />} onClick={think.stop}>{l("停下", "Stop")}</Button>
        : <>{smart && <Button disabled={!able || blocked} busy={act.busy === "draw"} title={l("不经过文本模型，照原文画", "Skip the text model and draw the text as it is")} onClick={() => void draw()}>{l("照原文画", "Draw as written")}</Button>}
          <Button kind="main" disabled={!able} busy={act.busy === "draw" && !status.canThink} aria-describedby={`${box}-why`} title={l("Ctrl + Enter", "Ctrl + Enter")} icon={blocked ? <Download size={15} aria-hidden="true" /> : smart ? <Sparkles size={15} aria-hidden="true" /> : undefined} onClick={go}>{name}</Button></>}
    </div>
    </footer>
  </section>;
}
