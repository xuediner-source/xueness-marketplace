/** Under the canvas, for a run that was or is being drawn: the result with what to do next, or one stage as it went. */
import type { ReactNode } from "react";
import { ArrowUpRight, Clapperboard, Dices, Download, Eraser, Pencil, RotateCcw, ScanSearch, SlidersHorizontal, Star, ZoomIn } from "lucide-react";
import { outputUrl, type Job, type Part } from "./api";
import { Pop, PopItem } from "./BoardHead";
import { isActive, lorasOf, type Shot, type State } from "./stations";
import type { Setting, Stage } from "./flowApi";
import { costWords, keyName, passName, stageMeaning } from "./flowWords";
import { duration, useTr } from "./i18n";
import { inputName } from "./nodeWords";
import { Thumb, useJobActions } from "./pieces";
import { openReverse } from "./ReverseDialog";
import { remember, useStudio } from "./studio";
import { Button, IconButton, Notice } from "./ui";
import { Verdict } from "./Verdict";
import { STATE_WORDS } from "./words";

/** Pictures that belong together, to choose from. */
function Set({ label, children }: { label: string; children: ReactNode }) { return <div className="xn-cu-dock__set" role="group" aria-label={label}><small>{label}</small>{children}</div>; }

/** What to do with a result, in one row. What it was drawn with is told by the picture itself, once it is opened. */
export function ResultDock({ job, parts, index, onIndex, mates, brief = false }: { /** Its settings are changed from what stands above it. */ brief?: boolean; job: Job; parts: readonly Part[]; index: number; onIndex(index: number): void; /** Drawn from the same click. */ mates: readonly Job[] }) {
  const { l, pick } = useTr(), { act, goOn, again, favourite, reuse } = useJobActions(job), at = Math.min(index, Math.max(0, job.outputs.length - 1)), output = job.outputs[at], still = output?.media === "image", done = job.state === "done", ended = !isActive(job), seed = job.params?.seed ?? parts.flatMap((part) => part.flow?.stages ?? []).flatMap((stage) => stage.settings).find((row) => row.key === "seed" && Number(row.value) > 0)?.value;
  if (!ended) return null;
  return <section className="xn-cu-result" aria-label={l("这一次画的", "This run")}>
    {job.outputs.length > 1 && <Set label={l("这一批的结果", "Results of this run")}>{job.outputs.map((row, item) => <button key={row.filename} type="button" aria-pressed={item === at} aria-label={l(`第 ${item + 1} 个`, `Number ${item + 1}`)} onClick={() => onIndex(item)}>{row.media === "image" ? <Thumb job={job.id} index={item} /> : <Clapperboard size={16} aria-hidden="true" />}</button>)}</Set>}
    {mates.length > 1 && <Set label={l(`一起画的 ${mates.length} 份`, `${mates.length} drawn together`)}>{mates.map((mate, item) => <button key={mate.id} type="button" aria-pressed={mate.id === job.id} data-state={mate.state} aria-label={l(`第 ${item + 1} 份，${pick(STATE_WORDS[mate.state])}`, `Number ${item + 1}, ${pick(STATE_WORDS[mate.state])}`)} onClick={() => remember({ shown: mate.id, board: "run", stage: null })}>{mate.outputs[0]?.media === "image" ? <Thumb job={mate.id} /> : mate.outputs[0]?.media === "video" ? <Clapperboard size={16} aria-hidden="true" /> : <span className="xn-ph-formula" aria-hidden="true">{mate.state === "running" ? "σ" : isActive(mate) ? "…" : "∅"}</span>}</button>)}</Set>}
    {done && output && (still || output.media === "video") && <Verdict key={job.id} job={job} index={at} output={output} />}
    <div className="xn-cu-result__row">
      {done ? <Button kind="quiet" icon={<Dices size={15} aria-hidden="true" />} busy={act.busy === "seed"} title={seed !== undefined ? l(`这一张的种子是 ${seed}`, `The seed of this one is ${seed}`) : undefined} onClick={() => again({ newSeed: true })}>{l("换个种子再来", "Another one")}</Button> : !job.problem && <Button kind="quiet" icon={<RotateCcw size={15} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => again({})}>{l("重新画", "Draw it after all")}</Button>}
      {!brief && <Button kind="quiet" icon={<Pencil size={15} aria-hidden="true" />} busy={act.busy === "workflow"} onClick={reuse}>{l("改设置再画", "Change settings")}</Button>}
      {done && still && output && <Pop up label={l("拿它接着做", "Go on with it")} face={<><ArrowUpRight size={15} aria-hidden="true" /><span>{l("拿它接着做", "Go on with it")}</span></>}>{(close) => { const go = (work: () => void) => (): void => { close(); work(); }; return <ul>
        <PopItem icon={<ArrowUpRight size={15} aria-hidden="true" />} onClick={go(() => goOn(at, "edit"))}>{l("改这张", "Edit this")}</PopItem>
        <PopItem icon={<Eraser size={15} aria-hidden="true" />} onClick={go(() => goOn(at, "inpaint"))}>{l("局部重画", "Repaint a part")}</PopItem>
        <PopItem icon={<ZoomIn size={15} aria-hidden="true" />} onClick={go(() => goOn(at, "upscale"))}>{l("放大", "Upscale")}</PopItem>
        <PopItem icon={<Clapperboard size={15} aria-hidden="true" />} onClick={go(() => goOn(at, "i2v"))}>{l("让它动起来", "Animate")}</PopItem>
        <PopItem icon={<ScanSearch size={15} aria-hidden="true" />} onClick={go(() => openReverse({ url: outputUrl(job.id, at), name: output.filename }, null))}>{l("反推提示词", "Get its prompt")}</PopItem>
      </ul>; }}</Pop>}
      {done && output?.media === "video" && <Button kind="quiet" icon={<ZoomIn size={15} aria-hidden="true" />} busy={act.busy === "use-vupscale"} onClick={() => goOn(at, "vupscale")}>{l("放大视频", "Upscale the video")}</Button>}
      {done && <span aria-hidden="true" />}
      {done && <IconButton label={job.favourite ? l("取消收藏", "Remove from favourites") : l("收藏", "Add to favourites")} aria-pressed={job.favourite} onClick={favourite}><Star size={16} aria-hidden="true" fill={job.favourite ? "currentColor" : "none"} /></IconButton>}
      {done && output && <a className="xn-cu-icon" href={outputUrl(job.id, at)} download={output.filename} aria-label={l("保存到电脑", "Save")} title={l("保存到电脑", "Save")}><Download size={16} aria-hidden="true" /></a>}
    </div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </section>;
}

