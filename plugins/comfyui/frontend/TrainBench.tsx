/** One LoRA in the making: what it is to learn, the pictures, and where it is trained. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, Dices, ExternalLink, Play, RefreshCw, Trash2 } from "lucide-react";
import { useTr } from "./i18n";
import { useStudio } from "./studio";
import { TrainPictures } from "./TrainPictures";
import { RunPanel } from "./TrainRun";
import { resting, trainApi, type Purpose, type TrainDetail, type TrainTarget, type WayFacts } from "./trainApi";
import { Button, Choice, IconButton, Notice, NumberInput, useAction, useLoad } from "./ui";

/** A word no model knows, like the backend makes them. */
const newWord = (): string => { const one = (from: string): string => from[Math.floor(Math.random() * from.length)]!; return one("vzkmnrbdg") + one("aeiou") + one("lmnrvz") + one("vzkmbdg") + one("aeiou") + one("xkmnvz"); };

/** A field that is saved when it is left. */
function Line({ value, label, placeholder, disabled, most, onSave }: { value: string; label: string; placeholder?: string; disabled: boolean; most: number; onSave(value: string): void }) {
  const [draft, setDraft] = useState<string | null>(null), save = (): void => { if (draft !== null && draft.trim() !== value) onSave(draft.trim()); setDraft(null); };
  return <input value={draft ?? value} maxLength={most} aria-label={label} placeholder={placeholder} disabled={disabled} onChange={(event) => setDraft(event.target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) save(); }} />;
}
const Step = ({ mark, title, done, children }: { mark: number; title: string; done: boolean; children: ReactNode }) => <li data-done={done || undefined} data-now={!done || undefined}><i aria-hidden="true">{mark}</i><div><h4>{title}</h4>{children}</div></li>;

/** The ways that can be chosen, the best one first; ai-toolkit keeps its place while it is not there, to say how to get it. */
export type Place = "toolkit" | "comfyui" | "folder";
export const firstPlace = (detail: Pick<TrainDetail, "ways" | "toolkit">): Place => detail.toolkit.state === "ready" && detail.ways.some((way) => way.way === "toolkit") ? "toolkit" : detail.ways.some((way) => way.way === "comfyui" && !way.not) ? "comfyui" : "toolkit";

function Folder({ path }: { path: string }) {
  const { l } = useTr(), [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer); }, [copied]);
  return <><p className="xn-cu-hint">{l("图片和同名的 .txt 说明都在这个文件夹里，触发词已经写进去了，Kohya、OneTrainer、Fizgig 这些训练器都能直接读。练好的文件放进 ComfyUI 的 loras 文件夹，就会出现在「找现成的」下面。", "The pictures and their .txt captions are in this folder, with the trigger word in them. Kohya, OneTrainer, Fizgig and others read it as it is. Put the finished file into ComfyUI's loras folder and it shows up under Find one.")}</p>
    <div className="xn-cu-row"><code>{path}</code><Button kind="quiet" icon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => { void navigator.clipboard.writeText(path).then(() => setCopied(true), () => undefined); }}>{copied ? l("已复制", "Copied") : l("复制路径", "Copy the path")}</Button></div></>;
}

