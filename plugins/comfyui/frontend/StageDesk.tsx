/** Under the canvas, for the workflow that is still to be drawn: one stage with everything about it changed in place. */
import { useId, type ReactNode } from "react";
import { Dices, Plus, Replace, Trash2, Waves } from "lucide-react";
import type { Problem } from "./api";
import type { Bench } from "./bench";
import { lorasOf, type Changed } from "./stations";
import type { Setting, SettingKey, Stage } from "./flowApi";
import { costWords, keyHint, keyName, RESTORERS, stageMeaning } from "./flowWords";
import { useTr } from "./i18n";
import { loraName, useLoraRecords } from "./LoraRack";
import { FileValue } from "./NodeFinder";
import { clears, remember, useMemory, useStudio } from "./studio";
import { Button, IconButton, NumberInput, Switch } from "./ui";

/** What a person would sensibly choose; the node itself allows far more. */
const RANGE: Readonly<Partial<Record<SettingKey, [min: number, max: number, step: number]>>> = { steps: [1, 60, 1], cfg: [1, 12, 0.1], denoise: [0.05, 1, 0.01], strength: [0, 2, 0.05], grow: [0.5, 4, 0.1], amount: [0, 10, 0.1], batch: [1, 8, 1] };
const FIRST: readonly SettingKey[] = ["prompt", "negative", "file", "denoise", "steps", "cfg", "width", "height", "grow", "length", "batch", "sampler", "scheduler", "method", "strength", "amount", "start", "end", "seed"];

export function Field({ setting, stage, bench }: { setting: Setting; stage: Stage; bench: Bench }) {
  const { l, pick } = useTr(), { workflow } = useMemory(), { records } = useLoraRecords(), id = useId(), { key, value } = setting, hint = keyHint(key, pick), range = RANGE[key], set = (next: string | number | boolean): void => bench.set(setting, next);
  // LoRAs of one stage are told apart by their files.
  const file = key === "strength" ? stage.models.find((row) => row.node === setting.node)?.file : undefined, name = file ? loraName(file, records) : keyName(key, pick);
  const fresh = key === "seed" && bench.from !== "plan" && (bench.from === "form" || !workflow?.keepSeed);
  return <div className="xn-cu-stagefield" data-wide={key === "prompt" || key === "negative" || key === "file" || undefined}>
    <label htmlFor={id} title={file}>{name}</label>
    <div>
      {key === "file" ? <FileValue id={id} value={String(value)} video={setting.input !== "image"} onChange={set} />
        : key === "prompt" || key === "negative" ? <textarea id={id} rows={key === "prompt" ? 3 : 2} value={String(value)} placeholder={key === "prompt" ? l("和左边写的一样；这里改了，左边也会跟着变", "The same as on the left; both change together") : undefined} onChange={(event) => set(event.target.value)} />
        : key === "seed" ? <><input id={id} className="xn-cu-number" type="text" inputMode="numeric" placeholder={l("每次随机", "Random each time")} value={fresh ? "" : String(value)} onChange={(event) => { const digits = event.target.value.replace(/\D/gu, "").slice(0, 15); if (digits) set(Number(digits)); else if (bench.from === "own") remember((now) => ({ workflow: now.workflow && { ...now.workflow, keepSeed: false } })); }} />
          {!fresh && bench.from === "own" && <IconButton label={l("每次换一个新的", "A new one each time")} onClick={() => remember((now) => ({ workflow: now.workflow && { ...now.workflow, keepSeed: false } }))}><Dices size={14} aria-hidden="true" /></IconButton>}</>
        : setting.options ? <select id={id} value={String(value)} onChange={(event) => set(setting.options!.find((option) => String(option) === event.target.value) ?? event.target.value)}>{!setting.options.some((option) => String(option) === String(value)) && <option>{String(value)}</option>}{setting.options.map((option) => <option key={String(option)}>{String(option)}</option>)}</select>
        : typeof value === "number" ? <>{range && value >= range[0] && value <= range[1] && <input type="range" aria-label={name} min={range[0]} max={range[1]} step={range[2]} value={value} onChange={(event) => set(Number(event.target.value))} />}<NumberInput id={id} value={value} min={setting.min ?? 0} {...(setting.max !== undefined ? { max: setting.max } : {})} step={range?.[2] ?? setting.step ?? 1} onChange={(next) => set(Number.isInteger(setting.step ?? 1) && Number.isInteger(value) && !range ? Math.round(next) : next)} /></>
        : <input id={id} value={String(value)} onChange={(event) => set(event.target.value)} />}
    </div>
    {hint && <p>{hint}</p>}
  </div>;
}

