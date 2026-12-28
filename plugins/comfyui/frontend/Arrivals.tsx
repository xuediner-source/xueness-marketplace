/** Models and workflows that came out lately. ComfyUI's official library is asked live, so none of them waits for a new version of the studio. */
import { useEffect, useState } from "react";
import { ArrowRight, Plus, RefreshCw } from "lucide-react";
import { api, refusalText, type Arrival, type Refusal } from "./api";
import { openWorkflow } from "./bench";
import { ago, gigabytes, useTr } from "./i18n";
import { remember, useStudio } from "./studio";
import { Button, IconButton, Notice, useAction, useLoad } from "./ui";
import { TASK_WORDS } from "./words";

export function Arrivals() {
  const { l, pick, locale } = useTr(), { status, reloadModels } = useStudio(), on = status.engine.state === "running", found = useLoad((signal) => api.arrivals(locale, false, signal), [locale, status.engine.version]), act = useAction(), [stuck, setStuck] = useState<{ row: Arrival; code: string; words: string } | null>(null), [newer, setNewer] = useState<typeof found.data>(null);
  useEffect(() => setNewer(null), [found.data]);
  const data = newer ?? found.data, rows = data?.arrivals ?? [];
  const show = (task: Arrival["task"], recipe: string): void => { remember({ modelTask: task, model: recipe }); requestAnimationFrame(() => document.querySelector(".xn-cu-model")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })); };
  const take = (row: Arrival): void => { setStuck(null); void act.run(row.name, async () => {
    try { const { recipe, task } = await api.adopt(row.name); reloadModels(); found.reload(); show(task, recipe); }
    catch (cause) { const code = (cause as Refusal).code ?? ""; if (!["cannot_adopt", "comfyui_too_old"].includes(code)) throw cause; setStuck({ row, code, words: refusalText(cause, locale) }); }
  }); };
  const refresh = (): void => { void act.run("refresh", async () => setNewer(await api.arrivals(locale, true))); };
  if (!data) return found.error ? <p className="xn-cu-hint">{l("现在看不到新出的模型：", "New models cannot be shown right now: ")}{found.error}</p> : null;
  return <section className="xn-cu-new" aria-labelledby="xn-cu-new-title">
    <header><div><h3 id="xn-cu-new-title">{l("新出的", "Just out")}</h3><p className="xn-cu-hint">{l("直接读 ComfyUI 的官方模板库，不用等画室更新。点一下就整理成能直接用的工作流。", "Read live from ComfyUI's official library, without waiting for an update of the studio. One click makes it a workflow ready to use.")}</p></div>
      <small>{data.at === null ? l("连不上官方模板库", "The official library is away") : data.live ? ago(data.at, l) : l(`连不上，这是${ago(data.at, l)}的`, `Away; this is from ${ago(data.at, l)}`)}</small><IconButton label={l("现在重新看一次", "Look again now")} disabled={act.busy !== null} onClick={refresh}><RefreshCw size={14} className={act.busy === "refresh" ? "xn-cu-spin" : undefined} aria-hidden="true" /></IconButton></header>
    {rows.length ? <ul>{rows.map((row) => <li key={row.name}><div><strong>{row.models[0] ?? row.title}</strong><span>{row.title}</span><small>{[pick(TASK_WORDS[row.task].name), row.date, row.size > 0 && l(`文件约 ${gigabytes(row.size)}`, `files about ${gigabytes(row.size)}`), row.old && row.minComfy && l(`要 ComfyUI ${row.minComfy} 以上`, `needs ComfyUI ${row.minComfy} or newer`)].filter(Boolean).join(" · ")}</small></div>
      {row.recipe ? <Button icon={<ArrowRight size={14} aria-hidden="true" />} onClick={() => show(row.task, row.recipe!)}>{l("看看", "See it")}</Button> : <Button icon={<Plus size={14} aria-hidden="true" />} disabled={!on || act.busy !== null} busy={act.busy === row.name} title={on ? undefined : l("启动 ComfyUI 以后可以加", "Available once ComfyUI runs")} onClick={() => take(row)}>{l("加进来", "Add it")}</Button>}
      {stuck?.row.name === row.name && <Notice tone="warn" onClose={() => setStuck(null)} action={stuck.code === "comfyui_too_old" ? <Button onClick={() => remember({ view: "engine" })}>{l("去引擎", "Open Engine")}</Button> : <Button busy={act.busy === "open"} onClick={() => { void act.run("open", async () => openWorkflow(await api.openTemplate(row.name), { title: row.title, task: row.task, origin: { kind: "template", id: row.name, title: { zh: row.title, en: row.title } } })); }}>{l("打开官方工作流", "Open the official workflow")}</Button>}>{stuck.words}</Notice>}</li>)}</ul>
      : <p className="xn-cu-hint">{l("最近没有目录以外的新模型。", "Nothing lately that is not in the list below.")}</p>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </section>;
}
