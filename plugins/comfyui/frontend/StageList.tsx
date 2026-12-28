/** The workflow stage by stage: what each one is, with its numbers, and everything about it changed in place. */
import { Fragment, useEffect, useId, useRef } from "react";
import { ChevronDown, Dices, Plus, Replace, Trash2, Waves } from "lucide-react";
import type { Problem } from "./api";
import type { Bench } from "./bench";
import type { Setting, SettingKey, Stage } from "./flowApi";
import { costWords, keyHint, keyName, MARKS, RESTORERS, stageFacts, stageMeaning, stageTitle } from "./flowWords";
import { useTr } from "./i18n";
import { FileValue } from "./NodeFinder";
import { remember, useMemory, useStudio } from "./studio";
import { Button, IconButton, NumberInput } from "./ui";

/** What a person would sensibly choose; the node itself allows far more. */
const RANGE: Readonly<Partial<Record<SettingKey, [min: number, max: number, step: number]>>> = { steps: [1, 60, 1], cfg: [1, 12, 0.1], denoise: [0.05, 1, 0.01], strength: [0, 2, 0.05], grow: [0.5, 4, 0.1], amount: [0, 10, 0.1], batch: [1, 8, 1] };
const FIRST: readonly SettingKey[] = ["prompt", "negative", "file", "denoise", "steps", "cfg", "width", "height", "grow", "length", "batch", "sampler", "scheduler", "method", "strength", "amount", "start", "end", "seed"];

function Field({ setting, stage, bench }: { setting: Setting; stage: Stage; bench: Bench }) {
  const { l, pick } = useTr(), { workflow } = useMemory(), id = useId(), { key, value } = setting, hint = keyHint(key, pick), range = RANGE[key], set = (next: string | number | boolean): void => bench.set(setting, next);
  // LoRAs of one stage are told apart by their files.
  const file = key === "strength" ? stage.models.find((row) => row.node === setting.node)?.file : undefined, name = file ? file.replace(/^.*[\\/]/u, "").replace(/\.\w+$/u, "") : keyName(key, pick);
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

export function StageList({ bench, active, onSwap, onAdd, onLora, onRemove, busy }: { bench: Bench; /** The node ComfyUI works on. */ active: { node: string; words: string } | null; onSwap(stage: Stage): void; onAdd(stage: Stage): void; onLora(stage: Stage): void; onRemove(stage: Stage): void; busy: boolean }) {
  const { l, locale, pick } = useTr(), { status, models } = useStudio(), { stage: open } = useMemory(), list = useRef<HTMLOListElement>(null), first = useRef(true), stages = (bench.flow?.stages ?? []).filter((stage) => stage.kind !== "look"), samples = stages.filter((stage) => stage.kind === "sample").length;
  // Opened from the figure above or from a problem: bring it into view.
  useEffect(() => { if (!first.current && open) list.current?.querySelector("[data-open]")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); first.current = false; }, [open]);
  /** Restorers and later passes of a video model are part of a recipe and have no stand-in. */
  const swaps = (stage: Stage): boolean => { const later = (stage.noise?.from ?? 1) < 0.995; return stage.noise!.to < 0.01 && !(later && stage.settings.some((row) => row.key === "start")) && !(stage.family && RESTORERS.has(stage.family)) && !(later && stage.family !== null && !models?.recipes.some((row) => row.family === stage.family && row.redraws)); };
  const wrong = (stage: Stage): Problem[] => bench.problems.filter((row) => row.nodeId && stage.nodes.includes(row.nodeId)), fresh = new Set(bench.diff ? [...bench.diff.added, ...bench.diff.changed.map((row) => row.node)] : []);
  /** Something can go in behind every stage that leaves a picture. */
  const joins = (stage: Stage, next: Stage | undefined): boolean => next !== undefined && (stage.kind === "decode" || stage.kind === "finish" || stage.kind === "sample" && next.kind !== "decode" && next.kind !== "sample" && !(stage.noise && stage.noise.to > 0.01));
  return <ol className="xn-cu-stages" ref={list}>{stages.map((stage, index) => {
    const on = open === stage.id, bad = wrong(stage), running = active && stage.nodes.includes(active.node), main = stage.kind === "sample", settings = [...stage.settings].sort((a, b) => FIRST.indexOf(a.key) - FIRST.indexOf(b.key)), cost = costWords(stage, status.machine.vram, l), title = stageTitle(stage, l, samples < 2);
    return <Fragment key={stage.id}>
      <li data-kind={stage.kind} data-open={on || undefined} data-bad={bad.length > 0 || undefined} data-new={stage.nodes.some((node) => fresh.has(node)) || undefined} data-active={running || undefined}>
        <button type="button" className="xn-cu-stagerow" aria-expanded={on} onClick={() => remember({ stage: on ? null : stage.id })}>
          <i className="xn-ph-formula" aria-hidden="true">{MARKS[stage.kind]}</i>
          <span><strong>{title}{main && stage.name && <em>{stage.name}</em>}</strong><small>{running ? active.words : stageFacts(stage, l, locale)}</small></span>
          {main && stage.cost && samples > 1 && <b title={l("占整次时间的多少（估算）", "Part of the whole wait (estimated)")}>{Math.max(1, Math.round(stage.cost.share * 100))}%</b>}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {on && <div className="xn-cu-stagebody">
          <p>{stageMeaning(stage, l)}</p>
          {cost && <p className="xn-cu-hint" data-bad={stage.cost?.fit === "tight" || undefined}>{cost}</p>}
          {bad.map((row, at) => <p key={at} className="xn-cu-inspect__bad" role="alert">{pick(row.text)}</p>)}
          {settings.length > 0 && <div className="xn-cu-stagefields">{settings.map((setting) => <Field key={`${setting.node}.${setting.input}`} setting={setting} stage={stage} bench={bench} />)}</div>}
          {["load", "sample", "resize"].includes(stage.kind) && stage.models.length > 0 && <ul className="xn-cu-stagefiles">{stage.models.map((row) => <li key={`${row.node}${row.input}`}><code>{row.file}</code><small>models/{row.folder}</small></li>)}</ul>}
          {(main || stage.removable) && <div className="xn-cu-row">
            {main && swaps(stage) && <Button icon={<Replace size={13} aria-hidden="true" />} disabled={busy} onClick={() => onSwap(stage)}>{l("换模型", "Another model")}</Button>}
            {main && <Button icon={<Waves size={13} aria-hidden="true" />} disabled={busy} onClick={() => onLora(stage)}>{l("加 LoRA", "Add a LoRA")}</Button>}
            {stage.removable && <Button kind="quiet" icon={<Trash2 size={13} aria-hidden="true" />} disabled={busy} onClick={() => onRemove(stage)}>{l("拿掉这一段", "Take it out")}</Button>}
          </div>}
        </div>}
      </li>
      {joins(stage, stages[index + 1]) && <li className="xn-cu-stagejoin"><button type="button" disabled={busy} onClick={() => onAdd(stage)}><Plus size={12} aria-hidden="true" /><span>{l(`在「${title}」后面加一段`, `Add a stage behind "${title}"`)}</span></button></li>}
    </Fragment>;
  })}</ol>;
}
