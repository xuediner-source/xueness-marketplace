/** Everything that was made: search, favourites, and a closer look at one piece. */
import { useEffect, useState } from "react";
import { Clapperboard, Pencil, RotateCcw, ScanSearch, Star, Trash2, Workflow } from "lucide-react";
import { EmptyState } from "@xueness/host";
import { api, outputUrl, type Job, type Task } from "./api";
import { useTr } from "./i18n";
import { loraName, useLoraRecords, usesOf } from "./LoraRack";
import { ProblemCard } from "./Problems";
import { ReverseDialog, type ReverseSource } from "./ReverseDialog";
import { Media, Thumb, useJobActions } from "./Stage";
import { remember, useStudio } from "./studio";
import { Button, Dialog, Notice, useAction } from "./ui";
import { PARAM_WORDS, STATE_WORDS, TASK_WORDS } from "./words";

function Detail({ job, onClose, onChanged, onReverse }: { job: Job; onClose(): void; onChanged(): void; onReverse(source: ReverseSource): void }) {
  const still = job.outputs.findIndex((output) => output.media === "image");
  const { l, pick, locale } = useTr(), { act, again, reuse, openWorkflow, favourite } = useJobActions(job), [title, setTitle] = useState(job.title), [sure, setSure] = useState(false), remove = useAction(), { records } = useLoraRecords();
  const rename = (): void => { if (title.trim() && title !== job.title) void act.run("name", async () => { await api.keep(job.id, { title }); onChanged(); }); };
  const facts = job.params ? (["seed", "width", "height", "steps", "cfg", "denoise", "seconds", "scale", "sampler", "scheduler", "checkpoint"] as const).flatMap((key) => { const value = job.params![key]; return value === "" || !PARAM_WORDS[key] ? [] : [[pick(PARAM_WORDS[key]!.name), String(value)] as const]; }) : [];
  return <Dialog wide title={job.title || l("未命名", "Untitled")} onClose={onClose} footer={<>
    {sure ? <><span>{l("只从这里移除，文件还在 ComfyUI 的 output 文件夹里。", "It is only removed from this list; the file stays in ComfyUI's output folder.")}</span><Button onClick={() => setSure(false)}>{l("留着", "Keep")}</Button><Button kind="danger" busy={remove.busy !== null} onClick={() => { void remove.run("remove", async () => { await api.remove(job.id); onChanged(); onClose(); }); }}>{l("移除", "Remove")}</Button></>
      : <><Button kind="quiet" icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => setSure(true)}>{l("移除", "Remove")}</Button><Button icon={<Workflow size={14} aria-hidden="true" />} busy={act.busy === "workflow"} onClick={() => { openWorkflow(); onClose(); }}>{l("工作流", "Workflow")}</Button>{job.params && job.recipe && <Button icon={<Pencil size={14} aria-hidden="true" />} onClick={() => { reuse(); onClose(); }}>{l("改设置再画", "Change settings")}</Button>}<Button kind="main" icon={<RotateCcw size={14} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => { again({}); onClose(); }}>{l("原样重做", "Make it again")}</Button></>}</>}>
    <div className="xn-cu-detail">
      <div className="xn-cu-detail__media xn-ph-dark">{job.outputs.length ? job.outputs.map((output, index) => <Media key={output.filename} job={job.id} index={index} output={output} />) : job.problem ? <ProblemCard problem={job.problem} job={job} /> : <p className="xn-cu-gone">{pick(STATE_WORDS[job.state])}</p>}</div>
      <div className="xn-cu-detail__facts">
        <label>{l("名称", "Name")}<input value={title} maxLength={80} data-autofocus onChange={(event) => setTitle(event.target.value)} onBlur={rename} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) rename(); }} /></label>
        <Button kind="quiet" aria-pressed={job.favourite} icon={<Star size={14} aria-hidden="true" fill={job.favourite ? "currentColor" : "none"} />} onClick={() => { favourite(); onChanged(); }}>{job.favourite ? l("已收藏", "Favourite") : l("收藏", "Add to favourites")}</Button>
        {still >= 0 && <Button kind="quiet" icon={<ScanSearch size={14} aria-hidden="true" />} onClick={() => onReverse({ url: outputUrl(job.id, still), name: job.outputs[still]!.filename })}>{l("反推提示词", "Get its prompt")}</Button>}
        <p><small>{new Date(job.createdAt).toLocaleString(locale === "en" ? "en-GB" : "zh-CN")} · {pick(TASK_WORDS[job.task].name)}{job.source === "chat" ? l(" · 来自对话", " · from a chat") : ""}</small></p>
        {job.request && <><h4>{l("你说的", "What you asked")}</h4><p>{job.request}</p></>}{job.params?.prompt && job.params.prompt !== job.request && <><h4>{l("提示词", "Prompt")}</h4><p>{job.params.prompt}</p></>}
        {facts.length > 0 && <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}{usesOf(job.params).map((use) => <div key={use.name}><dt>LoRA</dt><dd title={use.name}>{loraName(use.name, records)} · λ {use.strength}</dd></div>)}</dl>}
      </div>
    </div>
    {(act.error ?? remove.error) && <Notice tone="error">{act.error ?? remove.error}</Notice>}
  </Dialog>;
}

