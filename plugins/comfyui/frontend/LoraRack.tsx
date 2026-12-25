/** The LoRAs switched on for this run: how strong each is, its trigger words, and which others fit the model. */
import { useId, useRef, type ReactNode } from "react";
import { Check, ChevronDown, CircleHelp, PenLine, Plus, ShieldCheck, Sprout, Store, TriangleAlert, X } from "lucide-react";
import type { Params, Recipe } from "./api";
import { useTr, type Text } from "./i18n";
import { loraApi, type LoraRecord, type LoraUse } from "./loraApi";
import { remember, showLoras, useMemory, useRecipe, useStudio } from "./studio";
import { Button, IconButton, Notice, NumberInput, useLoad } from "./ui";
import "./rack.css";

/** ComfyUI writes sub-folders with the system's own slash; both forms are the same file. */
export const sameFile = (a: string, b: string): boolean => a.replaceAll("\\", "/") === b.replaceAll("\\", "/");
export const MAX_LORAS = 5;

/** What is switched on, with the single LoRA of older settings folded in. */
export function usesOf(params: Partial<Params> | null | undefined): LoraUse[] {
  const all = (params as { loras?: LoraUse[] } | null | undefined)?.loras ?? [];
  return params?.lora && !all.some((use) => use.name === params.lora) ? [{ name: params.lora, strength: params.loraStrength ?? 1 }, ...all] : all;
}
const change = (edit: (uses: LoraUse[]) => LoraUse[]): void => remember((now) => {
  const { lora: _lora, loraStrength: _strength, ...rest } = now.params, { loras: _loras, ...kept } = rest as Partial<Params> & { loras?: LoraUse[] }, next = edit(usesOf(now.params)).slice(0, MAX_LORAS);
  return { plan: null, params: (next.length ? { ...kept, loras: next } : kept) as Partial<Params> };
});

type Trouble = "missing" | "family" | "recipe" | null;
/** Why a LoRA can not act with this recipe. One whose model nobody knows is let through: only drawing can tell. */
function troubleOf(recipe: Recipe | null, name: string, records: readonly LoraRecord[] | null): Trouble {
  if (recipe && !recipe.takes.lora) return "recipe";
  if (!records || !recipe) return null;
  const record = records.find((row) => sameFile(row.file, name));
  return !record ? "missing" : record.families.length && !recipe.kin.some((id) => record.families.includes(id)) ? "family" : null;
}
/** The ones to send with a run. While the folder has not been read (`null`), all of them; the backend checks again. */
export const usableLoras = (recipe: Recipe | null, uses: readonly LoraUse[], records: readonly LoraRecord[] | null): LoraUse[] => uses.filter((use) => !troubleOf(recipe, use.name, records));

/** The folder's LoRAs, read again when a download ends. */
export function useLoraRecords() {
  const { status } = useStudio(), found = useLoad((signal) => loraApi.installed(signal), [status.downloads.filter((row) => row.state === "done").length, status.installation?.root ?? ""]);
  return { records: found.data?.loras ?? null, error: found.error, reload: found.reload };
}
/** Its own name, or the file's without folder and ending. */
export const loraName = (file: string, records: readonly LoraRecord[] | null): string => records?.find((row) => sameFile(row.file, file))?.name || (file.split(/[\\/]/u).pop() ?? file).replace(/\.safetensors$/iu, "");

const TRUST: Readonly<Record<LoraRecord["trust"], { name: Text; hint: Text; icon: typeof Check }>> = {
  reviewed: { name: { zh: "审查过", en: "Reviewed" }, hint: { zh: "文本模型看过，通过了", en: "A text model looked at it and passed it" }, icon: ShieldCheck },
  signed: { name: { zh: "你签字装的", en: "You signed" }, hint: { zh: "没有模型审查过，是你签了协议装的", en: "No model reviewed it; you signed and installed it" }, icon: PenLine },
  own: { name: { zh: "你自己练的", en: "Your own" }, hint: { zh: "用你自己的图片在这里练出来的", en: "Made here from your own pictures" }, icon: Sprout },
  unchecked: { name: { zh: "没审查过", en: "Not reviewed" }, hint: { zh: "是你自己放进文件夹的，这里没有检查过", en: "You put it in the folder yourself; it was not checked here" }, icon: CircleHelp },
};
function Trust({ record }: { record: LoraRecord }) {
  const { pick } = useTr(), mark = TRUST[record.trust], Icon = mark.icon;
  return <small className="xn-cu-rack__trust" data-trust={record.trust} title={pick(mark.hint)}><Icon size={12} aria-hidden="true" />{pick(mark.name)}</small>;
}

