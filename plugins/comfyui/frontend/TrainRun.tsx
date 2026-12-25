/** What becomes of a collection: how far its training is, and then which of the saves is the right one. */
import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Images, Square } from "lucide-react";
import { outputUrl } from "./api";
import { duration, gigabytes, useTr } from "./i18n";
import { switchOn } from "./LoraReview";
import { useStudio } from "./studio";
import { trainApi, type Purpose, type Save, type TrainDetail, type TrainRun } from "./trainApi";
import { Button, Notice, useAction } from "./ui";
import { STATE_WORDS } from "./words";

/** Time left, from how fast the steps have gone by since this page began to look. Null until that says something. */
export function timeLeft(seen: { at: number; step: number }, now: { at: number; step: number }, steps: number): number | null {
  const gone = now.step - seen.step, took = now.at - seen.at;
  return gone < Math.max(5, steps / 200) || took < 5000 ? null : took / gone * Math.max(0, steps - now.step);
}
/** "2.41 iter/sec" and "1.80 sec/iter" in the user's words; anything else as it is. */
export function speedWords(speed: string, l: (zh: string, en: string) => string): string {
  const quick = /^([\d.]+)\s*(?:iter|it)\/s(?:ec)?$/iu.exec(speed)?.[1], slow = /^([\d.]+)\s*s(?:ec)?\/(?:iter|it)$/iu.exec(speed)?.[1];
  return quick ? l(`每秒 ${quick} 步`, `${quick} steps a second`) : slow ? l(`每步 ${slow} 秒`, `${slow} seconds a step`) : speed;
}
/** The way through the steps, with a mark for every save. */
function Line({ run, every }: { run: TrainRun; every: number }) {
  const { l } = useTr(), part = (step: number): string => `${Math.min(100, step / Math.max(1, run.steps) * 100)}%`, marks = run.way === "toolkit" ? Array.from({ length: Math.max(0, Math.ceil(run.steps / every) - 1) }, (_, at) => (at + 1) * every) : [];
  return <div className="xn-cu-trainline" role="progressbar" aria-label={l("练到第几步", "Steps done")} aria-valuemin={0} aria-valuemax={run.steps} aria-valuenow={run.step}><span style={{ width: part(run.step) }} />{marks.map((step) => <i key={step} style={{ left: part(step) }} data-done={run.step >= step || undefined} aria-hidden="true" />)}</div>;
}

