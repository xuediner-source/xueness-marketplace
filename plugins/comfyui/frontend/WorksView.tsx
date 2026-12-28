/** The gallery: everything that was made, with search and favourites, and every picture a piece went through. */
import { useEffect, useState } from "react";
import { Clapperboard, Layers2, Pencil, RotateCcw, ScanSearch, Star, Trash2, Workflow } from "lucide-react";
import { EmptyState } from "@xueness/host";
import { api, lookUrl, outputUrl, type Job, type Part, type Task } from "./api";
import { shotOf, stationsOf } from "./stations";
import { stationTitle } from "./stationWords";
import { duration, useTr } from "./i18n";
import { loraName, useLoraRecords, usesOf } from "./LoraRack";
import { Media, Small, Thumb, useJobActions } from "./pieces";
import { ProblemCard } from "./Problems";
import { openReverse } from "./ReverseDialog";
import { remember, useStudio } from "./studio";
import { Button, Dialog, Notice, useAction, useLoad } from "./ui";
import { PARAM_WORDS, STATE_WORDS, TASK_WORDS } from "./words";

/** The pictures a piece went through, the first one first; the last is the result. */
function useCourse(job: Job): { title: string; name: string; url: string; time: string }[] {
  const { l } = useTr(), { data } = useLoad((signal) => api.job(job.id, signal), [job.id]), parts: Part[] = data?.run ?? [], stations = stationsOf(parts.map((part) => part.flow));
  const rows = stations.filter((row) => row.kind !== "words").flatMap((station) => { const shot = shotOf(station, parts), ms = station.stage ? parts[station.part]?.job.spent?.[station.stage.id] : undefined; return shot?.media === "image" ? [{ title: stationTitle(station, stations, l), name: station.kind === "sample" ? station.stage?.name ?? "" : "", url: shot.url, time: ms !== undefined ? duration(ms) : "" }] : []; });
  return rows.length > 1 ? rows : [];
}

