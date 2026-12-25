/** The dark plate in the middle: the drawing in progress, the result, or what went wrong. */
import { useEffect, useState } from "react";
import { ArrowUpRight, Clapperboard, Dices, Download, Eraser, Maximize2, Pencil, Repeat2, RotateCcw, ScanSearch, Star, Workflow, X, ZoomIn } from "lucide-react";
import { api, inputUrl, outputUrl, previewUrl, type Job, type Output, type Task } from "./api";
import { DiffusionFigure, Schedule } from "./DiffusionFigure";
import { duration, useTr } from "./i18n";
import { ProblemCard } from "./Problems";
import { ReverseDialog, type ReverseSource } from "./ReverseDialog";
import { remember, showWorkflow, useMemory, useStudio } from "./studio";
import { Button, Dialog, IconButton, Notice, useAction } from "./ui";
import { STATE_WORDS, TASK_WORDS } from "./words";

/** Overall progress: finished nodes, with the steps of the current one counted in. Sampling is most of the wait. */
export function progressOf(job: Job): number {
  const at = job.progress;
  if (!at || job.state !== "running") return 0;
  if (at.max > 1) return Math.min(0.98, 0.04 + 0.9 * (at.value / at.max));
  return Math.min(0.98, at.totalNodes ? at.doneNodes / at.totalNodes : 0) * (at.doneNodes > at.totalNodes / 2 ? 1 : 0.08);
}

/** Time to go, from the steps already done; silent until there is something to go by. */
function useEta(job: Job): string | null {
  const [seen, setSeen] = useState<{ node: string | null; value: number; at: number } | null>(null), at = job.progress;
  useEffect(() => { if (at && at.max > 1) setSeen((now) => now && now.node === at.nodeId ? now : { node: at.nodeId, value: at.value, at: Date.now() }); }, [at?.nodeId, at?.max]);
  if (!at || !seen || at.max <= 1 || seen.node !== at.nodeId || at.value - seen.value < 2) return null;
  return duration(((Date.now() - seen.at) / (at.value - seen.value)) * (at.max - at.value));
}

export function Media({ job, index, output, full = false }: { job: string; index: number; output: Output; full?: boolean }) {
  const { l } = useTr(), { status } = useStudio(), on = status.engine.state === "running", url = outputUrl(job, index), [source, setSource] = useState<string | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (output.media === "image") return;
    // Video is fetched whole: the player can then jump anywhere in it.
    const abort = new AbortController();
    let made: string | null = null;
    fetch(url, { signal: abort.signal, credentials: "same-origin" }).then(async (response) => { if (!response.ok) throw new Error(String(response.status)); made = URL.createObjectURL(await response.blob()); setSource(made); }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => { abort.abort(); if (made) URL.revokeObjectURL(made); };
  }, [url, output.media, on]);
  if (failed) return <p className="xn-cu-gone">{on ? l("结果文件读不到了，可能被移动或删除。用同样的设置可以再画一次。", "The result cannot be read; it may have been moved or deleted. The same settings can draw it again.") : l("ComfyUI 运行起来以后就能看到。", "It shows once ComfyUI is running.")}</p>;
  if (output.media === "image") return <img src={url} alt={output.filename} data-full={full || undefined} draggable onError={() => setFailed(true)} />;
  if (output.media === "video") return source ? <video src={source} controls loop autoPlay muted playsInline aria-label={output.filename} /> : <p className="xn-cu-gone">{l("正在读取视频…", "Loading the video…")}</p>;
  if (output.media === "audio") return source ? <audio src={source} controls aria-label={output.filename} /> : null;
  return <a className="xn-cu-btn xn-cu-btn--plain" href={url} download={output.filename}>{output.filename}</a>;
}

