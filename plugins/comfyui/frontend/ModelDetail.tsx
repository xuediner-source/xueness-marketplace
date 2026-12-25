/** One model: why it suits this computer or not, what it may be used for, its files, and the way into a workflow. */
import { useState } from "react";
import { ArrowRight, Check, Download, ExternalLink, FileJson, Trash2, Waves } from "lucide-react";
import { api, isNumberSpec, type Machine, type Models, type Recipe } from "./api";
import { gigabytes, useTr } from "./i18n";
import { loraApi } from "./loraApi";
import { boardOf, fitSentence, precisionOf, ROLES, scoreWords, speedWords, type Role } from "./modelWords";
import { remember, showLoras, showWorkflow, useStudio } from "./studio";
import { Button, Notice, useAction, useLoad } from "./ui";
import { TASK_WORDS } from "./words";
import { openInDrawer } from "./WorkflowDrawer";
import { NO_WORDS, withoutStandIn } from "./workflowFile";

/** What lies in video memory while it draws, against what the card has. */
function Load({ recipe, machine }: { recipe: Recipe; machine: Machine }) {
  const { l } = useTr(), { needs } = recipe, own = machine.vram === null || machine.cpuOnly ? null : machine.shared ? machine.vram * 0.75 : machine.vram, top = Math.max(needs.whole, own ?? 0) * 1.04, part = (value: number): string => `${Math.min(100, value / top * 100)}%`;
  const pieces = [["model", needs.main, l("画图模型", "Drawing model")], ["work", needs.work, l("工作空间", "Room to work")], ["rest", 1, l("预留", "Kept free")]] as const;
  return <div className="xn-cu-load">
    <div className="xn-cu-load__bar" role="img" aria-label={l(`画图时约用 ${needs.whole} GB${own === null ? "" : `，这台电脑有 ${own.toFixed(1)} GB`}`, `About ${needs.whole} GB while drawing${own === null ? "" : `, this computer has ${own.toFixed(1)} GB`}`)}>
      {pieces.map(([id, value]) => <span key={id} data-piece={id} style={{ width: part(value) }} />)}{own !== null && <i style={{ left: part(own) }} data-flip={own / top > 0.7 || undefined}><b>{machine.shared ? l(`可用 ${own.toFixed(0)} GB`, `${own.toFixed(0)} GB usable`) : l(`你的显存 ${own.toFixed(0)} GB`, `Your card ${own.toFixed(0)} GB`)}</b></i>}
    </div>
    <p>{pieces.map(([id, value, name]) => <span key={id}><i data-piece={id} />{name} {value.toFixed(1)} GB</span>)}</p>
    {needs.text > 0 && <p className="xn-cu-hint">{l(`读提示词的模型另外有 ${needs.text.toFixed(1)} GB，读完就让出显存，要有约 ${Math.round(needs.ram)} GB 内存来周转。`, `The model that reads the prompt is another ${needs.text.toFixed(1)} GB. It makes room again afterwards, and about ${Math.round(needs.ram)} GB of RAM is needed for the swap.`)}</p>}
  </div>;
}

