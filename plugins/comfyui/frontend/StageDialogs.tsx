/** Dialogs that change a workflow: another model for a stage, a new stage, a LoRA, a name to keep it under. */
import { useId, useState, type ReactNode } from "react";
import { Check, Save } from "lucide-react";
import type { Graph, Recipe, Task } from "./api";
import { flowApi, type OwnFlow, type Stage, type Step } from "./flowApi";
import { byUse, familyName, passName, RESTORERS } from "./flowWords";
import { gigabytes, useTr } from "./i18n";
import { loraName, useLoraRecords } from "./LoraRack";
import { fitSentence, scoreWords } from "./modelWords";
import { useStudio } from "./studio";
import { Button, Choice, Dialog, Notice, NumberInput, Switch, useAction } from "./ui";

/** Models to choose from, with what each asks of this computer. */
export function ModelPick({ rows, value, onChange }: { rows: readonly Recipe[]; value: string | null; onChange(id: string): void }) {
  const { l } = useTr(), { models } = useStudio(), [query, setQuery] = useState(""), shown = rows.filter((row) => `${familyName(models, row)} ${row.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="xn-cu-modelpick">
    {rows.length > 8 && <input type="search" className="xn-cu-search" value={query} aria-label={l("找模型", "Search models")} placeholder={l("找模型，例如 Krea、Z-Image", "Search, such as Krea or Z-Image")} onChange={(event) => setQuery(event.target.value)} />}
    <ul role="radiogroup" aria-label={l("模型", "Model")}>{shown.map((row) => <li key={row.id}><button type="button" role="radio" aria-checked={row.id === value} onClick={() => onChange(row.id)}>
      <strong>{familyName(models, row)}</strong><em data-ready={row.ready || undefined}>{row.ready ? l("已下载", "Downloaded") : l(`下载 ${gigabytes(row.missingBytes)}`, `${gigabytes(row.missingBytes)} to get`)}</em>
      <small>{[models && fitSentence(row, models.machine, l), scoreWords(row, l)].filter(Boolean).join(" · ")}</small></button></li>)}</ul>
    {!shown.length && <p className="xn-cu-hint">{l("没有符合的模型。", "No model matches.")}</p>}
  </div>;
}

export function SwapDialog({ stage, onPick, onClose, busy, error }: { stage: Stage; onPick(recipe: string): void; onClose(): void; busy: boolean; error: ReactNode }) {
  const { l } = useTr(), { models } = useStudio(), later = (stage.noise?.from ?? 1) < 0.995, now = models?.recipes.find((row) => row.family === stage.family), film = models?.families.find((row) => row.id === stage.family)?.kind === "video", restores = !!stage.family && RESTORERS.has(stage.family), start = now?.task ?? "t2i";
  const rows = byUse(models, (row) => later ? row.redraws : restores ? row.task === (film ? "vupscale" : "upscale") : row.task === start), [value, setValue] = useState<string | null>(null);
  return <Dialog wide title={l(`「${passName(stage.pass ?? 1, l)}」换成哪个模型`, `Another model for "${passName(stage.pass ?? 1, l)}"`)} onClose={onClose} footer={<><span>{l("提示词、大小和重画的程度照旧，步数和采样器换成新模型自己的。", "Words, size and how much is redrawn stay; steps and sampler become the new model's own.")}</span><Button onClick={onClose}>{l("不换了", "Cancel")}</Button><Button kind="main" disabled={!value} busy={busy} onClick={() => value && onPick(value)}>{l("换上", "Use it")}</Button></>}>
    <ModelPick rows={rows.filter((row) => row.family !== stage.family)} value={value} onChange={setValue} />{error}
  </Dialog>;
}

type Kind = "redraw" | "enlarge" | "restore" | "sharpen" | "animate" | "film";
export function AddDialog({ after, video, onAdd, onClose, busy, error }: { after: string; /** What comes out there is a video. */ video: boolean; onAdd(step: Step): void; onClose(): void; busy: boolean; error: ReactNode }) {
  const { l } = useTr(), { models } = useStudio(), [kind, setKind] = useState<Kind>(video ? "film" : "redraw"), [recipe, setRecipe] = useState<string | null>(null), [denoise, setDenoise] = useState(0.35), [grow, setGrow] = useState("1"), [latent, setLatent] = useState(false), [tiles, setTiles] = useState(false), [model, setModel] = useState(true), id = useId();
  const kinds: readonly { id: Kind; mark: string; name: string; text: string }[] = video ? [{ id: "film", mark: "×", name: l("放大视频", "Enlarge the video"), text: l("一段一段修复放大，时间会多不少。", "Restored and enlarged a stretch at a time; it takes a good while longer.") }] : [
    { id: "redraw", mark: "σ", name: l("再采一次", "Sample again"), text: l("加一点噪点，用另一个（或同一个）模型再画一遍，细节和质感会变好。", "Adds some noise and draws again with another model, or the same one, for better detail and texture.") },
    { id: "enlarge", mark: "×", name: l("放大", "Enlarge"), text: l("只变大，不重画，几秒钟的事。", "Only larger, nothing drawn anew; a matter of seconds.") },
    { id: "restore", mark: "∇", name: l("修复放大", "Restore and enlarge"), text: l("放大的同时补细节，不看提示词，内容基本不变。", "Enlarges and restores detail without reading the prompt, so the content hardly changes.") },
    { id: "sharpen", mark: "∂", name: l("锐化", "Sharpen"), text: l("让边缘利落一点，不花时间。", "Crisper edges, at no cost in time.") },
    { id: "animate", mark: "ẋ", name: l("让它动起来", "Animate it"), text: l("把画好的图当第一帧做成视频，时间会多很多。", "Uses the picture as the first frame of a clip; it takes much longer.") },
  ];
  const quick = (row: Recipe): number => Number(row.defaults.steps > 12), rows = kind === "redraw" ? byUse(models, (row) => row.redraws).sort((a, b) => Number(b.ready) - Number(a.ready) || quick(a) - quick(b)) : kind === "restore" ? byUse(models, (row) => row.task === "upscale") : kind === "animate" ? byUse(models, (row) => row.task === "i2v") : kind === "film" ? byUse(models, (row) => row.task === "vupscale") : [], chosen = rows.find((row) => row.id === recipe) ?? rows[0] ?? null, times = Number(grow);
  const step = (): Step | null => kind === "sharpen" ? { do: "sharpen", strength: 0.4 } : kind === "enlarge" ? { do: "enlarge", grow: times > 1 ? times : 2, ...(model ? { with: "esrgan_x4" } : {}) } : !chosen ? null : kind === "redraw" ? { do: "redraw", recipe: chosen.id, denoise, grow: times, by: latent ? "latent" : "picture", ...(tiles && !latent ? { tiles: true } : {}) } : { do: "through", recipe: chosen.id, ...(kind === "animate" ? {} : { set: { scale: times > 1 ? times : 2 } }) };
  const sizes = <Choice small label={l("放大多少", "How much larger")} value={kind === "redraw" || times > 1 ? grow : "2"} onChange={setGrow} options={(kind === "redraw" ? ["1", "1.5", "2", "3"] : ["1.5", "2", "3", "4"]).map((row) => ({ id: row, label: row === "1" ? l("不放大", "Same size") : `×${row}` }))} />;
  return <Dialog wide title={l(`在「${after}」后面加一段`, `Add a stage behind "${after}"`)} onClose={onClose} footer={<><span>{kind === "redraw" ? l("加进去以后每一项都还能改，不满意可以拿掉或撤销。", "Everything can still be changed afterwards, and taken out again or undone.") : ""}</span><Button onClick={onClose}>{l("不加了", "Cancel")}</Button><Button kind="main" busy={busy} disabled={!step()} onClick={() => { const next = step(); if (next) onAdd(next); }}>{l("加进去", "Add it")}</Button></>}>
    <ul className="xn-cu-kinds" role="radiogroup" aria-label={l("加什么", "What to add")}>{kinds.map((row) => <li key={row.id}><button type="button" role="radio" aria-checked={row.id === kind} onClick={() => { setKind(row.id); setRecipe(null); setGrow(row.id === "redraw" ? "1" : "2"); }}><i className="xn-ph-formula" aria-hidden="true">{row.mark}</i><span><strong>{row.name}</strong><small>{row.text}</small></span></button></li>)}</ul>
    {kind === "redraw" && <div className="xn-cu-stagefields">
      <div className="xn-cu-stagefield" data-wide><label htmlFor={id}>{l("重画多少（denoise）", "How much to redraw (denoise)")}</label><div><input type="range" aria-label={l("重画多少", "How much to redraw")} min={0.05} max={0.9} step={0.01} value={denoise} onChange={(event) => setDenoise(Number(event.target.value))} /><NumberInput id={id} value={denoise} min={0.01} max={1} step={0.01} onChange={setDenoise} /></div>
        <p>{denoise <= 0.25 ? l("几乎和上一张一样，只补一点细节", "Almost the same picture with a little more detail") : denoise <= 0.45 ? l("构图不变，质感换成这个模型的；大多数人用这一段", "Same layout with this model's texture; where most people are") : denoise <= 0.65 ? l("会改动细节，脸可能变样", "Details change, and faces may") : l("差不多是重新画，只留大概的构图", "Nearly a new picture that keeps only the rough layout")}</p></div>
      <div className="xn-cu-stagefield" data-wide><span>{l("先放大多少", "Enlarge first")}</span><div>{sizes}</div><p>{l("放大以后再采样，新的细节是画出来的，不是拉出来的。越大越慢，也越吃显存。", "Detail is then drawn at the larger size and not stretched. Larger is slower and needs more memory.")}</p></div>
      <div className="xn-cu-stagefield" data-wide><span>{l("在潜空间放大", "Enlarge the latent")}</span><div><Switch checked={latent} label={l("在潜空间放大", "Enlarge the latent")} onChange={(next) => { setLatent(next); if (next) setTiles(false); }} /></div><p>{l("细节变化更多，denoise 太低会糊，一般配 0.5 左右。不懂就别开。", "Changes detail more, and turns soft when denoise is low; usually goes with about 0.5. Leave it off when in doubt.")}</p></div>
      {!latent && <div className="xn-cu-stagefield" data-wide><span>{l("分块画", "Draw in tiles")}</span><div><Switch checked={tiles} label={l("分块画", "Draw in tiles")} onChange={setTiles} /></div><p>{l("把大图切成 1024 的小块一块一块画，显存只看一块。重画多了，每块会各画各的，建议 0.3 以下。", "Cuts a large picture into tiles of 1024 and draws one after another, so memory only has to hold one. With much redrawing every tile goes its own way; stay below 0.3.")}</p></div>}
    </div>}
    {(kind === "enlarge" || kind === "restore" || kind === "film") && <div className="xn-cu-row"><span>{l("放大多少", "How much larger")}</span>{sizes}</div>}
    {kind === "enlarge" && <label className="xn-cu-accept"><input type="checkbox" checked={model} onChange={(event) => setModel(event.target.checked)} /><span>{l("用 Real-ESRGAN 放大（67 MB，边缘更清楚）。不勾就是普通拉大。", "Use Real-ESRGAN (67 MB, cleaner edges). Without it the picture is simply stretched.")}</span></label>}
    {rows.length > 0 && <><h4 className="xn-cu-dialog__sub">{l("用哪个模型", "Which model")}</h4><ModelPick rows={rows} value={chosen?.id ?? null} onChange={setRecipe} /></>}
    {error}
  </Dialog>;
}

export function LoraDialog({ stage, onPick, onClose, busy, error }: { stage: Stage; onPick(name: string, strength: number): void; onClose(): void; busy: boolean; error: ReactNode }) {
  const { l } = useTr(), { models } = useStudio(), { records } = useLoraRecords(), recipe = models?.recipes.find((row) => row.family === stage.family), [name, setName] = useState<string | null>(null), [strength, setStrength] = useState(0.8), kin = recipe?.kin ?? (stage.family ? [stage.family] : []);
  // One nobody knows the model of is offered as well, and says so.
  const rows = (records ?? []).filter((row) => !row.families.length || row.families.some((id) => kin.includes(id))).sort((a, b) => Number(!a.families.length) - Number(!b.families.length));
  return <Dialog title={l(`给「${passName(stage.pass ?? 1, l)}」加 LoRA`, `A LoRA for "${passName(stage.pass ?? 1, l)}"`)} onClose={onClose} footer={<><Button onClick={onClose}>{l("不加了", "Cancel")}</Button><Button kind="main" busy={busy} disabled={!name} onClick={() => name && onPick(name, strength)}>{l("加进去", "Add it")}</Button></>}>
    <p className="xn-cu-hint">{l(`只列适合 ${stage.name ?? "这个模型"} 的。触发词要自己写进提示词。`, `Only those that suit ${stage.name ?? "this model"}. Trigger words go into the prompt yourself.`)}</p>
    {records && !rows.length && <Notice>{l("还没有适合它的 LoRA，到「LoRA」页可以找。", "There is none for it yet; look on the LoRA page.")}</Notice>}
    <ul className="xn-cu-find">{rows.map((row) => <li key={row.file}><button type="button" aria-pressed={row.file === name} onClick={() => { setName(row.file); setStrength(row.strength || 0.8); }}><strong>{loraName(row.file, records)}{row.file === name && <Check size={13} aria-hidden="true" />}</strong><small>{[row.triggers[0], !row.families.length && l("不确定合不合", "not sure it fits"), row.trust === "unchecked" && l("没审查过", "not reviewed")].filter(Boolean).join(" · ")}</small></button></li>)}</ul>
    {name && <div className="xn-cu-row"><span>λ</span><input type="range" aria-label={l("强度", "Strength")} min={0} max={1.5} step={0.05} value={strength} onChange={(event) => setStrength(Number(event.target.value))} /><NumberInput value={strength} min={-2} max={2} step={0.05} label={l("强度", "Strength")} onChange={setStrength} /></div>}
    {error}
  </Dialog>;
}

/** Keeps a workflow on the user's shelf, as a new one or in place of the one it came from. */
export function KeepDialog({ graph, title, task, base, saved, onKept, onClose }: { graph: Graph; title: string; task: Task; base: { title: string; graph: Graph } | null; saved: string | null; onKept(row: OwnFlow): void; onClose(): void }) {
  const { l } = useTr(), act = useAction(), [name, setName] = useState(title), [note, setNote] = useState(""), keep = (id?: string): void => { void act.run(id ? "over" : "new", async () => { onKept((await flowApi.save({ ...(id ? { id } : {}), title: name.trim(), ...(note.trim() ? { note: note.trim() } : {}), task, graph, base })).workflow); }); };
  return <Dialog title={l("存成我的工作流", "Keep it as my own workflow")} onClose={onClose} footer={<>{saved && <Button busy={act.busy === "over"} disabled={!name.trim()} onClick={() => keep(saved)}>{l("盖掉原来那份", "Replace the saved one")}</Button>}<Button kind="main" icon={<Save size={14} aria-hidden="true" />} busy={act.busy === "new"} disabled={!name.trim()} onClick={() => keep()}>{saved ? l("另存一份", "Save as another") : l("存起来", "Keep it")}</Button></>}>
    <label className="xn-cu-field"><span>{l("名字", "Name")}</span><input value={name} maxLength={80} data-autofocus onChange={(event) => setName(event.target.value)} /></label>
    <label className="xn-cu-field"><span>{l("备注（可不写）", "Note (optional)")}</span><textarea rows={2} value={note} maxLength={600} placeholder={l("什么时候用它、哪里改过", "When to use it, what was changed")} onChange={(event) => setNote(event.target.value)} /></label>
    <p className="xn-cu-hint">{l("存的是整个工作流和现在的设置，放在「工作流」页的「我的」里，只在这台电脑上。", "The whole workflow with its settings is kept, under \"Mine\" on the Workflows page, on this computer only.")}</p>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
  </Dialog>;
}
