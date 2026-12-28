/** All about workflows: what is worth trying, the user's own, the official library, and what people share now. */
import { useState } from "react";
import { Copy, ExternalLink, FolderOpen, GitCompareArrows, LayoutTemplate, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { Making } from "./api";
import { openWorkflow } from "./bench";
import { flowApi, type Difference, type Goal, type OwnFlow } from "./flowApi";
import { chainWords, differenceWords, GOAL_WORDS } from "./flowWords";
import { OpenFile } from "./FlowPanel";
import { ago, useTr } from "./i18n";
import { NoiseCurve } from "./NoiseCurve";
import { remember, useMemory, useStudio } from "./studio";
import { SuggestionCard, useSettled, useSuggestions, useUse } from "./Suggestions";
import { Button, Choice, Dialog, IconButton, Notice, useAction, useLoad } from "./ui";
import { MossKreaCard } from "./MossKreaCard";
import { TASK_WORDS } from "./words";
import "./flows.css";

const TASKS: readonly Making[] = ["t2i", "edit", "upscale", "t2v", "i2v"], GOALS = Object.keys(GOAL_WORDS) as Goal[];

function Worth() {
  const { l, pick } = useTr(), { flowTask: task, goal, request } = useMemory(), words = useSettled(request), found = useSuggestions(task, goal, words), { act, use } = useUse(), rows = found.data?.suggestions ?? [], said = found.data?.said ?? [];
  return <section aria-label={l("值得试的工作流", "Workflows worth trying")}>
    <header className="xn-cu-flows__head"><div><h3>{l("值得试的工作流", "Workflows worth trying")}</h3><p className="xn-cu-hint">{l("都是别人真的在用、写了出处的做法。按你写的话、你的显卡和已经下载的模型来排。", "Ways of working that people really use, each with its source. Sorted by your words, your card and the models you have.")}</p></div>
      <Choice small label={l("要做什么", "What to make")} value={task} onChange={(next) => remember({ flowTask: next })} options={TASKS.map((id) => ({ id, label: pick(TASK_WORDS[id].name) }))} /></header>
    <div className="xn-cu-goals" role="group" aria-label={l("最在意什么", "What matters most")}><button type="button" aria-pressed={goal === ""} onClick={() => remember({ goal: "" })}>{l("都看看", "Everything")}</button>{GOALS.map((id) => <button key={id} type="button" aria-pressed={goal === id} onClick={() => remember({ goal: goal === id ? "" : id })}><i className="xn-ph-formula" aria-hidden="true">{GOAL_WORDS[id].mark}</i>{pick(GOAL_WORDS[id].name)}</button>)}</div>
    {said.length > 0 && goal === "" && <p className="xn-cu-hint">{l(`从你写的话看，你在意：${said.map((id) => pick(GOAL_WORDS[id].name)).join("、")}`, `From what you wrote you care about: ${said.map((id) => pick(GOAL_WORDS[id].name).toLowerCase()).join(", ")}`)}</p>}
    {found.error && <Notice tone="error" action={<Button onClick={found.reload}>{l("重试", "Retry")}</Button>}>{found.error}</Notice>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {!found.data && found.loading && <p className="xn-cu-hint" role="status">{l("正在看哪些适合你…", "Working out what suits you…")}</p>}
    <div className="xn-cu-ideas">{rows.map((row) => <SuggestionCard key={row.id} row={row} busy={act.busy === row.id} onUse={(example) => use(row, example)} />)}</div>
    {found.data && !rows.length && <p className="xn-cu-hint">{l("这一种还没有现成的建议，换一个在意的，或者看看下面的官方模板。", "Nothing for this yet. Pick another goal, or look at the official templates below.")}</p>}
    {found.data && <p className="xn-cu-hint">{l(`来源读于 ${found.data.readOn}。时间和显存是估算；没有哪一种保证更好看，多试几种最准。`, `Sources read on ${found.data.readOn}. Time and memory are estimates; none of these is certain to look better, so trying a few is the best guide.`)}</p>}
  </section>;
}

function CompareDialog({ rows, first, onClose }: { rows: readonly OwnFlow[]; first: OwnFlow; onClose(): void }) {
  const { l, pick } = useTr(), others = rows.filter((row) => row.id !== first.id), { workflow } = useMemory(), here = workflow ? "now" : null, [other, setOther] = useState(here ?? others[0]?.id ?? ""), found = useLoad<{ differences: Difference[] } | null>((signal) => other ? flowApi.compare({ before: first.id, after: other === "now" ? workflow!.graph : other }, signal) : Promise.resolve(null), [other]);
  return <Dialog title={l(`「${first.title}」和另一个哪里不同`, `How "${first.title}" differs from another`)} onClose={onClose}>
    <label className="xn-cu-field"><span>{l("和哪一个比", "Compare with")}</span><select value={other} onChange={(event) => setOther(event.target.value)}>{here && <option value="now">{l("正在用的这个", "The one in force")}</option>}{others.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    {found.error && <Notice tone="error">{found.error}</Notice>}
    {!other && <p className="xn-cu-hint">{l("还没有另一个可以比。", "There is no other one to compare with yet.")}</p>}
    {found.data && (found.data.differences.length ? <ul className="xn-cu-differlist">{found.data.differences.map((row, index) => <li key={index}>{differenceWords(row, l, pick)}</li>)}</ul> : <Notice tone="ok">{l("每一段的模型和设置都一样（提示词和种子不算）。", "Every stage has the same model and settings (prompt and seed left aside).")}</Notice>)}
  </Dialog>;
}

function Own() {
  const { l } = useTr(), { status } = useStudio(), { workflow } = useMemory(), found = useLoad((signal) => flowApi.own(signal), [status.engine.nodes, workflow?.saved]), act = useAction(), rows = found.data?.workflows ?? [], [asking, setAsking] = useState<string | null>(null), [naming, setNaming] = useState<{ id: string; title: string } | null>(null), [comparing, setComparing] = useState<OwnFlow | null>(null);
  const open = (row: OwnFlow): void => { void act.run(`open${row.id}`, async (signal) => { const { base, title, task, origin, ...seen } = await flowApi.openOwn(row.id, signal); if (!signal.aborted) openWorkflow(seen, { title, task, origin, base, saved: row.id }); }); };
  const copy = (row: OwnFlow): void => { void act.run(`copy${row.id}`, async () => { const { graph, task } = await flowApi.openOwn(row.id); await flowApi.save({ title: l(`${row.title} 的副本`, `Copy of ${row.title}`), task, graph, note: row.note, base: { title: row.title, graph } }); found.reload(); }); };
  const rename = (): void => { if (!naming?.title.trim()) return; const { id, title } = naming; void act.run("name", async () => { const { graph, task } = await flowApi.openOwn(id); await flowApi.save({ id, title: title.trim(), task, graph }); setNaming(null); found.reload(); }); };
  return <section aria-label={l("我的工作流", "My workflows")}>
    <header className="xn-cu-flows__head"><div><h3>{l("我的", "Mine")}</h3><p className="xn-cu-hint">{l("改好的、复制的、从别处打开的，都可以存在这里。", "Whatever you changed, copied or opened from elsewhere can be kept here.")}</p></div><OpenFile label={l("从 JSON 或图片导入", "Import from JSON or a picture")} /></header>
    {(found.error ?? act.error) && <Notice tone="error" onClose={act.clear}>{found.error ?? act.error}</Notice>}
    {found.data && !rows.length && <p className="xn-cu-empty">{l("还没有。在创作页的工作流上点存盘的图标，就会出现在这里。", "Nothing yet. Press the save icon on the workflow of the Create page and it shows here.")}</p>}
    <ul className="xn-cu-ownflows">{rows.map((row) => <li key={row.id}>
      <div className="xn-cu-idea__curve xn-ph-dark"><NoiseCurve steps={row.steps.filter((item) => item.do !== "enlarge")} height={52} /></div>
      <div>{naming?.id === row.id ? <form className="xn-cu-flow__ask" onSubmit={(event) => { event.preventDefault(); rename(); }}><input value={naming.title} maxLength={80} autoFocus aria-label={l("新名字", "New name")} onChange={(event) => setNaming({ id: row.id, title: event.target.value })} onKeyDown={(event) => { if (event.key === "Escape") setNaming(null); }} /><Button type="submit" busy={act.busy === "name"}>{l("好", "OK")}</Button></form> : <strong>{row.title}</strong>}
        {row.note && <p>{row.note}</p>}<small>{[chainWords(row.steps, l), row.missing.length ? l(`缺 ${row.missing.length} 个文件`, `${row.missing.length} files missing`) : "", row.base && row.changed ? l(`和「${row.base.title}」有 ${row.changed} 处不同`, `${row.changed} ${row.changed === 1 ? "difference" : "differences"} from "${row.base.title}"`) : "", ago(row.updatedAt, l)].filter(Boolean).join(" · ")}</small></div>
      <div className="xn-cu-row"><Button kind="main" busy={act.busy === `open${row.id}`} onClick={() => open(row)}>{l("用它", "Use it")}</Button>
        <IconButton label={l("复制一份", "Duplicate")} onClick={() => copy(row)}><Copy size={14} aria-hidden="true" /></IconButton><IconButton label={l("改名", "Rename")} onClick={() => setNaming({ id: row.id, title: row.title })}><Pencil size={14} aria-hidden="true" /></IconButton><IconButton label={l("和另一个比较", "Compare with another")} disabled={rows.length < 2 && !workflow} onClick={() => setComparing(row)}><GitCompareArrows size={14} aria-hidden="true" /></IconButton>
        {asking === row.id ? <Button kind="danger" busy={act.busy === `drop${row.id}`} onBlur={() => setAsking(null)} autoFocus onClick={() => { void act.run(`drop${row.id}`, async () => { await flowApi.remove(row.id); setAsking(null); found.reload(); }); }}>{l("真的删掉", "Really delete")}</Button> : <IconButton label={l("删掉", "Delete")} onClick={() => setAsking(row.id)}><Trash2 size={14} aria-hidden="true" /></IconButton>}</div>
    </li>)}</ul>
    {comparing && <CompareDialog rows={rows} first={comparing} onClose={() => setComparing(null)} />}
  </section>;
}

function Shared() {
  const { l } = useTr(), [fresh, setFresh] = useState(0), found = useLoad((signal) => flowApi.shared(fresh > 0, signal), [fresh]), [query, setQuery] = useState(""), [all, setAll] = useState(false), rows = (found.data?.flows ?? []).filter((row) => `${row.name} ${row.base} ${row.author}`.toLowerCase().includes(query.trim().toLowerCase())), shown = all || query ? rows : rows.slice(0, 9);
  return <section aria-label={l("大家在用的", "What people use")}>
    <header className="xn-cu-flows__head"><div><h3>{l("大家最近在用的", "What people use lately")}</h3><p className="xn-cu-hint">{l("Civitai 这个月下载最多的工作流，联网读取。到网页下载，再用上面的「导入」打开；很多要另外装扩展，打开时会告诉你缺什么。", "Civitai's most downloaded workflows this month, read live. Download one on its page and open it with Import above. Many need extensions; what is missing shows when it is opened.")}{found.data && ` ${found.data.live ? l("更新于", "Updated") : l("现在连不上，这是", "It cannot be reached now; this is from")} ${ago(found.data.at, l)}`}{found.data?.hidden ? l(`。有 ${found.data.hidden} 个的页面不是全年龄的，没有列出来。`, `. ${found.data.hidden} were left out because their pages are not for everyone.`) : ""}</p></div>
      <IconButton label={l("现在重新读", "Read again now")} disabled={found.loading} onClick={() => setFresh(fresh + 1)}><RefreshCw size={15} className={found.loading ? "xn-cu-spin" : ""} aria-hidden="true" /></IconButton></header>
    {found.error && <Notice tone="warn" action={<Button onClick={found.reload}>{l("重试", "Retry")}</Button>}>{found.error}</Notice>}
    {found.data && <input type="search" className="xn-cu-search" value={query} aria-label={l("找工作流", "Search workflows")} placeholder={l("模型或名字，例如 Krea、Wan、Anima", "A model or a name, such as Krea, Wan or Anima")} onChange={(event) => setQuery(event.target.value)} />}
    <ul className="xn-cu-shared">{shown.map((row) => <li key={row.id}><a href={row.page} target="_blank" rel="noreferrer"><strong>{row.name}<ExternalLink size={11} aria-hidden="true" /></strong><small>{[row.base, row.author, l(`本月排名靠前，共下载 ${row.downloads.toLocaleString()} 次`, `${row.downloads.toLocaleString()} downloads in all`), row.updatedAt, row.file === "zip" ? "zip" : ""].filter(Boolean).join(" · ")}</small>{row.summary && <span>{row.summary}</span>}</a></li>)}</ul>
    {rows.length > shown.length && <Button kind="quiet" onClick={() => setAll(true)}>{l(`看全部 ${rows.length} 个`, `Show all ${rows.length}`)}</Button>}
  </section>;
}

export function FlowsView() {
  const { l } = useTr(), { status, browseTemplates } = useStudio(), on = status.engine.state === "running";
  return <div className="xn-cu-flows">
    <MossKreaCard /><Worth /><Own />
    <section aria-label={l("官方模板", "Official templates")}><header className="xn-cu-flows__head"><div><h3>{l("官方模板", "Official templates")}</h3><p className="xn-cu-hint">{l("ComfyUI 自己的模板库，联网读取。ControlNet、姿势、抠图、换背景这些都在里面，打开后一样可以按步骤看和改。", "ComfyUI's own library, read live: ControlNet, poses, cut-outs, backgrounds and more. Once opened they are shown and changed in stages like any other.")}</p></div>
      <Button icon={<LayoutTemplate size={14} aria-hidden="true" />} disabled={!on} title={on ? undefined : l("先让 ComfyUI 运行起来", "Get ComfyUI running first")} onClick={browseTemplates}>{l("打开模板库", "Open the library")}</Button></header></section>
    <Shared />
    {!on && <p className="xn-cu-hint"><FolderOpen size={12} aria-hidden="true" /> {l("ComfyUI 没有在运行，导入和模板要等它起来。", "ComfyUI is not running; importing and templates have to wait for it.")}</p>}
  </div>;
}
