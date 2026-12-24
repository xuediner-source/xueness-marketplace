/** Dialogs any view can open: getting model files, installing an extension, the official templates. */
import { useMemo, useState } from "react";
import { Download, ExternalLink, PackagePlus } from "lucide-react";
import { api, type ModelHint, type Task } from "./api";
import { gigabytes, useTr } from "./i18n";
import { currentMemory, useStudio } from "./studio";
import { Button, Choice, Dialog, Notice, useAction, useLoad } from "./ui";
import { TASK_WORDS } from "./words";
import { openInDrawer } from "./WorkflowDrawer";

/** Source, size, licence and disk space, then a yes. Nothing is downloaded before. */
export function GetModels({ files, hints, onClose }: { files: string[]; hints: ModelHint[]; onClose(started: boolean): void }) {
  const { l, pick } = useTr(), { models } = useStudio(), act = useAction(), [accepted, setAccepted] = useState(false);
  const looked = useLoad(async () => hints.length ? (await api.lookup(hints)).files : [], [hints.map((hint) => hint.url).join()]);
  const own = files.flatMap((id) => { const file = models?.files[id]; return file && !file.there ? [file] : []; });
  // The families these files belong to say what the licence allows. A text encoder or VAE serves many of them; it goes
  // with the one whose own files are on the list, or else with the model chosen in the form.
  const families = useMemo(() => {
    const users = own.map((file) => new Set((models?.recipes ?? []).filter((recipe) => Object.values(recipe.parts).flat().includes(file.id)).map((recipe) => recipe.family))), ids = new Set(users.filter((set) => set.size === 1).flatMap((set) => [...set])), form = models?.recipes.find((recipe) => recipe.id === currentMemory().recipe)?.family;
    for (const set of users) if (![...set].some((id) => ids.has(id))) { const id = form && set.has(form) ? form : [...set][0]; if (id) ids.add(id); }
    return (models?.families ?? []).filter((family) => ids.has(family.id));
  }, [models, own.map((file) => file.id).join()]);
  const limit = [...own, ...(looked.data ?? [])].find((file) => file.limited && !file.there)?.limited, strict = models?.families.find((family) => family.id === limit);
  const all = [...own.map((file) => ({ ...file, licence: "", gated: file.gated === true })), ...(looked.data ?? []).filter((file) => !file.there).map((file) => ({ ...file, id: file.url }))], rows = all.filter((row) => !row.gated), gated = all.filter((row) => row.gated), total = rows.reduce((sum, row) => sum + row.bytes, 0), free = models?.free ?? null, tight = free !== null && total + 2e9 > free;
  const start = (): void => { void act.run("get", async () => { await api.download({ files: own.filter((file) => !file.gated).map((file) => file.id), hints: hints.filter((hint) => looked.data?.some((file) => file.url === hint.url && !file.there && !file.gated)), accepted }); onClose(true); }); };
  return <Dialog title={l("下载模型文件", "Download model files")} onClose={() => onClose(false)}
    footer={<><Button onClick={() => onClose(false)}>{l("先不要", "Not now")}</Button><Button kind="main" icon={<Download size={14} aria-hidden="true" />} disabled={!rows.length || tight || (!!strict && !accepted) || looked.loading} busy={act.busy !== null} onClick={start}>{l(`下载 ${gigabytes(total)}`, `Download ${gigabytes(total)}`)}</Button></>}>
    {looked.loading && hints.length > 0 && <p className="xn-cu-hint">{l("正在查大小和许可证…", "Checking size and licence…")}</p>}
    {!all.length && !looked.loading && <Notice tone="ok">{l("这些文件都已经在了。", "These files are all here already.")}</Notice>}
    <ul className="xn-cu-getlist">{rows.map((row) => <li key={row.id}><div><strong>{row.name}</strong><span>{row.bytes ? gigabytes(row.bytes) : l("大小未知", "Size unknown")}</span></div><small><a href={`https://huggingface.co/${row.repo}`} target="_blank" rel="noreferrer">{row.repo || new URL(row.url).hostname}<ExternalLink size={11} aria-hidden="true" /></a> → models/{row.folder}{row.licence ? ` · ${row.licence}` : ""}</small></li>)}</ul>
    {gated.length > 0 && <Notice tone="warn"><strong>{l(`这 ${gated.length} 个要自己下载`, gated.length === 1 ? "You have to download this one yourself" : `You have to download these ${gated.length} yourself`)}</strong><span>{l("它们的仓库要先登录 Hugging Face 并同意许可证。同意以后下载，再放进写着的文件夹。", "Their repository asks you to sign in to Hugging Face and accept its licence first. Then download them into the folder shown.")}</span>
      <ul className="xn-cu-getlist">{gated.map((row) => <li key={row.id}><strong>{row.name}</strong> <small><a href={`https://huggingface.co/${row.repo}`} target="_blank" rel="noreferrer">{row.repo}<ExternalLink size={11} aria-hidden="true" /></a> → models/{row.folder}{row.licence ? ` · ${row.licence}` : ""}</small></li>)}</ul></Notice>}
    {families.map((family) => <Notice key={family.id} tone={family.licence.commercial === "yes" ? "info" : "warn"}><strong>{family.name} · <a href={family.licence.url} target="_blank" rel="noreferrer">{family.licence.name}</a></strong><span>{pick(family.licence.note)}</span></Notice>)}
    {strict && <label className="xn-cu-accept"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /><span>{pick(strict.licence.excluded)}{l("。我看过了，我的使用符合许可证。", ". I have read this, and my use is within the licence.")}</span></label>}
    <p className="xn-cu-hint" data-bad={tight || undefined}>{free === null ? l("读不到磁盘剩余空间。", "Free disk space could not be read.") : l(`要 ${gigabytes(total)}，磁盘还剩 ${gigabytes(free)}。`, `${gigabytes(total)} needed, ${gigabytes(free)} free on the disk.`)}{tight ? l("空间不够，先腾一些出来。", " Not enough; make some room first.") : l("断线了可以接着下，下完会核对内容。", " A broken download goes on where it stopped, and every file is verified.")}</p>
    {models?.place && <p className="xn-cu-hint">{l("放在", "Saved in")} <code>{models.place.replace(/[\\/]diffusion_models$/u, "")}</code></p>}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </Dialog>;
}