function Toolkit({ detail, ways, arch, locked, onArch, onAgain }: { detail: TrainDetail; ways: WayFacts[]; arch: string; locked: boolean; onArch(arch: string): void; onAgain(port?: number): Promise<void> }) {
  const { l } = useTr(), { toolkit } = detail, act = useAction(), [port, setPort] = useState(toolkit.port), way = ways.find((row) => row.arch === arch) ?? ways[0];
  const again = <Button icon={<RefreshCw size={14} aria-hidden="true" />} busy={act.busy === "again"} onClick={() => { void act.run("again", () => onAgain(port === toolkit.port ? undefined : port)); }}>{l("再找一次", "Look again")}</Button>;
  if (toolkit.state !== "ready") return <><p>{{
    away: l("还没找到它。照它的说明装好、打开，再回来点「再找一次」。它是免费的开源程序，要一张 NVIDIA 显卡，装起来要好几 GB。", "It was not found. Install and open it as its page says, then come back and look again. It is free and open source, needs an NVIDIA card, and takes several GB."), locked: l("找到了，但它设了密码，这里连不上。去掉密码，或者用下面的文件夹自己建任务。", "It is there but has a password. Remove it, or set up the job yourself from the folder below."),
    old: l("找到了，但版本太旧。关掉再打开一次，它会自己更新。", "It is there but too old. Close it and open it again; it updates itself."), other: l(`${toolkit.port} 端口上是别的程序，不是 ai-toolkit。`, `Another program answers on port ${toolkit.port}, not ai-toolkit.`),
  }[toolkit.state]}</p>
    <div className="xn-cu-row"><a className="xn-cu-btn xn-cu-btn--main" href={toolkit.page} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("打开它的 GitHub 页", "Open its GitHub page")}</span></a>{again}<label className="xn-cu-row"><small>{l("端口", "Port")}</small><NumberInput label={l("ai-toolkit 的端口", "Port of ai-toolkit")} value={port} min={1024} max={65535} onChange={setPort} /></label></div>{act.error && <Notice tone="error">{act.error}</Notice>}</>;
  if (!way) return <><p>{l("找到了，但它还不会练这个模型。换一个模型，或者过几天再看，它更新得很快。", "It is there but can not train this model yet. Choose another model, or look again in some days; it is updated often.")}</p>{again}</>;
  return <>{ways.length > 1 ? <label className="xn-cu-row"><span>{l("练哪个版本", "Version to train")}</span><select value={way.arch} disabled={locked} onChange={(event) => onArch(event.target.value)}>{ways.map((row, at) => <option key={row.arch} value={row.arch}>{row.name}{at === 0 ? l("（推荐）", " (recommended)") : ""}</option>)}</select></label> : <p>{l(`会用「${way.name}」来练。`, `It trains on "${way.name}".`)}</p>}
    <p className="xn-cu-hint">{l(`底模是 ${way.base}，第一次会自动下载，可能有几十 GB。`, `The base model is ${way.base}. It is downloaded the first time, which can be tens of GB.`)}</p>
    {way.gate && <Notice tone="warn" action={<a className="xn-cu-btn" href={way.gate} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" /><span>{l("去同意条款", "Accept its terms")}</span></a>}>{l("这个底模要先在 Hugging Face 登录并同意条款，再把 Token 填进 ai-toolkit 的设置，不然会下载失败。", "This base model needs a Hugging Face account that accepted its terms, and a token in ai-toolkit's settings; otherwise its download fails.")}</Notice>}</>;
}

function Comfy({ way }: { way: WayFacts | undefined }) {
  const { l, pick } = useTr(), { getModels } = useStudio();
  if (!way) return <p>{l("这个模型不能用 ComfyUI 练。", "This model can not be trained with ComfyUI.")}</p>;
  return <><p className="xn-cu-hint">{l("不用另外装东西，适合先试试手。它是实验功能：中途没有存档，停下就没了，效果一般不如 ai-toolkit。", "Nothing else to install, good for a first try. It is experimental: there are no saves on the way, stopping loses everything, and ai-toolkit usually does better.")}</p>
    {way.not ? <Notice tone="warn">{pick(way.not)}</Notice> : <>
      <p>{l(`会用 ${way.base} 来练。`, `It trains on ${way.base}.`)}{!way.proven && l("还没有人报告过这个模型这样练的结果。", " Nobody has reported results for this model yet.")}</p>
      {way.short && <Notice tone="warn">{l("这个模型只有加速版能拿到，练出来的效果多半不好。", "Only the shortened version of this model can be had, which learns badly.")}</Notice>}
      {way.tight && <Notice tone="warn">{l("你的显卡放不下整个底模，练的时候要不停从内存搬，会慢很多，也可能中途报错。先把步数改成 50 试一次。", "Your graphics card can not hold the whole base model. It is moved in from memory piece by piece, which is much slower and may fail. Try 50 steps first.")}</Notice>}
      {way.needs.length > 0 && <Notice action={<Button onClick={() => getModels({ hints: way.needs })}>{l("看看要下载什么", "See what to download")}</Button>}>{l(`还缺 ${way.needs.length} 个文件：${way.needs.map((file) => file.name).join("、")}`, `Missing files (${way.needs.length}): ${way.needs.map((file) => file.name).join(", ")}`)}</Notice>}</>}</>;
}

function Start({ detail, locked, change, onDetail, onReload }: { detail: TrainDetail; locked: boolean; change(patch: Parameters<typeof trainApi.change>[1]): void; onDetail(next: TrainDetail): void; onReload(): void }) {
  const { l, pick } = useTr(), act = useAction(), { set, findings, consent, ways, toolkit } = detail, [chosen, setChosen] = useState<Place | null>(null), place = chosen ?? firstPlace(detail), [arch, setArch] = useState(""), kit = ways.filter((way) => way.way === "toolkit"), comfy = ways.find((way) => way.way === "comfyui");
  const plan = place === "comfyui" ? detail.plan.comfyui : detail.plan.toolkit, open = findings.filter((row) => row.code !== "no_consent"), stops = findings.filter((row) => row.level === "stop"), able = !stops.length && !locked && (place === "toolkit" ? toolkit.state === "ready" && kit.length > 0 : place === "comfyui" && !!comfy && !comfy.not && !comfy.needs.length);
  const start = (review: boolean): void => { void act.run(review ? "review" : "start", async () => onDetail(await trainApi.start(set.id, place === "comfyui" ? { way: "comfyui" } : { way: "toolkit", arch: kit.find((way) => way.arch === arch)?.arch ?? kit[0]!.arch, review }))); };
  const again = async (port?: number): Promise<void> => { if (port === undefined) await trainApi.targets(true); else await trainApi.port(port); onReload(); };
  return <>
    <div className="xn-cu-places" role="radiogroup" aria-label={l("在哪里练", "Where to train")}>{([["toolkit", "ai-toolkit", toolkit.state === "ready" ? l("推荐 · 已经找到", "Recommended · found") : l("推荐 · 要另外装", "Recommended · separate program")], ["comfyui", "ComfyUI", l("快速试练 · 不用另外装", "A first try · nothing to install")], ["folder", l("别的训练器", "Another trainer"), l("拿文件夹自己去练", "Take the folder there")]] as const).map(([id, name, hint]) => <label key={id} data-on={id === place || undefined}><input type="radio" name={`place-${set.id}`} checked={id === place} disabled={locked} onChange={() => setChosen(id)} /><span><strong>{name}</strong><small>{hint}</small></span></label>)}</div>
    <div className="xn-cu-place">{place === "toolkit" ? <Toolkit detail={detail} ways={kit} arch={arch} locked={locked} onArch={setArch} onAgain={again} /> : place === "comfyui" ? <Comfy way={comfy} /> : <Folder path={detail.folder} />}</div>
    {open.length > 0 && <ul className="xn-cu-findings">{open.map((row) => <li key={row.code} data-level={row.level}><b>{row.level === "stop" ? l("先处理", "First") : l("要留意", "Take care")}</b><span>{pick(row.text)}</span></li>)}</ul>}
    {place !== "folder" && set.pictures.length > 0 && <div className="xn-cu-row"><p>{l(`${set.pictures.length} 张图，每张看 ${plan.views} 遍，一共 `, `${set.pictures.length} pictures, each seen ${plan.views} times, `)}</p><NumberInput label={l("一共多少步", "Steps in all")} value={plan.steps} min={50} max={20_000} step={50} disabled={locked} onChange={(steps) => change({ steps })} /><p>{place === "toolkit" ? l(`步，每 ${plan.every} 步存一份`, `steps in all, a save every ${plan.every}`) : l(`步，都裁成 ${detail.plan.comfyui.size.width}×${detail.plan.comfyui.size.height}`, `steps in all, all cropped to ${detail.plan.comfyui.size.width}×${detail.plan.comfyui.size.height}`)}</p>{set.steps !== null && <Button kind="quiet" disabled={locked} onClick={() => change({ steps: null })}>{l("用建议的步数", "Use the suggested number")}</Button>}</div>}
    <div className="xn-cu-consent"><label><input type="checkbox" checked={set.consent?.version === consent.version} disabled={locked} onChange={(event) => change({ consent: event.target.checked })} /><span>{l("我确认下面几点", "I confirm these points")}</span></label><ul className="xn-cu-reasons">{consent.points.map((point) => <li key={point.en}>{pick(point)}</li>)}</ul></div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {place !== "folder" && <div className="xn-cu-row"><Button kind="main" icon={<Play size={14} aria-hidden="true" />} busy={act.busy === "start"} disabled={!able || act.busy !== null} onClick={() => start(false)}>{set.count ? l("再练一次", "Train it again") : l("开始练", "Start training")}</Button>{place === "toolkit" && <Button busy={act.busy === "review"} disabled={!able || act.busy !== null} onClick={() => start(true)}>{l("先到 ai-toolkit 里看一眼", "Look it over in ai-toolkit first")}</Button>}</div>}
  </>;
}

export function TrainBench({ id, targets, onBack }: { id: string; targets: readonly TrainTarget[]; onBack(): void }) {
  const { l } = useTr(), { status, models, reloadModels } = useStudio(), act = useAction(), [sure, setSure] = useState(false), top = useRef<HTMLDivElement>(null);
  const found = useLoad((signal) => trainApi.detail(id, signal), [id, JSON.stringify(status.training), status.engine.state, status.downloads.filter((row) => row.state === "done").length, status.jobs.map((job) => `${job.id}${job.state}`).join()]), [newer, setNewer] = useState<TrainDetail | null>(null);
  useEffect(() => setNewer(null), [found.data]);
  const detail = newer ?? found.data, started = detail?.set.run?.startedAt;
  useEffect(() => { if (newer?.set.run) top.current?.scrollIntoView({ block: "start" }); }, [started]); // eslint-disable-line react-hooks/exhaustive-deps -- only a run that was started here moves the page
  if (!detail) return <><Button kind="quiet" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack}>{l("返回", "Back")}</Button>{found.error ? <Notice tone="error" action={<Button onClick={found.reload}>{l("重试", "Retry")}</Button>}>{found.error}</Notice> : <p className="xn-cu-hint" role="status">{l("正在打开…", "Opening…")}</p>}</>;
  const { set } = detail, locked = !resting(set.run), target = targets.find((row) => row.id === set.target), change = (patch: Parameters<typeof trainApi.change>[1]): void => { void act.run("change", async () => setNewer(await trainApi.change(id, patch))); };
  const groups = [{ name: l("这台电脑上有的", "On this computer"), rows: targets.filter((row) => row.ready) }, { name: l("画室能画，模型还没下载", "The studio can draw with these"), rows: targets.filter((row) => row.drawn && !row.ready) }, { name: l("画室还不会画，练好拿去别处用", "The studio does not draw with these yet"), rows: targets.filter((row) => !row.drawn) }];
  return <div ref={top} className="xn-cu-train">
    <header className="xn-cu-train__head"><IconButton label={l("返回", "Back")} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /></IconButton><Line value={set.name} label={l("名字", "Name")} placeholder={l("起个名字", "Give it a name")} most={60} disabled={locked} onSave={(name) => change({ name })} />
      {sure ? <><span>{l("图片和说明都会删掉，练好的 LoRA 不受影响。", "The pictures and captions are deleted; finished LoRAs stay.")}</span><Button kind="danger" busy={act.busy === "remove"} onClick={() => { void act.run("remove", async () => { await trainApi.remove(id); onBack(); }); }}>{l("删掉", "Delete")}</Button><Button autoFocus onClick={() => setSure(false)}>{l("留着", "Keep it")}</Button></> : <IconButton label={l("删掉这份素材", "Delete this collection")} disabled={locked} onClick={() => setSure(true)}><Trash2 size={15} aria-hidden="true" /></IconButton>}</header>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    <RunPanel detail={detail} onDetail={setNewer} onChanged={() => { found.reload(); reloadModels(); }} />
    <ol className="xn-cu-steps" data-locked={locked || undefined}>
      <Step mark={1} title={l("教它什么", "What it is to learn")} done={!!target && (set.purpose === "style" || !!set.trigger)}>
        <Choice<Purpose> label={l("教它什么", "What it is to learn")} value={set.purpose} options={[{ id: "subject", label: l("一个人物或物品", "A character or thing") }, { id: "style", label: l("一种画风", "A style") }, { id: "concept", label: l("一个动作或概念", "A pose or idea") }]} onChange={(purpose) => { if (!locked) change({ purpose }); }} />
        <p className="xn-cu-hint">{{ subject: l("同一个对象，角度、表情、背景尽量不一样。20 张左右。", "The same one from different angles, with different expressions and backgrounds. About 20 pictures."), style: l("画风要一致，画的东西尽量不一样。20 张以上。", "One look, and as many different subjects as you can. 20 pictures or more."), concept: l("每张都有它，别的尽量不一样。20 张左右。", "It is in every picture, and everything else differs. About 20 pictures.") }[set.purpose]}</p>
        <div className="xn-cu-train__fields">
          <label><span>{l("给哪个模型用", "For which model")}</span><select value={target ? set.target : ""} disabled={locked} onChange={(event) => change({ target: event.target.value })}>{!target && <option value="">{l("选一个", "Choose one")}</option>}{groups.map((group) => group.rows.length > 0 && <optgroup key={group.name} label={group.name}>{group.rows.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</optgroup>)}</select></label>
          {target?.checkpoint && !!models?.checkpoints.length && <label><span>{l("用哪个底模练", "Base model to train on")}</span><select value={set.checkpoint} disabled={locked} onChange={(event) => change({ checkpoint: event.target.value })}><option value="">{l("官方的", "The official one")}</option>{models.checkpoints.map((name) => <option key={name}>{name}</option>)}</select></label>}
          <label><span>{set.purpose === "style" ? l("触发词（可不写）", "Trigger word (optional)") : l("触发词", "Trigger word")}</span><span className="xn-cu-row"><Line value={set.trigger} label={l("触发词", "Trigger word")} most={80} disabled={locked} onSave={(trigger) => change({ trigger })} /><IconButton label={l("换一个编出来的词", "Make up another word")} disabled={locked} onClick={() => change({ trigger: newWord() })}><Dices size={15} aria-hidden="true" /></IconButton></span><small>{l("一个别处没有的词。画图时它会自动写进提示词，把你教的东西叫出来。", "A word found nowhere else. It is put into the prompt by itself and calls up what you taught.")}</small></label>
        </div>
      </Step>
      <Step mark={2} title={l(`放图片，写说明${set.pictures.length ? `（${set.pictures.length} 张）` : ""}`, `Pictures and captions${set.pictures.length ? ` (${set.pictures.length})` : ""}`)} done={set.pictures.length >= 3 && set.pictures.every((row) => row.caption && !row.refused)}><TrainPictures detail={detail} locked={locked} onChanged={found.reload} /></Step>
      <Step mark={3} title={l("在哪里练", "Where to train it")} done={false}><Start detail={detail} locked={locked} change={change} onDetail={setNewer} onReload={found.reload} /></Step>
    </ol>
  </div>;
}