const file = (path: string): string => path.replace(/^.*[\\/]/u, "").replace(/\.\w+$/u, "");
/** One stage of a run, with the numbers it was drawn with. Nothing here can be changed; the button leads to where it can. */
export function StageRecord({ stage, title, trail, part, state, shot, onEdit }: { /** The small steps of the open picture, in place of a heading. */ trail: ReactNode; stage: Stage; title: string; part: Part | undefined; state: State; shot: Shot | null; onEdit(): void }) {
  const { l, pick, locale } = useTr(), { status } = useStudio(), job = part?.job, actions = useJobActions(job ?? ({ id: "" } as Job)), spent = job?.spent?.[stage.id], main = stage.kind === "sample", kept = main && shot?.from === "kept" && stage.pass, words = stage.settings.filter((row) => row.key === "prompt" || row.key === "negative"), rest = stage.settings.filter((row) => !words.includes(row) && row.key !== "file" && !(row.key === "strength" && stage.kind === "load")), strength = (node: string): Setting["value"] | undefined => part?.flow?.stages.flatMap((row) => row.settings).find((row) => row.key === "strength" && row.node === node)?.value, cost = costWords(stage, status.machine.vram, l);
  return <section className="xn-cu-dock" aria-label={title}>
    <header><div>{trail}<h3>{title}{main && stage.name && <em>{stage.name}</em>}</h3><p>{stageMeaning(stage, l)}</p></div>{part && !isActive(part.job) && <Button icon={<SlidersHorizontal size={14} aria-hidden="true" />} busy={actions.act.busy === "workflow"} onClick={onEdit}>{l("改这一段", "Change this stage")}</Button>}</header>
    {words.map((row) => <div key={`${row.node}${row.input}`} className="xn-cu-dock__words"><small>{keyName(row.key, pick)}</small><p>{String(row.value) || "—"}</p></div>)}
    <dl className="xn-cu-dock__facts">
      {spent !== undefined && <div><dt>{l("用时", "Time")}</dt><dd>{duration(spent)}</dd></div>}
      {state === "same" && <div><dt>{l("这一次", "This time")}</dt><dd>{l("没改过，直接沿用上次的", "unchanged, taken over from before")}</dd></div>}
      {stage.size && <div><dt>{l("大小", "Size")}</dt><dd>{stage.size.width}×{stage.size.height}</dd></div>}
      {rest.filter((row) => !["width", "height"].includes(row.key) && !(["denoise", "batch"].includes(row.key) && row.value === 1)).map((row) => <div key={`${row.node}${row.input}`}><dt>{["strength", "amount", "method"].includes(row.key) ? inputName(row.input, locale) : keyName(row.key, pick)}</dt><dd>{typeof row.value === "number" ? Math.round(row.value * 1000) / 1000 : String(row.value)}</dd></div>)}
      {(main ? lorasOf(stage) : []).map((row) => <div key={`${row.node}${row.file}`}><dt>LoRA</dt><dd title={row.file}>{file(row.file)}{strength(row.node) !== undefined && ` · λ ${strength(row.node)}`}</dd></div>)}
      {["load", "resize"].includes(stage.kind) && stage.models.map((row) => <div key={`${row.node}${row.input}`}><dt>{row.folder}</dt><dd title={row.file}>{file(row.file)}</dd></div>)}
    </dl>
    {main && cost && <p className="xn-cu-hint">{cost}</p>}
    {kept && job && <div className="xn-cu-dock__acts"><div role="group" aria-label={l(`${passName(stage.pass!, l)}这张也能接着用`, `The picture of the ${passName(stage.pass!, l).toLowerCase()} can be used as well`)}>
      <Button icon={<ArrowUpRight size={14} aria-hidden="true" />} busy={actions.act.busy === "look-edit"} onClick={() => actions.goOnFrom(stage.pass!, "edit")}>{l("更喜欢这张？拿去改", "Like this one better? Edit it")}</Button>
      <Button icon={<ZoomIn size={14} aria-hidden="true" />} busy={actions.act.busy === "look-upscale"} onClick={() => actions.goOnFrom(stage.pass!, "upscale")}>{l("放大这张", "Upscale it")}</Button>
      <Button icon={<Clapperboard size={14} aria-hidden="true" />} busy={actions.act.busy === "look-i2v"} onClick={() => actions.goOnFrom(stage.pass!, "i2v")}>{l("让这张动起来", "Animate it")}</Button></div></div>}
    {actions.act.error && <Notice tone="error" onClose={actions.act.clear}>{actions.act.error}</Notice>}
  </section>;
}