/** An extension is a program: what it is, who made it, and a clear yes. */
export function PackDialog({ nodes, onClose }: { nodes: string[]; onClose(): void }) {
  const { l, locale } = useTr(), { status } = useStudio(), found = useLoad(() => api.packs(nodes), [nodes.join()]), act = useAction(), [agreed, setAgreed] = useState<string | null>(null), pack = status.pack;
  return <Dialog title={l("缺少的节点从哪里来", "Where the missing nodes come from")} onClose={onClose}>
    <p className="xn-cu-hint">{nodes.join(l("、", ", "))}</p>
    {found.loading && !found.data && <p className="xn-cu-hint">{l("正在查 ComfyUI 的扩展登记处…", "Asking ComfyUI's extension registry…")}</p>}
    {found.error && <Notice tone="error" action={<Button onClick={found.reload}>{l("重试", "Retry")}</Button>}>{found.error}</Notice>}
    {found.data && found.data.unknown.length > 0 && <Notice tone="warn">{l("登记处不认识：", "Not known to the registry: ")}{found.data.unknown.join(l("、", ", "))}{l("。可能是 ComfyUI 太旧，先更新再试。", ". ComfyUI may be too old; update it and try again.")}</Notice>}
    {found.data?.packs.map((row) => { const mine = pack?.id === row.id ? pack : null; return <article key={row.id} className="xn-cu-pack">
      <header><strong>{row.name}</strong><small>{[row.author, row.version && `v${row.version}`, row.licence, l(`${row.stars} 星`, `${row.stars} stars`), l(`下载 ${row.downloads.toLocaleString()} 次`, `${row.downloads.toLocaleString()} downloads`)].filter(Boolean).join(" · ")}</small></header>
      {row.description && <p>{row.description}</p>}{row.repository && <a href={row.repository} target="_blank" rel="noreferrer">{row.repository.replace("https://github.com/", "")}<ExternalLink size={11} aria-hidden="true" /></a>}
      {row.flagged && <Notice tone="error">{l("登记处对这个版本标了警告。没有弄清楚原因之前，建议不要装。", "The registry has flagged this version. Better not install it until you know why.")}</Notice>}
      {row.there || mine?.state === "done" ? <Notice tone="ok" action={status.engine.own ? <Button busy={act.busy === "restart"} onClick={() => { void act.run("restart", async () => { await api.engine("stop"); await api.engine("start"); }); }}>{l("重新启动 ComfyUI", "Restart ComfyUI")}</Button> : undefined}>{l("已经装好，重新启动 ComfyUI 后生效。", "Installed. It takes effect after ComfyUI is restarted.")}</Notice>
        : mine?.state === "installing" ? <pre className="xn-cu-log" aria-live="polite">{mine.log.slice(-8).join("\n") || l("正在安装…", "Installing…")}</pre>
        : !found.data!.installable ? <Notice>{l("现在用的 ComfyUI 不是 Xueness 启动的，请在 ComfyUI 自己的管理器里搜索它的名字来安装。", "Xueness did not start this ComfyUI. Search for the name in ComfyUI's own manager to install it.")}</Notice>
        : <><label className="xn-cu-accept"><input type="checkbox" checked={agreed === row.id} onChange={(event) => setAgreed(event.target.checked ? row.id : null)} /><span>{l("扩展是第三方写的 Python 程序，会以你的身份在电脑上运行，能读写你的文件、也能上网。我信任它的作者。", "An extension is a Python program by a third party. It runs with your rights, can read and write your files and use the network. I trust its author.")}{row.packages.length > 0 && l(` 它还会安装这些 Python 包：${row.packages.join("、")}。`, ` It also installs these Python packages: ${row.packages.join(", ")}.`)}</span></label>
          <Button icon={<PackagePlus size={14} aria-hidden="true" />} disabled={agreed !== row.id || !row.version} busy={act.busy === row.id} onClick={() => { void act.run(row.id, () => api.installPack(row.id, row.version)); }}>{l(`安装 ${row.version} 版`, `Install version ${row.version}`)}</Button></>}
      {mine?.state === "failed" && mine.error && <Notice tone="error">{locale === "en" ? mine.error.errorEn : mine.error.error}</Notice>}
    </article>; })}
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </Dialog>;
}