const said = (request: string, word: string): boolean => request.toLocaleLowerCase().includes(word.toLocaleLowerCase());
const say = (word: string): void => remember((now) => {
  const text = now.request.trimEnd();
  return said(text, word) ? {} : { request: !text ? word : `${text}${/[，,。.；;]$/u.test(text) ? " " : /\p{Script=Han}/u.test(text) ? "，" : ", "}${word}` };
});

function Row({ use, record, trouble, model }: { use: LoraUse; record: LoraRecord | undefined; trouble: Trouble; model: string }) {
  const { l } = useTr(), { request } = useMemory(), id = useId(), name = loraName(use.name, record ? [record] : null);
  const strength = (value: number): void => change((uses) => uses.map((row) => row.name === use.name ? { ...row, strength: value } : row));
  return <li className="xn-cu-rack__row" data-out={trouble ? "" : undefined}>
    <div className="xn-cu-rack__name"><strong title={use.name}>{name}</strong>{record && <Trust record={record} />}<IconButton label={l(`不用「${name}」`, `Switch off "${name}"`)} onClick={() => change((uses) => uses.filter((row) => row.name !== use.name))}><X size={14} aria-hidden="true" /></IconButton></div>
    <div className="xn-cu-rack__strength"><label htmlFor={id} title={l("强度", "Strength")}><i className="xn-ph-formula" aria-hidden="true">λ</i><span className="xn-cu-rack__sr">{l(`${name} 的强度`, `Strength of ${name}`)}</span></label>
      <input id={id} type="range" min={0} max={1.5} step={0.05} value={Math.min(1.5, Math.max(0, use.strength))} onChange={(event) => strength(Number(event.target.value))} />
      <NumberInput label={l(`${name} 的强度，可以填 -2 到 2`, `Strength of ${name}, from -2 to 2`)} value={use.strength} min={-2} max={2} step={0.05} onChange={strength} /></div>
    {trouble ? <p className="xn-cu-rack__why"><TriangleAlert size={13} aria-hidden="true" />{trouble === "missing" ? l("文件不在了，这次不会用它", "The file is gone, so it is left out") : trouble === "recipe" ? l("现在这个工作流不能加 LoRA，这次不会用它", "This recipe takes no LoRA, so it is left out") : l(`它不是给 ${model} 做的，这次不会用它`, `It was not made for ${model}, so it is left out`)}</p>
      : record && !record.families.length ? <p className="xn-cu-rack__why">{record.base ? l(`它的页面说是给 ${record.base} 的，底模对不上的话会出错`, `Its page says it is for ${record.base}; with another base model drawing may fail`) : l("不知道它是给哪个模型做的，不合适的话会出错", "It is not known which model it was made for; drawing may fail")}</p> : null}
    {!trouble && !!record?.triggers.length && <div className="xn-cu-rack__words" role="group" aria-label={l("触发词，点一下加进描述", "Trigger words; press to add one to your text")}>
      <small>{l("触发词", "Trigger words")}</small>{[...new Set(record.triggers)].slice(0, 12).map((word) => { const there = said(request, word); return <button key={word} type="button" disabled={there} title={there ? l("描述里已经有了", "Already in your text") : l(`把「${word}」加进描述`, `Add "${word}" to your text`)} onClick={() => say(word)}>{there ? <Check size={11} aria-hidden="true" /> : <Plus size={11} aria-hidden="true" />}<span>{word}</span></button>; })}</div>}
  </li>;
}

