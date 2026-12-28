/**
 * A line of one's own. How often a picture is drawn and by which model is left open: a place stays dotted until somebody
 * chooses for it, and a place nobody chose for is not drawn. The settings are changed on the canvas afterwards.
 */
import { useRef, useState } from "react";
import { ArrowRight, Download, Plus, X } from "lucide-react";
import { useWidth } from "../../_shared/frontend/physics";
import type { Recipe } from "./api";
import { openWorkflow } from "./bench";
import { flowApi, type Start, type Step } from "./flowApi";
import { byUse, familyName, passName } from "./flowWords";
import { gigabytes, useTr } from "./i18n";
import { cloud } from "./Sketch";
import { ModelPick } from "./StageDialogs";
import { currentMemory, remember, useMemory, useStudio, type LinePick } from "./studio";
import { outline, wavePath } from "./terrain";
import { Button, Dialog, IconButton, Notice, useAction } from "./ui";

const GROUND = 116, HIGH = 88, LEAD = 96, MOST = 4;
/** GB beside the models that the system and everything else open need. */
const ELSE = 6;

export function OwnLine() {
  const { l, locale } = useTr(), { models, getModels } = useStudio(), { line } = useMemory(), act = useAction(), box = useRef<HTMLDivElement>(null), full = useWidth(box), [asking, setAsking] = useState<number | null>(null), wide = full >= 560;
  const recipeOf = (pick: LinePick): Recipe | null => models?.recipes.find((row) => row.id === pick.recipe) ?? null, chosen = line.flatMap((pick, at) => { const recipe = recipeOf(pick); return recipe ? [{ pick, at, recipe }] : []; }), ready = !!recipeOf(line[0]!);
  const set = (at: number, patch: Partial<LinePick>): void => remember((now) => ({ line: now.line.map((row, index) => index === at ? { ...row, ...patch } : row) })), missing = [...new Set(chosen.flatMap(({ recipe }) => recipe.missing))], bytes = missing.reduce((sum, id) => sum + (models?.files[id]?.bytes ?? 0), 0);
  // Two models that do not fit into the RAM together take turns; the workflow finds that out by itself as well.
  const heavy = [...new Map(chosen.map(({ recipe }) => [recipe.family, recipe.needs.main + recipe.needs.text])).values()], ram = models?.machine.ram ?? null, turns = heavy.length > 1 && ram !== null && heavy.reduce((sum, part) => sum + part, ELSE) > ram;
  const start = (): void => { void act.run("build", async (signal) => {
    const names = chosen.map(({ recipe }, index) => chosen.length > 1 ? l(`${familyName(models, recipe)} ${passName(index + 1, l)}`, `${passName(index + 1, l)}: ${familyName(models, recipe)}`) : familyName(models, recipe)), title = names.join(l("，", ", ")).slice(0, 80), { params, request } = currentMemory();
    const steps = chosen.map(({ pick, recipe }, index): Start | Step => index ? { do: "redraw", recipe: recipe.id, denoise: pick.denoise } : { do: "draw", recipe: recipe.id }), built = await flowApi.build({ steps, title, task: "t2i", params: { ...params, prompt: request }, recipe: null, language: locale }, signal);
    if (!signal.aborted) openWorkflow(built, { title, task: "t2i", origin: null });
  }); };

  const W = Math.max(320, full - 46), shape = outline(line.map((pick, at) => ({ from: at ? pick.denoise : 1, given: false })), W, GROUND, HIGH, LEAD), end = shape.floors.at(-1)!.to;
  /** The part of the line that leads to a place is solid once a model is there. */
  const place = (pick: LinePick, at: number) => { const recipe = recipeOf(pick), floor = shape.floors[at]!, name = recipe ? familyName(models, recipe) : ""; return <li key={at} data-open={!recipe || undefined} style={wide ? { left: floor.from - 10, width: floor.to - floor.from + 20, top: GROUND + 9 } : undefined}>
    <button type="button" onClick={() => setAsking(at)}><small>{passName(at + 1, l)}</small><strong>{name || (at ? l("选模型，或者空着", "Choose a model, or leave it") : l("选一个模型", "Choose a model"))}</strong>{recipe && !recipe.ready && <em>{l(`差 ${gigabytes(recipe.missingBytes)}`, `${gigabytes(recipe.missingBytes)} missing`)}</em>}</button>
    {at > 0 && recipe && <label><span>{l(`重画 ${Math.round(pick.denoise * 100)}%`, `Redraws ${Math.round(pick.denoise * 100)}%`)}</span><input type="range" min={0.05} max={0.9} step={0.05} value={pick.denoise} aria-label={l(`${passName(at + 1, l)}重画多少`, `How much the ${passName(at + 1, l).toLowerCase()} redraws`)} onChange={(event) => set(at, { denoise: Number(event.target.value) })} /></label>}
    {at > 1 && <IconButton label={l(`去掉${passName(at + 1, l)}`, `Take the ${passName(at + 1, l).toLowerCase()} away`)} onClick={() => remember((now) => ({ line: now.line.filter((_, index) => index !== at) }))}><X size={13} aria-hidden="true" /></IconButton>}
  </li>; };
  const more = line.length < MOST && <IconButton className="xn-cu-own__more" label={l("再加一次采样", "Add another sampling")} style={wide ? { left: end + 6, top: GROUND - 16 } : undefined} onClick={() => remember((now) => ({ line: [...now.line, { recipe: "", denoise: 0.35 }] }))}><Plus size={15} aria-hidden="true" /></IconButton>;
  const rows = asking === null ? [] : byUse(models, (row) => asking ? row.redraws : row.task === "t2i"), picked = asking === null ? null : line[asking]?.recipe || null;

  return <section className="xn-cu-own" aria-label={l("自己排一条", "A line of your own")}>
    <header className="xn-cu-flows__head"><div><h3>{l("自己排一条", "A line of your own")}</h3><p className="xn-cu-hint">{l("每一次采样用哪个模型由你挑，空着的就不画。参数和 LoRA 排好以后再调，也可以交给文本模型。", "You choose the model of every sampling; a place left empty is not drawn. Settings and LoRAs come afterwards, by yourself or by the text model.")}</p></div></header>
    <div ref={box} className="xn-cu-own__line" data-wide={wide || undefined} style={wide ? { height: GROUND + 104 } : undefined}>
      {wide && <svg className="xn-cu-sketch" width={W + 30} height={GROUND + 6} viewBox={`0 0 ${W + 30} ${GROUND + 6}`} aria-hidden="true">
        <path d={wavePath(1, LEAD, GROUND - HIGH, 8, 40)} />
        {shape.pieces.map((path, at) => <path key={at} d={path} data-open={!recipeOf(line[at]!) || undefined} />)}
        {line.map((pick, at) => { const { from, to } = shape.floors[at]!, x = (from + to) / 2, size = 26 + Math.min(at, 2) * 5, recipe = recipeOf(pick); return recipe ? <path key={at} className="xn-cu-sketch__cloud" d={cloud(`${recipe.family}${at}`, x, size, GROUND)} /> : <circle key={at} data-open cx={x} cy={GROUND - 8 - size} r={size * 0.72} />; })}
      </svg>}
      <ol>{line.map(place)}</ol>{more}
    </div>
    <div className="xn-cu-row">
      <Button kind="main" icon={<ArrowRight size={14} aria-hidden="true" />} disabled={!ready} busy={act.busy === "build"} onClick={start}>{l("放到画布上", "Put it on the canvas")}</Button>
      {missing.length > 0 && <Button icon={<Download size={14} aria-hidden="true" />} onClick={() => getModels({ files: missing })}>{l(`下载缺的 ${gigabytes(bytes)}`, `Get the missing ${gigabytes(bytes)}`)}</Button>}
      <span className="xn-cu-hint">{!ready ? l("先给一采选个模型", "Choose a model for the first sampling") : turns ? l("这几个模型一起放不进内存，画的时候会先清空再换下一个", "These models do not fit into memory together; it is cleared before the next one comes on") : ""}</span>
    </div>
    {act.error && <Notice tone="error" onClose={act.clear}>{act.error}</Notice>}
    {asking !== null && <Dialog wide title={l(`${passName(asking + 1, l)}用哪个模型`, `Which model for the ${passName(asking + 1, l).toLowerCase()}`)} onClose={() => setAsking(null)} footer={<>{picked && <Button kind="quiet" onClick={() => { set(asking, { recipe: "" }); setAsking(null); }}>{l("先空着", "Leave it open")}</Button>}<Button onClick={() => setAsking(null)}>{l("取消", "Cancel")}</Button></>}>
      <ModelPick rows={rows} value={picked} onChange={(id) => { set(asking, { recipe: id }); setAsking(null); }} /></Dialog>}
  </section>;
}