const FILTERS: readonly (Task | "")[] = ["", "t2i", "edit", "inpaint", "upscale", "t2v", "i2v", "custom"];
export function TemplatesDialog({ onClose }: { onClose(): void }) {
  const { l, pick, locale } = useTr(), [query, setQuery] = useState(""), [task, setTask] = useState<Task | "">(""), act = useAction(), found = useLoad((signal) => api.templates(query, task, locale, signal), [query, task, locale]);
  return <Dialog wide title={l("官方模板", "Official templates")} onClose={onClose}>
    <p className="xn-cu-hint">{l("ComfyUI 自带的模板，这里只列能在本机运行的。打开后先检查缺什么，不会马上运行。", "Templates that come with ComfyUI; only those that run on this computer are listed. Opening one checks what is missing and runs nothing.")}</p>
    <div className="xn-cu-row"><input type="search" className="xn-cu-search" data-autofocus value={query} aria-label={l("找模板", "Search templates")} placeholder={l("模型或用途，例如 Wan、ControlNet、抠图", "A model or a purpose, such as Wan, ControlNet or background")} onChange={(event) => setQuery(event.target.value)} />
      <Choice small label={l("用途", "Purpose")} value={task} onChange={(next) => setTask(next)} options={FILTERS.map((id) => ({ id, label: id === "" ? l("全部", "All") : id === "custom" ? l("其它", "Other") : pick(TASK_WORDS[id].name) }))} /></div>
    {(found.error ?? act.error) && <Notice tone="error">{found.error ?? act.error}</Notice>}
    <ul className="xn-cu-templates">{found.data?.templates.map((row) => <li key={row.name}><button type="button" disabled={act.busy !== null} aria-busy={act.busy === row.name || undefined} onClick={() => { void act.run(row.name, async () => { openInDrawer({ ...await api.openTemplate(row.name), title: row.title }); onClose(); }); }}>
      <strong>{row.title}</strong><span>{row.description}</span><small>{[pick(TASK_WORDS[row.task].name), row.models.slice(0, 2).join(" + "), row.size ? l(`模型约 ${gigabytes(row.size)}`, `models about ${gigabytes(row.size)}`) : "", row.customNodes.length ? l("要装扩展", "needs an extension") : ""].filter(Boolean).join(" · ")}</small></button></li>)}</ul>
    {found.data && !found.data.templates.length && <p className="xn-cu-hint">{l("没有符合的模板。", "No template matches.")}</p>}
  </Dialog>;
}