function Going({ detail, run, onDetail }: { detail: TrainDetail; run: TrainRun; onDetail(next: TrainDetail): void }) {
  const { l } = useTr(), act = useAction(), seen = useRef<{ at: number; step: number } | null>(null), [, setBeat] = useState(0);
  useEffect(() => { const timer = setInterval(() => setBeat((now) => now + 1), 5000); return () => clearInterval(timer); }, []);
  if (run.step > 0) seen.current ??= { at: Date.now(), step: run.step };
  const left = seen.current && run.state === "running" ? timeLeft(seen.current, { at: Date.now(), step: run.step }, run.steps) : null, place = run.way === "toolkit" ? "ai-toolkit" : "ComfyUI";
  const words = run.held ? l("任务已经放进 ai-toolkit，等你过去看一眼再开始", "The job is in ai-toolkit and waits for you to look it over and start it") : run.state === "sending" ? l(`正在把图片交给 ${place}${run.info ? ` · ${run.info}` : ""}`, `Handing the pictures to ${place}${run.info ? ` · ${run.info}` : ""}`) : run.state === "queued" ? l(`在 ${place} 里排队`, `Waiting in ${place}`) : run.step === 0 ? l("正在载入模型，第一次会先下载底模，可能要很久", "Loading the model; the first time it downloads the base model, which can take long") : l(`第 ${run.step} 步，一共 ${run.steps} 步`, `Step ${run.step} of ${run.steps}`);
  return <section className="xn-cu-trainrun" aria-live="polite" aria-label={l("正在练", "Training")}>
    <header><strong>{words}</strong><small>{[left !== null && l(`大约还要 ${duration(left)}`, `about ${duration(left)} left`), speedWords(run.speed, l), run.state === "running" && run.step > 0 && !/^training$/iu.test(run.info) && run.info].filter(Boolean).join(" · ")}</small></header>
    <Line run={run} every={detail.plan[run.way].every} />
    {run.silent && <Notice tone="warn">{l(`${place} 暂时没有回应。它可能还在练，回来以后这里会接上。`, `${place} does not answer at the moment. It may well go on; this page picks up again once it does.`)}</Notice>}
    {run.way === "comfyui" && !run.held && <p className="xn-cu-hint">{l("中途停下就什么都没有了。练的时候画图要排队。", "Stopping loses everything. Pictures wait in the queue meanwhile.")}</p>}
    {act.error && <Notice tone="error">{act.error}</Notice>}
    <div className="xn-cu-row">
      {run.page && <a className="xn-cu-btn xn-cu-btn--main" href={run.page} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("去看一眼再开始", "Look it over and start it")}</span></a>}
      {run.url && !run.page && <a className="xn-cu-btn" href={run.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("在 ai-toolkit 里看", "See it in ai-toolkit")}</span></a>}
      {run.state !== "sending" && <Button icon={<Square size={12} aria-hidden="true" />} busy={act.busy === "stop"} onClick={() => { void act.run("stop", async () => onDetail(await trainApi.stop(detail.set.id))); }}>{run.held ? l("不练了", "Call it off") : l("停下", "Stop")}</Button>}
    </div>
  </section>;
}

const TRY: Readonly<Record<Purpose, string>> = { subject: "standing on a beach at sunset, wide shot", style: "a quiet street after rain, evening light", concept: "a young man in a park, morning light" };