export function ModelDetail({ recipe, best, models, role }: { recipe: Recipe; best: Recipe | undefined; models: Models; role: Role | null }) {
  const { l, pick } = useTr(), { status, getModels, reloadModels } = useStudio(), act = useAction(), [shown, setShown] = useState(false), family = models.families.find((row) => row.id === recipe.family)!, { licence } = family, board = boardOf(models, recipe.task), ready = status.engine.state === "running", market = useLoad((signal) => loraApi.targets(false, signal), []);
  const files = recipe.uses.map((id) => models.files[id]!), open = recipe.missing.filter((id) => !models.files[id]!.gated), settings = [recipe.params.width && `${recipe.defaults.width}×${recipe.defaults.height}`, isNumberSpec(recipe.params.seconds) && l(`${recipe.defaults.seconds} 秒`, `${recipe.defaults.seconds} s`), recipe.defaults.turbo ? l("快速模式", "fast mode") : isNumberSpec(recipe.params.steps) && l(`${recipe.defaults.steps} 步`, `${recipe.defaults.steps} steps`)].filter(Boolean).join(" · ");
  const others = Object.values(recipe.parts).flatMap((options) => options.length > 1 ? options.map((id) => models.files[id]!) : []).filter((file, _, all) => all.filter((row) => row.folder === file.folder).length > 1);
  const use = (): void => { remember({ view: "create", task: recipe.task, recipe: recipe.id, plan: null }); if (recipe.missing.length) getModels({ files: recipe.missing }); };
  const look = (): void => { void act.run("look", async () => { const { graph, problems, fields } = await api.preview({ recipe: recipe.id, params: { prompt: NO_WORDS, images: Array.from({ length: recipe.pictures?.min ?? 0 }, () => "picture.png"), mask: recipe.takes.mask ? "mask.png" : "", video: recipe.takes.video ? "video.mp4" : "" } }); showWorkflow({ graph: withoutStandIn(graph), title: pick(recipe.title), recipe: recipe.id, fields: fields.map((field) => field.value === NO_WORDS ? { ...field, value: "" } : field), problems, download: [], request: "" }); }); };
  const mark = role && ROLES.find((row) => row.id === role)!;
  return <article className="xn-cu-model" aria-label={family.name}>
    <header><div><small>{mark ? `${mark.mark} ${pick(mark.name)} · ` : ""}{pick(TASK_WORDS[recipe.task].name)}</small><h3>{family.name}</h3><p>{pick(family.summary)}</p></div>
      <div className="xn-cu-row"><Button kind="main" icon={recipe.missing.length ? <Download size={14} aria-hidden="true" /> : <ArrowRight size={14} aria-hidden="true" />} disabled={recipe.lacks.length > 0} onClick={use}>{recipe.missing.length ? l(`用这个（下载 ${gigabytes(recipe.missingBytes)}）`, `Use this (get ${gigabytes(recipe.missingBytes)})`) : l("用这个", "Use this")}</Button><Button icon={<FileJson size={14} aria-hidden="true" />} disabled={!ready} title={ready ? undefined : l("启动 ComfyUI 以后可以看", "Available once ComfyUI runs")} busy={act.busy === "look"} onClick={look}>{l("看工作流", "See the workflow")}</Button>{market.data?.targets.some((row) => row.id === family.id) && <Button kind="quiet" icon={<Waves size={14} aria-hidden="true" />} onClick={() => showLoras(family.id)}>{l("找 LoRA", "Find LoRAs")}</Button>}</div></header>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {family.learned && <Notice action={<><Button disabled={!ready} busy={act.busy === "open"} onClick={() => { void act.run("open", async () => openInDrawer({ ...await api.openTemplate(recipe.template!), title: pick(recipe.title) })); }}>{l("打开官方原版", "Open the official one")}</Button><Button kind="quiet" icon={<Trash2 size={14} aria-hidden="true" />} busy={act.busy === "forget"} onClick={() => { void act.run("forget", async () => { await api.forget(recipe.id); remember({ model: null }); reloadModels(); }); }}>{l("从列表去掉", "Remove from the list")}</Button></>}>{l(`${family.learned} 自动从官方模板整理的，还没有人核对过。结果不对的话，可以直接用官方原版。显存只是粗略估计。`, `Made from an official template on ${family.learned} without anyone checking it. If the result is off, use the official workflow as it is. Its memory needs are a rough guess.`)}</Notice>}
    {recipe.lacks.length > 0 && <Notice tone="warn" action={<Button onClick={() => remember({ view: "engine" })}>{l("去引擎", "Open Engine")}</Button>}>{fitSentence(recipe, models.machine, l)}{l("。更新 ComfyUI 以后就能用。", ". It works after ComfyUI is updated.")}</Notice>}
    <div className="xn-cu-model__columns">
      <section><h4>{l("跑不跑得动", "Whether it runs")}</h4><p data-fit={recipe.fit}>{fitSentence(recipe, models.machine, l)}{l("。", ".")}</p><Load recipe={recipe} machine={models.machine} /></section>
      <section><h4>{l("值不值得", "Whether it is worth it")}</h4><dl className="xn-cu-model__facts">
        <div><dt>{l("画质", "Quality")}</dt><dd>{scoreWords(recipe, l)}{recipe.quality && board && <> <a href={board} target="_blank" rel="noreferrer">Artificial Analysis<ExternalLink size={11} aria-hidden="true" /></a></>}{recipe.quality?.basis === "derived" && <small>{l("它自己不在榜上，按同门模型或别的榜推算：", "Not on the board itself; carried over from: ")}{pick(recipe.quality.from)}</small>}</dd></div>
        <div><dt>{l("速度", "Speed")}</dt><dd>{speedWords(recipe, best, l) || l("以它为准，其它的和它比", "The others are compared with it")}{!recipe.seconds && <small>{l("按步数、尺寸和模型大小估的", "Estimated from steps, size and model size")}</small>}</dd></div>
        {settings && <div><dt>{l("起步设置", "Starts with")}</dt><dd>{settings}</dd></div>}
        <div><dt>{l("许可证", "Licence")}</dt><dd><a href={licence.url} target="_blank" rel="noreferrer">{licence.name}<ExternalLink size={11} aria-hidden="true" /></a><small>{pick(licence.note)}</small>{licence.excluded && <small data-warn>{pick(licence.excluded)}</small>}</dd></div>
        <div><dt>{l("来自", "From")}</dt><dd>{family.maker}{family.released && <small>{l(`${family.released} 发布`, `Released ${family.released}`)}{recipe.minComfy && l(`，要 ComfyUI ${recipe.minComfy} 以上`, `, needs ComfyUI ${recipe.minComfy} or newer`)}</small>}</dd></div>
      </dl></section>
      <section><h4>{l(`要的文件（共 ${gigabytes(files.reduce((sum, file) => sum + file.bytes, 0))}）`, `Files it needs (${gigabytes(files.reduce((sum, file) => sum + file.bytes, 0))})`)}</h4><ul className="xn-cu-model__files">{files.map((file) => <li key={file.id} data-there={file.there || undefined}><span><strong>{file.name}</strong><small>models/{file.folder}{file.gated && !file.there ? l(" · 要登录 Hugging Face 同意许可证再下载", " · needs a Hugging Face account that accepted the licence") : ""}</small></span><span>{file.there ? <Check size={14} aria-label={l("已经有了", "Already here")} /> : gigabytes(file.bytes)}</span></li>)}</ul>
        {models.free !== null && recipe.missingBytes + 2e9 > models.free && <Notice tone="warn">{l(`磁盘只剩 ${gigabytes(models.free)}，还要下载 ${gigabytes(recipe.missingBytes)}，先腾一些空间。`, `Only ${gigabytes(models.free)} are free on the disk and ${gigabytes(recipe.missingBytes)} are still to come; make some room first.`)}</Notice>}
        {open.length > 0 && open.length < recipe.files.length && <Button icon={<Download size={14} aria-hidden="true" />} onClick={() => getModels({ files: open })}>{l("补齐缺的文件", "Get the missing files")}</Button>}
        {others.length > 0 && <details open={shown} onToggle={(event) => setShown(event.currentTarget.open)}><summary>{l("换一种精度", "Another precision")}</summary><p className="xn-cu-hint">{l("同一个模型的几种文件，有一个就够。原始精度更准一点，但大一倍，也更吃显存。", "Several files of the same model; one is enough. Full precision is slightly more exact, twice as large and needs more video memory.")}</p><ul className="xn-cu-model__files">{others.map((file) => <li key={file.id} data-there={file.there || undefined}><span><strong>{file.name}</strong><small>{pick(precisionOf(file.name))}</small></span>{file.there ? <Check size={14} aria-label={l("已经有了", "Already here")} /> : <Button kind="quiet" aria-label={l(`下载 ${file.name}`, `Get ${file.name}`)} onClick={() => getModels({ files: [file.id] })}>{gigabytes(file.bytes)}</Button>}</li>)}</ul></details>}</section>
    </div>
  </article>;
}