function Detail({ job, onClose, onChanged }: { job: Job; onClose(): void; onChanged(): void }) {
  const still = job.outputs.findIndex((output) => output.media === "image");
  const { l, pick, locale } = useTr(), { act, again, reuse, openWorkflow, favourite } = useJobActions(job), [title, setTitle] = useState(job.title), [sure, setSure] = useState(false), remove = useAction(), { records } = useLoraRecords(), course = useCourse(job), [at, setAt] = useState<number | null>(null);
  const rename = (): void => { if (title.trim() && title !== job.title) void act.run("name", async () => { await api.keep(job.id, { title }); onChanged(); }); }, earlier = at !== null && at < course.length - 1 ? course[at]! : null;
  const facts = job.params ? (["seed", "width", "height", "steps", "cfg", "denoise", "seconds", "scale", "sampler", "scheduler", "checkpoint"] as const).flatMap((key) => { const value = job.params![key]; return value === "" || !PARAM_WORDS[key] ? [] : [[pick(PARAM_WORDS[key]!.name), String(value)] as const]; }) : [];
  return <Dialog wide title={job.title || l("未命名", "Untitled")} onClose={onClose} footer={<>
    {sure ? <><span>{l("只从这里移除，文件还在 ComfyUI 的 output 文件夹里。", "It is only removed from this list; the file stays in ComfyUI's output folder.")}</span><Button onClick={() => setSure(false)}>{l("留着", "Keep")}</Button><Button kind="danger" busy={remove.busy !== null} onClick={() => { void remove.run("remove", async () => { await api.remove(job.id); onChanged(); onClose(); }); }}>{l("移除", "Remove")}</Button></>
      : <><Button kind="quiet" icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => setSure(true)}>{l("移除", "Remove")}</Button><Button icon={<Workflow size={14} aria-hidden="true" />} onClick={() => { remember({ view: "create", shown: job.id, board: "run", stage: null }); onClose(); }}>{l("放到画布上看", "Show it on the canvas")}</Button><Button icon={<Pencil size={14} aria-hidden="true" />} busy={act.busy === "workflow"} onClick={() => { if (job.params && job.recipe) reuse(); else openWorkflow(); onClose(); }}>{l("改设置再画", "Change settings")}</Button><Button kind="main" icon={<RotateCcw size={14} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => { again({}); onClose(); }}>{l("原样重做", "Make it again")}</Button></>}</>}>
    <div className="xn-cu-detail">
      <div className="xn-cu-detail__media xn-ph-dark">{earlier ? <img src={earlier.url} alt={earlier.title} /> : job.outputs.length ? job.outputs.map((output, index) => <Media key={output.filename} job={job.id} index={index} output={output} />) : job.problem ? <ProblemCard problem={job.problem} job={job} /> : <p className="xn-cu-gone">{pick(STATE_WORDS[job.state])}</p>}</div>
      <div className="xn-cu-detail__facts">
        {course.length > 0 && <ol className="xn-cu-detail__course" aria-label={l("它是一段一段怎么来的", "How it came about, stage by stage")}>{course.map((row, index) => <li key={row.url}><button type="button" aria-pressed={(at ?? course.length - 1) === index} onClick={() => setAt(index)}><span className="xn-ph-dark"><Small url={row.url} /></span><strong>{row.title}</strong><small>{[row.name, row.time].filter(Boolean).join(" · ")}</small></button></li>)}</ol>}
        <label>{l("名称", "Name")}<input value={title} maxLength={80} data-autofocus onChange={(event) => setTitle(event.target.value)} onBlur={rename} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) rename(); }} /></label>
        <Button kind="quiet" aria-pressed={job.favourite} icon={<Star size={14} aria-hidden="true" fill={job.favourite ? "currentColor" : "none"} />} onClick={() => { favourite(); onChanged(); }}>{job.favourite ? l("已收藏", "Favourite") : l("收藏", "Add to favourites")}</Button>
        {still >= 0 && <Button kind="quiet" icon={<ScanSearch size={14} aria-hidden="true" />} onClick={() => { onClose(); openReverse({ url: outputUrl(job.id, still), name: job.outputs[still]!.filename }, null); }}>{l("反推提示词", "Get its prompt")}</Button>}
        <p><small>{new Date(job.createdAt).toLocaleString(locale === "en" ? "en-GB" : "zh-CN")} · {pick(TASK_WORDS[job.task].name)}{job.source === "chat" ? l(" · 来自对话", " · from a chat") : ""}</small></p>
        {job.request && <><h4>{l("你说的", "What you asked")}</h4><p>{job.request}</p></>}{job.params?.prompt && job.params.prompt !== job.request && <><h4>{l("提示词", "Prompt")}</h4><p>{job.params.prompt}</p></>}
        {facts.length > 0 && <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}{usesOf(job.params).map((use) => <div key={use.name}><dt>LoRA</dt><dd title={use.name}>{loraName(use.name, records)} · λ {use.strength}</dd></div>)}</dl>}
      </div>
    </div>
    {(act.error ?? remove.error) && <Notice tone="error">{act.error ?? remove.error}</Notice>}
  </Dialog>;
}

/** What stands for a piece in the list: its result, or for one that broke off the last picture it got to. */
function Cover({ job }: { job: Job }) {
  const { pick } = useTr(), first = job.outputs[0], kept = job.course?.findLastIndex((row) => row.look === "picture") ?? -1;
  return first?.media === "image" ? <Thumb job={job.id} /> : first?.media === "video" ? <Clapperboard size={26} aria-hidden="true" /> : kept >= 0 ? <Small url={lookUrl(job.id, kept + 1)} /> : <em>{pick(STATE_WORDS[job.state])}</em>;
}

/** Today, yesterday, this week, then month by month. */
function useDays(rows: readonly Job[] | null): { name: string; jobs: Job[] }[] {
  const { l, locale } = useTr(), start = new Date(); start.setHours(0, 0, 0, 0);
  const nameOf = (at: number): string => { const days = Math.ceil((start.getTime() - at) / 86_400_000); return days <= 0 ? l("今天", "Today") : days === 1 ? l("昨天", "Yesterday") : days < 7 ? l("这几天", "Earlier this week") : new Date(at).toLocaleDateString(locale === "en" ? "en-GB" : "zh-CN", { year: "numeric", month: "long" }); };
  const out: { name: string; jobs: Job[] }[] = [];
  for (const job of rows ?? []) { const name = nameOf(job.createdAt), last = out.at(-1); if (last?.name === name) last.jobs.push(job); else out.push({ name, jobs: [job] }); }
  return out;
}