/** A small picture of a result, or a sign when it cannot be read right now. */
export function Thumb({ job, index = 0 }: { job: string; index?: number }) {
  const { status } = useStudio(), on = status.engine.state === "running", [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [job, index, on]);
  return failed ? <span className="xn-ph-formula" aria-hidden="true">∅</span> : <img src={outputUrl(job, index)} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function Working({ job }: { job: Job }) {
  const { l, pick } = useTr(), { act, stop } = useJobActions(job), part = progressOf(job), eta = useEta(job), at = job.progress;
  const name = at?.classType ? at.classType.replace(/([a-z])([A-Z])/gu, "$1 $2") : null;
  return <>
    {job.previewAt ? <img className="xn-cu-stage__preview" src={previewUrl(job)} alt={l("画到一半的样子", "The picture so far")} style={{ "--blur": `${((1 - part) * 14).toFixed(1)}px` } as React.CSSProperties} /> : <DiffusionFigure name={job.params?.prompt ?? job.id} progress={part} height={360} />}
    <div className="xn-cu-stage__meter" role="status" aria-live="off">
      <Schedule value={at?.value ?? 0} max={at?.max ?? 0} progress={part} />
      <div>
        <strong>{job.state === "running" ? at && at.max > 1 ? l(`第 ${at.value} 步，共 ${at.max} 步`, `Step ${at.value} of ${at.max}`) : l("正在准备", "Getting ready") : job.position ? l(`排队中，前面还有 ${job.position} 个`, `Waiting, ${job.position} ahead`) : pick(STATE_WORDS[job.state])}</strong>
        <span>{[name, eta && l(`大约还要 ${eta}`, `about ${eta} left`)].filter(Boolean).join(" · ") || l("第一次用一个模型时，读入文件要多等一会儿", "The first run with a model takes longer, because its files are read")}</span>
      </div>
      <Button icon={<X size={14} aria-hidden="true" />} busy={act.busy === "cancel"} onClick={stop}>{l("取消", "Cancel")}</Button>
    </div>
  </>;
}

/** What can be done with a piece; the gallery uses the same actions. */
export function useJobActions(job: Job) {
  const act = useAction(), { l } = useTr();
  const goOn = (index: number, task: Task): void => { void act.run(`use-${task}`, async () => { const { name } = await api.use(job.id, index); remember({ view: "create", task, recipe: null, params: task === "vupscale" ? { video: name } : { images: [name] }, request: "", plan: null, flow: false }); }); };
  return {
    act, goOn,
    // The stage then goes on with what is drawn next.
    stop: () => { void act.run("cancel", async () => { await api.cancel(job.id); remember((now) => now.shown === job.id ? { shown: null } : {}); }); },
    again: (how: { newSeed?: boolean; lighter?: boolean }) => { void act.run(how.newSeed ? "seed" : how.lighter ? "lighter" : "again", async () => { const { jobs } = await api.again(job.id, how); remember({ view: "create", shown: jobs[0]!.id }); }); },
    favourite: () => { void act.run("favourite", () => api.keep(job.id, { favourite: !job.favourite })); },
    openWorkflow: () => { void act.run("workflow", async () => { const { job: whole } = await api.job(job.id), { fields, problems } = await api.preview({ graph: whole.graph }).catch(() => ({ fields: [], problems: [] })); showWorkflow({ graph: whole.graph, title: whole.title, recipe: whole.recipe, fields, problems, download: [], request: whole.request }); }); },
    /** Put the settings back into the form, to change something and draw again. */
    reuse: () => { if (job.params && job.recipe) { const { prompt, ...params } = job.params; remember({ view: "create", task: job.task, recipe: job.recipe, params, request: prompt, plan: null, settings: true }); } },
    name: job.title || l("未命名", "Untitled"),
  };
}

function Result({ job, onReverse }: { job: Job; onReverse(source: ReverseSource): void }) {
  const { l } = useTr(), { act, goOn, again, favourite, openWorkflow, reuse } = useJobActions(job), [index, setIndex] = useState(0), [large, setLarge] = useState(false), [before, setBefore] = useState(false);
  const output = job.outputs[Math.min(index, job.outputs.length - 1)]!, still = output.media === "image", source = job.params?.images[0], took = job.startedAt && job.finishedAt ? duration(job.finishedAt - job.startedAt) : null;
  useEffect(() => { setIndex(0); setBefore(false); }, [job.id]);
  const at = Math.min(index, job.outputs.length - 1);
  return <>
    <div className="xn-cu-stage__result" key={`${job.id}-${at}`}>{before && source ? <img src={inputUrl(source)} alt={l("原图", "Source picture")} /> : <Media job={job.id} index={at} output={output} />}</div>
    {job.outputs.length > 1 && <div className="xn-cu-stage__set" role="group" aria-label={l("这一批的结果", "Results of this run")}>{job.outputs.map((row, item) => <button key={row.filename} type="button" aria-pressed={item === at} aria-label={l(`第 ${item + 1} 个`, `Number ${item + 1}`)} onClick={() => setIndex(item)}>{row.media === "image" ? <Thumb job={job.id} index={item} /> : <Clapperboard size={16} aria-hidden="true" />}</button>)}</div>}
    <div className="xn-cu-stage__bar">
      <div className="xn-cu-stage__facts"><strong>{job.title}</strong><span>{[took, job.params && l(`种子 ${job.params.seed}`, `seed ${job.params.seed}`)].filter(Boolean).join(" · ")}</span></div>
      <div className="xn-cu-stage__acts">
        {source && still && <IconButton label={l("按住看原图", "Hold to see the source")} aria-pressed={before} onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)} onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") setBefore(true); }} onKeyUp={() => setBefore(false)}><Repeat2 size={16} aria-hidden="true" /></IconButton>}
        {still && <IconButton label={l("看大图", "View large")} onClick={() => setLarge(true)}><Maximize2 size={16} aria-hidden="true" /></IconButton>}
        <a className="xn-cu-icon" href={outputUrl(job.id, at)} download={output.filename} aria-label={l("保存到电脑", "Save")} title={l("保存到电脑", "Save")}><Download size={16} aria-hidden="true" /></a>
        <IconButton label={job.favourite ? l("取消收藏", "Remove from favourites") : l("收藏", "Add to favourites")} aria-pressed={job.favourite} onClick={favourite}><Star size={16} aria-hidden="true" fill={job.favourite ? "currentColor" : "none"} /></IconButton>
        <IconButton label={l("看它的工作流", "Show its workflow")} onClick={openWorkflow}><Workflow size={16} aria-hidden="true" /></IconButton>
      </div>
    </div>
    <div className="xn-cu-next" role="group" aria-label={l("接下来", "What next")}>
      <Button icon={<Dices size={14} aria-hidden="true" />} busy={act.busy === "seed"} onClick={() => again({ newSeed: true })}>{l("换个种子再来", "Another one")}</Button>
      {job.params && job.recipe && <Button icon={<Pencil size={14} aria-hidden="true" />} onClick={reuse}>{l("改设置再画", "Change settings")}</Button>}
      {still && <>
        <Button icon={<ArrowUpRight size={14} aria-hidden="true" />} busy={act.busy === "use-edit"} onClick={() => goOn(at, "edit")}>{l("改这张", "Edit this")}</Button>
        <Button icon={<Eraser size={14} aria-hidden="true" />} busy={act.busy === "use-inpaint"} onClick={() => goOn(at, "inpaint")}>{l("局部重画", "Repaint a part")}</Button>
        <Button icon={<ZoomIn size={14} aria-hidden="true" />} busy={act.busy === "use-upscale"} onClick={() => goOn(at, "upscale")}>{l("放大", "Upscale")}</Button>
        <Button icon={<Clapperboard size={14} aria-hidden="true" />} busy={act.busy === "use-i2v"} onClick={() => goOn(at, "i2v")}>{l("让它动起来", "Animate")}</Button>
        <Button icon={<ScanSearch size={14} aria-hidden="true" />} onClick={() => onReverse({ url: outputUrl(job.id, at), name: output.filename })}>{l("反推提示词", "Get its prompt")}</Button>
      </>}
      {output.media === "video" && <Button icon={<ZoomIn size={14} aria-hidden="true" />} busy={act.busy === "use-vupscale"} onClick={() => goOn(at, "vupscale")}>{l("放大视频", "Upscale the video")}</Button>}
    </div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {large && <Dialog wide title={job.title} onClose={() => setLarge(false)}><div className="xn-cu-large"><Media job={job.id} index={at} output={output} full /></div></Dialog>}
  </>;
}