const plain = (value: string | number | boolean): string => typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value).replace(/^.*[\\/]/u, "").replace(/\.safetensors\b/giu, "") || "—";
export function StageDesk({ stage, title, trail, bench, busy, changed, onAdd, onSwap, onLora, onRemove, onDrop }: { /** Puts another stage behind it, where one can go. */ onAdd?: () => void; stage: Stage; title: string; /** The small steps of the open picture, in place of a heading. */ trail: ReactNode; bench: Bench; busy: boolean; /** Against the last time it was drawn. */ changed: readonly Changed[]; onSwap(): void; onLora(): void; onRemove(): void; /** Takes a LoRA out; its loader is named. */ onDrop(node: string): void }) {
  const { l, pick } = useTr(), { status, models } = useStudio(), { records } = useLoraRecords(), { workflow } = useMemory(), main = stage.kind === "sample", cost = costWords(stage, status.machine.vram, l), bad: Problem[] = bench.problems.filter((row) => row.nodeId && stage.nodes.includes(row.nodeId));
  /** Restorers and later passes of a video model are part of a recipe and have no stand-in. */
  const later = (stage.noise?.from ?? 1) < 0.995, swaps = main && stage.noise!.to < 0.01 && !(later && stage.settings.some((row) => row.key === "start")) && !(stage.family && RESTORERS.has(stage.family)) && !(later && stage.family !== null && !models?.recipes.some((row) => row.family === stage.family && row.redraws));
  const strengths = bench.flow?.stages.flatMap((row) => row.settings.filter((item) => item.key === "strength").map((setting) => ({ setting, stage: row }))) ?? [], loras = main ? lorasOf(stage).map((row) => ({ ...row, name: loraName(row.file, records), at: strengths.find((item) => item.setting.node === row.node) })) : [], settings = [...stage.settings].sort((a, b) => FIRST.indexOf(a.key) - FIRST.indexOf(b.key));
  return <section className="xn-cu-dock" data-desk aria-label={title}>
    <header><div>{trail}<h3>{title}{main && stage.name && <em>{stage.name}</em>}</h3><p>{stageMeaning(stage, l)}</p></div></header>
    {changed.length > 0 && <p className="xn-cu-dock__changed"><small>{l("和上次比", "Since last time")}</small>{changed.map((row) => <span key={row.key}>{row.key === "model" ? l("模型", "Model") : row.key === "lora" ? "LoRA" : keyName(row.key, pick)} <s>{plain(row.from)}</s> → <b>{plain(row.to)}</b></span>)}</p>}
    {bad.map((row, at) => <p key={at} className="xn-cu-inspect__bad" role="alert">{pick(row.text)}</p>)}
    <div className="xn-cu-dock__desk">
      {main && <aside>
        <p className="xn-cu-dock__model"><small>{l("模型", "Model")}</small><strong>{stage.name ?? l("没见过的模型", "An unknown model")}</strong></p>
        {loras.length > 0 && <ul className="xn-cu-dock__loras">{loras.map((row) => <li key={`${row.node}${row.file}`}><strong title={row.file}>{row.name}</strong>
          {row.at && <><input type="range" aria-label={l(`「${row.name}」的强度`, `Strength of "${row.name}"`)} min={0} max={1.5} step={0.05} value={Number(row.at.setting.value)} onChange={(event) => bench.set(row.at!.setting, Number(event.target.value))} /><span className="xn-ph-formula" aria-hidden="true">λ</span><NumberInput value={Number(row.at.setting.value)} min={-2} max={2} step={0.05} label={l("强度", "Strength")} onChange={(next) => bench.set(row.at!.setting, next)} /></>}
          <IconButton label={l(`拿掉「${row.name}」`, `Take "${row.name}" out`)} disabled={busy} onClick={() => onDrop(row.node)}><Trash2 size={14} aria-hidden="true" /></IconButton></li>)}</ul>}
        <div className="xn-cu-row">
          {swaps && <Button icon={<Replace size={13} aria-hidden="true" />} disabled={busy} onClick={onSwap}>{l("换模型", "Another model")}</Button>}
          <Button icon={<Waves size={13} aria-hidden="true" />} disabled={busy} onClick={onLora}>{l("加 LoRA", "Add a LoRA")}</Button>
          {onAdd && <Button icon={<Plus size={13} aria-hidden="true" />} disabled={busy} title={l("再采一次、放大、修复或做成视频", "Sample again, enlarge, restore or animate")} onClick={onAdd}>{l("后面加一段", "Add a stage behind it")}</Button>}
          {stage.removable && <Button kind="quiet" icon={<Trash2 size={13} aria-hidden="true" />} disabled={busy} onClick={onRemove}>{l("拿掉这一段", "Take it out")}</Button>}
        </div>
      </aside>}
      <div className="xn-cu-dock__fields">
        {settings.length > 0 && <div className="xn-cu-stagefields">{settings.map((setting) => <Field key={`${setting.node}.${setting.input}`} setting={setting} stage={stage} bench={bench} />)}</div>}
        {["load", "resize"].includes(stage.kind) && stage.models.length > 0 && <ul className="xn-cu-stagefiles">{stage.models.map((row) => <li key={`${row.node}${row.input}`}><code>{row.file}</code><small>models/{row.folder}</small></li>)}</ul>}
        {main && (stage.pass ?? 1) > 1 && workflow && (bench.flow?.parts ?? 1) > 1 && <div className="xn-cu-stagefield"><span>{l("画之前先清空显存", "Clear the memory first")}</span><div><Switch label={l("画之前先清空显存", "Clear the memory first")} checked={clears(workflow, bench.flow)} onChange={(clear) => remember((now) => ({ workflow: now.workflow && { ...now.workflow, clear } }))} /></div><p>{workflow.clear === undefined && bench.flow!.crowded ? l("这几个模型一起放不进内存，所以自动打开了。", "Switched on by itself, because these models do not fit into memory together.") : l("前一段的模型彻底让出显存和内存，再换这一段的上场。小显卡用得上，会慢一点。", "The model of the stage before leaves the card and the RAM before this one comes on. For small cards; a little slower.")}</p></div>}
        {cost && <p className="xn-cu-hint" data-bad={stage.cost?.fit === "tight" || undefined}>{cost}</p>}
        {!main && stage.removable && <div className="xn-cu-row"><Button kind="quiet" icon={<Trash2 size={13} aria-hidden="true" />} disabled={busy} onClick={onRemove}>{l("拿掉这一段", "Take it out")}</Button></div>}
      </div>
    </div>
  </section>;
}