export function WorksView() {
  const { l, pick } = useTr(), { status } = useStudio(), [query, setQuery] = useState(""), [task, setTask] = useState<Task | "">(""), [kept, setKept] = useState(false), [rows, setRows] = useState<Job[] | null>(null), [total, setTotal] = useState(0), [open, setOpen] = useState<string | null>(null), [tick, setTick] = useState(0), act = useAction();
  // Finished work changes the list; mere progress does not.
  const finished = status.jobs.filter((job) => job.finishedAt).map((job) => `${job.id}${job.favourite}`).join();
  const filter = { q: query, task, ...(kept ? { favourite: "1" } : {}) }, narrowed = !!query || !!task || kept;
  useEffect(() => { const timer = setTimeout(() => { void act.run("list", async (signal) => { const found = await api.jobs(filter, signal); setRows(found.jobs); setTotal(found.total); }); }, query ? 200 : 0); return () => clearTimeout(timer); }, [query, task, kept, finished, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- `filter` is made of these
  const more = (): void => { void act.run("more", async () => { const found = await api.jobs({ ...filter, offset: rows!.length }); setRows((now) => [...now!, ...found.jobs.filter((job) => !now!.some((known) => known.id === job.id))]); }); };
  const days = useDays(rows), shown = rows?.find((job) => job.id === open) ?? null, stages = (job: Job): number => (job.course?.length ?? job.passes?.length ?? 1) + (job.chain ? job.chain.at - 1 : 0);
  return <div className="xn-cu-works">
    <div className="xn-cu-row"><input type="search" className="xn-cu-search" value={query} aria-label={l("找作品", "Search works")} placeholder={l("按名称或提示词找", "Search names and prompts")} onChange={(event) => setQuery(event.target.value)} />
      <select value={task} aria-label={l("类别", "Kind")} onChange={(event) => setTask(event.target.value as Task | "")}><option value="">{l("全部类别", "Every kind")}</option>{(Object.keys(TASK_WORDS) as Task[]).map((id) => <option key={id} value={id}>{pick(TASK_WORDS[id].name)}</option>)}</select>
      <Button aria-pressed={kept} icon={<Star size={14} aria-hidden="true" fill={kept ? "currentColor" : "none"} />} onClick={() => setKept(!kept)}>{l("只看收藏", "Favourites")}</Button></div>
    {act.error && <Notice tone="error">{act.error}</Notice>}
    {rows?.length === 0 && <EmptyState title={narrowed ? l("没有符合的作品", "Nothing matches") : l("仓库还是空的", "The gallery is empty")} hint={narrowed ? l("换个词，或者看全部", "Try another word, or look at all") : l("画完的图片和视频都会留在这里，每一段采样的画面也在", "Pictures and videos stay here once they are made, with the picture of every stage")} action={narrowed ? undefined : <Button kind="main" onClick={() => remember({ view: "create" })}>{l("去画一张", "Make something")}</Button>} />}
    {days.map((day) => <section key={day.name} className="xn-cu-day" aria-label={day.name}><h3>{day.name}</h3><ul className="xn-cu-gallery">{day.jobs.map((job) => <li key={job.id} data-state={job.state}><button type="button" onClick={() => setOpen(job.id)} aria-label={`${job.title || l("未命名", "Untitled")}，${pick(STATE_WORDS[job.state])}`}>
      <span className="xn-cu-gallery__plate xn-ph-dark"><Cover job={job} />{job.outputs.length > 1 && <b>{job.outputs.length}</b>}{stages(job) > 1 && <b data-stages title={l(`${stages(job)} 次采样，每一段的画面都在`, `${stages(job)} samplings, each with its picture`)}><Layers2 size={11} aria-hidden="true" />{stages(job)}</b>}</span>
      <strong>{job.title || l("未命名", "Untitled")}</strong><small>{pick(TASK_WORDS[job.task].name)}{job.source === "chat" ? l(" · 对话", " · chat") : ""}</small></button>
      {job.favourite && <Star size={13} className="xn-cu-gallery__star" fill="currentColor" aria-label={l("已收藏", "Favourite")} />}</li>)}</ul></section>)}
    {rows && rows.length < total && <Button busy={act.busy === "more"} onClick={more}>{l("再看一些", "Show more")}</Button>}
    {shown && <Detail job={shown} onClose={() => setOpen(null)} onChanged={() => setTick((now) => now + 1)} />}
  </div>;
}