/** Taken out of the queue or stopped half-way: nothing to look at, but it can be had again. */
function Cancelled({ job }: { job: Job }) {
  const { l, pick } = useTr(), { act, again, reuse } = useJobActions(job);
  return <div className="xn-cu-stage__idle xn-cu-stage__idle--alone"><strong>{pick(STATE_WORDS[job.state])}</strong><span>{job.title}</span>
    <div className="xn-cu-next"><Button icon={<RotateCcw size={14} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => again({})}>{l("重新画", "Draw it after all")}</Button>{job.params && job.recipe && <Button icon={<Pencil size={14} aria-hidden="true" />} onClick={reuse}>{l("改设置再画", "Change settings")}</Button>}</div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}</div>;
}

export function Stage({ thinking }: { thinking: boolean }) {
  const { l, pick } = useTr(), { status } = useStudio(), { shown, request, task } = useMemory(), [reversing, setReversing] = useState<ReverseSource | null>(null);
  const job = (shown ? status.jobs.find((row) => row.id === shown) : null) ?? status.jobs.find((row) => row.state === "running") ?? status.jobs[0] ?? null;
  const active = job && ["waiting", "queued", "running"].includes(job.state);
  if (thinking || !job || (!active && !job.outputs.length && !job.problem && job.state !== "cancelled")) return <section className="xn-cu-stage xn-ph-dark" aria-label={l("画面", "Stage")} data-idle={!thinking || undefined}>
    <DiffusionFigure name={request || "xueness"} progress={null} height={300} thinking={thinking} />
    <div className="xn-cu-stage__idle">{thinking ? <><strong>{l("文本模型正在想怎么画", "The text model is working out how to draw it")}</strong><span>{l("写提示词、选工作流、定尺寸", "Writing the prompt, choosing the workflow, setting the size")}</span></>
      : <><strong className="xn-ph-formula">dx = [ f − g² ∇log p<sub>t</sub>(x) ] dt + g dw̄</strong><span>{task ? pick(TASK_WORDS[task].hint) : l("噪点一步步退去，画面就留下来。先说一句你想要什么", "Noise fades step by step and a picture remains. Say what you want")}</span></>}</div>
  </section>;
  // The dialog stays outside the plate, whose dark buttons would vanish on it.
  return <><section className="xn-cu-stage xn-ph-dark" aria-label={l("画面", "Stage")} data-state={job.state}>
    {active ? <Working job={job} /> : job.state === "done" ? <Result job={job} onReverse={setReversing} />
      : job.problem ? <ProblemCard problem={job.problem} job={job} /> : <Cancelled job={job} />}
  </section>{reversing && <ReverseDialog source={reversing} onClose={() => setReversing(null)} />}</>;
}
