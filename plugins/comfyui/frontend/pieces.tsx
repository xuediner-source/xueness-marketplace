/** What there is to see of a piece and what can be done with it. The canvas and the gallery use the same. */
import { useEffect, useState } from "react";
import { api, outputUrl, type Job, type Output, type Params, type Task } from "./api";
import { openWorkflow as putInForce, toForm } from "./bench";
import { duration, useTr } from "./i18n";
import { remember, useStudio } from "./studio";
import { useAction } from "./ui";

/** Time to go, from the steps already done; silent until there is something to go by. */
export function useEta(job: Job | null): string | null {
  const [seen, setSeen] = useState<{ node: string | null; value: number; at: number } | null>(null), at = job?.progress ?? null;
  useEffect(() => { if (at && at.max > 1) setSeen((now) => now && now.node === at.nodeId ? now : { node: at.nodeId, value: at.value, at: Date.now() }); }, [at?.nodeId, at?.max]);
  if (!job || !at || !seen || at.max <= 1 || seen.node !== at.nodeId || at.value - seen.value < 2) return null;
  // The samplings still to come take as much longer as they were estimated at.
  const each = (Date.now() - seen.at) / (at.value - seen.value), now = job.passes?.findIndex((row) => row.node === at.nodeId) ?? -1, share = now >= 0 ? job.passes![now]!.share : 0, later = share > 0 ? job.passes!.slice(now + 1).reduce((sum, row) => sum + row.share, 0) / share : 0;
  return duration(each * (at.max - at.value + later * at.max));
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

/** A small picture, or a sign when it cannot be read right now. */
export function Small({ url }: { url: string }) {
  const { status } = useStudio(), on = status.engine.state === "running", [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url, on]);
  return failed ? <span className="xn-ph-formula" aria-hidden="true">∅</span> : <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}
export const Thumb = ({ job, index = 0 }: { job: string; index?: number }) => <Small url={outputUrl(job, index)} />;

export function useJobActions(job: Job) {
  const act = useAction(), { l } = useTr();
  /** A picture becomes the source of the next thing that is made. */
  const take = (key: string, get: () => Promise<{ name: string }>, task: Task): void => { void act.run(key, async () => { const { name } = await get(); const params: Partial<Params> = task === "vupscale" ? { video: name } : { images: [name] }; toForm({ view: "create", task, recipe: null, params, request: "" }); }); };
  const look = (stage: string | null = null): void => { void act.run("workflow", async () => { const { job: whole } = await api.job(job.id), seen = await api.preview({ graph: whole.graph }); putInForce(seen, { title: whole.title, task: whole.task, origin: { kind: "job", id: whole.id, title: { zh: whole.title, en: whole.title } }, keepSeed: true, clear: !!job.chain }); if (stage) remember({ stage }); }); };
  return {
    act,
    goOn: (index: number, task: Task): void => take(`use-${task}`, () => api.use(job.id, index), task),
    goOnFrom: (pass: number, task: Task): void => take(`look-${task}`, () => api.useLook(job.id, pass), task),
    // The canvas then goes on with what is drawn next.
    stop: () => { void act.run("cancel", async () => { await api.cancel(job.id); remember((now) => now.shown === job.id ? { shown: null } : {}); }); },
    again: (how: { newSeed?: boolean; lighter?: boolean }) => { void act.run(how.newSeed ? "seed" : how.lighter ? "lighter" : "again", async () => { const { jobs } = await api.again(job.id, how); remember({ view: "create", shown: jobs[0]?.id ?? null, board: "run", stage: null }); }); },
    favourite: () => { void act.run("favourite", () => api.keep(job.id, { favourite: !job.favourite })); },
    pleased: () => { void act.run("pleased", () => api.keep(job.id, { pleased: true })); },
    openWorkflow: look,
    /** Put the settings back into the form, to change something and draw again. Several samplings are more than a form holds. */
    reuse: () => { if (job.passes || job.chain) look(); else if (job.params && job.recipe) { const { prompt, ...params } = job.params; toForm({ view: "create", task: job.task, recipe: job.recipe, params, request: prompt, settings: true }); } else look(); },
    name: job.title || l("未命名", "Untitled"),
  };
}