export function WorksView() {
  const { l, pick } = useTr(), { status } = useStudio(), [query, setQuery] = useState(""), [task, setTask] = useState<Task | "">(""), [kept, setKept] = useState(false), [rows, setRows] = useState<Job[] | null>(null), [total, setTotal] = useState(0), [open, setOpen] = useState<string | null>(null), [tick, setTick] = useState(0), [reversing, setReversing] = useState<ReverseSource | null>(null), act = useAction();
  // Finished work changes the list; mere progress does not.
  const finished = status.jobs.filter((job) => job.finishedAt).map((job) => `${job.id}${job.favourite}`).join();
  const filter = { q: query, task, ...(kept ? { favourite: "1" } : {}) }, narrowed = !!query || !!task || kept;
  useEffect(() => { const timer = setTimeout(() => { void act.run("list", async (signal) => { const found = await api.jobs(filter, signal); setRows(found.jobs); setTotal(found.total); }); }, query ? 200 : 0); return () => clearTimeout(timer); }, [query, task, kept, finished, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- `filter` is made of these
  const more = (): void => { void act.run("more", async () => { const found = await api.jobs({ ...filter, offset: rows!.length }); setRows((now) => [...now!, ...found.jobs.filter((job) => !now!.some((known) => known.id === job.id))]); }); };
  const shown = rows?.find((job) => job.id === open) ?? null;
  return <div className="xn-cu-works">
    <div className="xn-cu-row"><input type="search" className="xn-cu-search" value={query} aria-label={l("找作品", "Search works")} placeholder={l("按名称或提示词找", "Search names and prompts")} onChange={(event) => setQuery(event.target.value)} />
      <select value={task} aria-label={l("类别", "Kind")} onChange={(event) => setTask(event.target.value as Task | "")}><option value="">{l("全部类别", "Every kind")}</option>{(Object.keys(TASK_WORDS) as Task[]).map((id) => <option key={id} value={id}>{pick(TASK_WORDS[id].name)}</option>)}</select>
      <Button aria-pressed={kept} icon={<Star size={14} aria-hidden="true" fill={kept ? "currentColor" : "none"} />} onClick={() => setKept(!kept)}>{l("只看收藏", "Favourites")}</Button></div>
    {act.error && <Notice tone="error">{act.error}</Notice>}
    {rows?.length === 0 && <EmptyState title={narrowed ? l("没有符合的作品", "Nothing matches") : l("还没有作品", "Nothing made yet")} hint={narrowed ? l("换个词，或者看全部", "Try another word, or look at all") : l("画完的图片和视频都会留在这里", "Pictures and videos stay here once they are made")} action={narrowed ? undefined : <Button kind="main" onClick={() => remember({ view: "create" })}>{l("去画一张", "Make something")}</Button>} />}
    <ul className="xn-cu-gallery">{rows?.map((job) => { const first = job.outputs[0]; return <li key={job.id} data-state={job.state}><button type="button" onClick={() => setOpen(job.id)} aria-label={`${job.title || l("未命名", "Untitled")}，${pick(STATE_WORDS[job.state])}`}>
      <span className="xn-cu-gallery__plate xn-ph-dark">{first?.media === "image" ? <Thumb job={job.id} /> : first?.media === "video" ? <Clapperboard size={26} aria-hidden="true" /> : <em>{pick(STATE_WORDS[job.state])}</em>}{job.outputs.length > 1 && <b>{job.outputs.length}</b>}</span>
      <strong>{job.title || l("未命名", "Untitled")}</strong><small>{pick(TASK_WORDS[job.task].name)}{job.source === "chat" ? l(" · 对话", " · chat") : ""}</small></button>
      {job.favourite && <Star size={13} className="xn-cu-gallery__star" fill="currentColor" aria-label={l("已收藏", "Favourite")} />}</li>; })}</ul>
    {rows && rows.length < total && <Button busy={act.busy === "more"} onClick={more}>{l("再看一些", "Show more")}</Button>}
    {shown && <Detail job={shown} onClose={() => setOpen(null)} onChanged={() => setTick((now) => now + 1)} onReverse={(source) => { setOpen(null); setReversing(source); }} />}
    {reversing && <ReverseDialog source={reversing} onClose={() => setReversing(null)} />}
  </div>;
}