function Rack({ found }: { found: ReturnType<typeof useLoraRecords> }) {
  const { l } = useTr(), { params } = useMemory(), { recipe } = useRecipe(), { models } = useStudio(), { records, error, reload } = found, uses = usesOf(params), full = uses.length >= MAX_LORAS;
  const nameOf = (family: string): string => models?.families.find((row) => row.id === family)?.name ?? family, model = recipe ? nameOf(recipe.family) : "";
  const rest = (records ?? []).filter((row) => !uses.some((use) => use.name === row.file)), fits = rest.filter((row) => !troubleOf(recipe, row.file, records)), others = recipe?.takes.lora ? rest.filter((row) => !fits.includes(row)) : [];
  return <div className="xn-cu-rack">
    {uses.length ? <ul className="xn-cu-rack__on">{uses.map((use) => <Row key={use.name} use={use} record={records?.find((row) => sameFile(row.file, use.name))} trouble={troubleOf(recipe, use.name, records)} model={model} />)}</ul>
      : <p className="xn-cu-hint">{recipe && !recipe.takes.lora ? l("现在这个工作流不能加 LoRA。", "This recipe takes no LoRA.") : records && !rest.length ? l("还没有 LoRA。它是一个小文件，给模型加一种画风或一个人物。", "No LoRA yet. It is a small file that gives the model a style or a character.") : l("现在没有用 LoRA。", "No LoRA is switched on.")}</p>}
    {error && <Notice tone="error" action={<Button onClick={reload}>{l("再试一次", "Try again")}</Button>}>{error}</Notice>}
    {recipe?.takes.lora && fits.length > 0 && <section><h4>{l("加一个", "Add one")}{full && <small>{l(`最多同时用 ${MAX_LORAS} 个`, `At most ${MAX_LORAS} at once`)}</small>}</h4>
      <ul className="xn-cu-rack__list">{fits.map((row) => <li key={row.file}><button type="button" disabled={full} title={row.file} onClick={() => change((now) => now.length >= MAX_LORAS ? now : [...now, { name: row.file, strength: row.strength }])}><Plus size={13} aria-hidden="true" /><span>{loraName(row.file, records)}</span><Trust record={row} /></button></li>)}</ul></section>}
    {others.length > 0 && <details><summary>{l(`给别的模型的 ${others.length} 个`, `${others.length} for other models`)}</summary>
      <ul className="xn-cu-rack__list">{others.map((row) => <li key={row.file} title={row.file}><span>{loraName(row.file, records)}</span><small>{l(`给 ${row.families.map(nameOf).join("、")} 做的，${model} 用不了`, `Made for ${row.families.map(nameOf).join(", ")}; ${model} can not use it`)}</small></li>)}</ul></details>}
    {/* The market opens at the model that is in use now. */}
    <Button kind="quiet" icon={<Store size={14} aria-hidden="true" />} onClick={() => showLoras(recipe?.family ?? null)}>{l("去 LoRA 市场", "Open the LoRA market")}</Button>
  </div>;
}

/** The full rack, for the settings. */
export const LoraRack = (): ReactNode => <Rack found={useLoraRecords()} />;

/** The rack behind a small button in the composer's quick row. */
export function LoraChip() {
  const { l } = useTr(), { params } = useMemory(), { recipe } = useRecipe(), found = useLoraRecords(), ref = useRef<HTMLDetailsElement>(null), uses = usesOf(params), good = usableLoras(recipe, uses, found.records);
  if (!recipe?.takes.lora && !uses.length) return null;
  return <details ref={ref} className="xn-cu-menu xn-cu-rackmenu" onKeyDown={(event) => { if (event.key === "Escape" && ref.current?.open) { event.stopPropagation(); ref.current.open = false; ref.current.querySelector("summary")?.focus(); } }}>
    <summary aria-label={l(`LoRA，用着 ${good.length} 个${uses.length > good.length ? `，另有 ${uses.length - good.length} 个用不了` : ""}`, `LoRA, ${good.length} in use${uses.length > good.length ? `, ${uses.length - good.length} left out` : ""}`)}>LoRA{good.length > 0 && ` · ${good.length}`}{uses.length > good.length && <TriangleAlert size={12} aria-hidden="true" />}<ChevronDown size={13} aria-hidden="true" /></summary>
    <div><Rack found={found} /></div>
  </details>;
}