function Done({ detail, run, onDetail, onChanged }: { detail: TrainDetail; run: TrainRun; onDetail(next: TrainDetail): void; onChanged(): void }) {
  const { l, pick } = useTr(), { models, status } = useStudio(), act = useAction(), [prompt, setPrompt] = useState(TRY[detail.set.purpose]), [on, setOn] = useState<{ file: string; strength: number; families: string[] } | null>(null), last = run.saves.at(-1), several = run.saves.length > 1, { trial } = run;
  /** `go`: straight on to the Create page. */
  const use = (save: Save, go = false): void => { void act.run(`use ${save.step}`, async () => { const { record } = await trainApi.use(detail.set.id, save.step); if (go) return switchOn(models, record.file, record.strength, record.families); setOn({ file: record.file, strength: record.strength, families: record.families }); onChanged(); }); };
  const compare = (): void => { void act.run("compare", async () => onDetail(await trainApi.compare(detail.set.id, prompt.trim()))); };
  const title = run.state === "done" ? several ? l(`练好了，中途存了 ${run.saves.length} 份`, `Done, with ${run.saves.length} saves on the way`) : l("练好了", "Done") : run.state === "stopped" ? l("停下了", "Stopped") : l("没练成", "It did not work out");
  return <section className="xn-cu-trainrun" aria-label={l("练的结果", "The result")}>
    <header><strong>{title}</strong><small>{run.finishedAt ? l(`用了 ${duration(run.finishedAt - run.startedAt)}`, `It took ${duration(run.finishedAt - run.startedAt)}`) : ""}</small></header>
    {run.problem && <Notice tone="error">{pick(run.problem)}</Notice>}
    {on && <Notice tone="ok" action={<Button kind="main" onClick={() => switchOn(models, on.file, on.strength, on.families)}>{l("去创作页用它", "Use it on the Create page")}</Button>}>{l(`已经放上 LoRA 架。画图时会自动写上触发词${detail.set.trigger ? `「${detail.set.trigger}」` : ""}。`, `It is on the LoRA rack. Its trigger word${detail.set.trigger ? ` "${detail.set.trigger}"` : ""} is put into the prompt by itself.`)}</Notice>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {last && <>
      {several && <p className="xn-cu-hint">{l("最后一份不一定最好。同一句话每份画一张，看哪份像你要的，又没有把训练图照搬过来。", "The last one is not always the best. Draw one picture with each and see which looks right without copying the training pictures.")}</p>}
      <form className="xn-cu-row" onSubmit={(event) => { event.preventDefault(); if (prompt.trim() && !act.busy) compare(); }}><input className="xn-cu-search" value={prompt} maxLength={1000} aria-label={l("用哪句话来比", "What to draw for the comparison")} onChange={(event) => setPrompt(event.target.value)} /><Button type="submit" kind={trial ? "plain" : "main"} busy={act.busy === "compare"} disabled={!prompt.trim() || status.engine.state !== "running"} icon={<Images size={14} aria-hidden="true" />}>{several ? l("每份画一张来比", "Draw one with each") : l("画一张看看", "Draw one")}</Button></form>
      {status.engine.state !== "running" && <p className="xn-cu-hint">{l("要先启动 ComfyUI 才能画来比。", "Start ComfyUI to draw them.")}</p>}
      {trial && <ul className="xn-cu-trials">{trial.jobs.map((row) => { const save = run.saves.find((item) => item.step === row.step), words = row.step === null ? l("不用 LoRA", "Without the LoRA") : l(`第 ${row.step} 步`, `Step ${row.step}`); return <li key={row.job}>
        <span className="xn-ph-dark">{row.drawn ? <img src={outputUrl(row.job, 0)} alt={words} /> : <em>{pick(STATE_WORDS[row.state])}</em>}</span><strong>{words}</strong>{save && <Button busy={act.busy === `use ${save.step}`} disabled={act.busy !== null} onClick={() => use(save)}>{l("用这份", "Use this one")}</Button>}</li>; })}</ul>}
      {trial && several && <p className="xn-cu-hint">{l("每张都像训练图、颜色过火，就选早一点的；和「不用 LoRA」差不多，就选晚一点的，或者加几张图再练。", "If all look like the training pictures or the colours burn, take an earlier one. If they look like the one without, take a later one, or add pictures and train again.")}</p>}
      <ul className="xn-cu-saves">{run.saves.toReversed().map((save) => <li key={save.step}><span>{l(`第 ${save.step} 步`, `Step ${save.step}`)}{save === last && run.state === "done" ? l(" · 最后一份", " · the last") : ""}{save.bytes > 0 && <small> · {gigabytes(save.bytes)}</small>}</span>{save.file ? <span className="xn-cu-row"><small><Check size={12} aria-hidden="true" /> {l("在 LoRA 架上", "On the rack")}</small><Button kind={!several ? "main" : "plain"} busy={act.busy === `use ${save.step}`} disabled={act.busy !== null} onClick={() => use(save, true)}>{l("去创作页用它", "Use it on the Create page")}</Button></span> : <Button kind={!several && !trial ? "main" : "plain"} busy={act.busy === `use ${save.step}`} disabled={act.busy !== null} onClick={() => use(save)}>{l("放上 LoRA 架", "Put it on the rack")}</Button>}</li>)}</ul>
    </>}
    {run.url && <p className="xn-cu-hint"><a href={run.url} target="_blank" rel="noreferrer">{l("在 ai-toolkit 里看这次的记录", "See this run in ai-toolkit")}<ExternalLink size={11} aria-hidden="true" /></a></p>}
  </section>;
}

export function RunPanel({ detail, onDetail, onChanged }: { detail: TrainDetail; onDetail(next: TrainDetail): void; onChanged(): void }) {
  const { run } = detail.set;
  return !run ? null : ["done", "stopped", "failed"].includes(run.state) ? <Done key={run.startedAt} detail={detail} run={run} onDetail={onDetail} onChanged={onChanged} /> : <Going key={run.startedAt} detail={detail} run={run} onDetail={onDetail} />;
}
