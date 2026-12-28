/**
 * Puts into a workflow what the text model decided about it: settings, LoRAs, and stages that go in between. Every
 * change is one the user could have made by hand on the canvas. Whatever does not fit is left out and said, and what the
 * user set by hand stays as it is.
 */
import { kinOf, RECIPES } from "./catalog.ts";
import { canRedraw, change, type Kitchen, type Step } from "./compose.ts";
import type { StageView } from "./flow.ts";
import type { Graph } from "./graph.ts";
import type { LoraRecord } from "./lora-types.ts";
import { MODEL_FILES } from "./model-files.ts";
import type { NodeTable, Scalar } from "./nodes.ts";
import { readStages, type Setting, type SettingKey, type Stage } from "./passes.ts";
import { defaults, plainWords, resolveParts, type Installed, type Recipe } from "./recipes.ts";
import { ComfyError, type Text } from "./types.ts";

export interface Decisions {
  settings: { stage: number; key: SettingKey; value: Scalar }[];
  loras: { stage: number; name: string; strength: number }[];
  add: { after: number; step: Step }[];
}
/** What a text model may set; words and seeds have places of their own. */
export const SETTABLE: readonly SettingKey[] = ["width", "height", "steps", "cfg", "denoise", "sampler", "scheduler"];
/** What a person would sensibly choose; a node on its own allows far more. */
const RANGE: Readonly<Partial<Record<SettingKey, readonly [number, number]>>> = { width: [256, 4096], height: [256, 4096], steps: [1, 100], cfg: [1, 20], denoise: [0.05, 1] };
export const rangeOf = (setting: Setting): readonly [number, number] | null => { const range = RANGE[setting.key]; return range ? [Math.max(range[0], setting.min ?? range[0]), Math.min(range[1], setting.max ?? range[1])] : null; };

/** The value as the workflow can take it; null when it can not. */
function fitting(setting: Setting, value: Scalar): Scalar | null {
  if (typeof setting.value === "number") {
    const wanted = Number(value), range = rangeOf(setting);
    if (!Number.isFinite(wanted) || typeof value === "boolean") return null;
    const kept = range ? Math.min(range[1], Math.max(range[0], wanted)) : wanted;
    return ["steps", "width", "height"].includes(setting.key) ? Math.round(kept) : Math.round(kept * 1000) / 1000;
  }
  return setting.options ? setting.options.find((option) => String(option).toLowerCase() === String(value).trim().toLowerCase()) ?? null : null;
}

export function arrange(graph: Graph, wanted: Decisions, { kitchen, table, kept }: { kitchen: Kitchen; table: NodeTable | null; /** `node.input` of everything the user set by hand. */ kept: ReadonlySet<string> }): { graph: Graph; left: Text[] } {
  let next = graph;
  const left: Text[] = [], stage = (pass: number): Stage | undefined => readStages(next, table).find((row) => row.kind === "sample" && row.pass === pass), own = (row: Setting): boolean => kept.has(`${row.node}.${row.input}`);
  const attempt = (work: () => Graph): void => { try { next = work(); } catch (error) { if (!(error instanceof ComfyError)) throw error; left.push(error.text); } };

  // The size first: everything behind the first sampling grows along with it.
  const start = stage(1), sides = (["width", "height"] as const).map((key) => { const row = start?.settings.find((item) => item.key === key), told = wanted.settings.findLast((item) => item.stage === 1 && item.key === key), value = row && told && !own(row) ? fitting(row, told.value) : null; return typeof value === "number" ? Math.round(value / 32) * 32 : null; });
  if (start?.size && sides.some((side) => side !== null)) attempt(() => change(next, { op: "size", width: sides[0] ?? start.size!.width, height: sides[1] ?? start.size!.height }, kitchen, table));
  for (const { stage: pass, key, value } of wanted.settings) {
    if (key === "width" || key === "height") continue;
    const at = stage(pass), row = at?.settings.find((item) => item.key === key), fits = row && !own(row) ? fitting(row, value) : null;
    // A first sampling that draws from nothing has to remove all of the noise.
    if (!row || fits === null || key === "denoise" && (at!.noise?.from ?? 1) > 0.995) continue;
    next = { ...next, [row.node]: { ...next[row.node]!, inputs: { ...next[row.node]!.inputs, [row.input]: fits } } };
  }
  for (const { stage: pass, name, strength } of wanted.loras) { const at = stage(pass); if (at && !at.models.some((row) => row.file === name)) attempt(() => change(next, { op: "lora", stage: at.id, name, strength: Math.min(2, Math.max(-2, strength)) }, kitchen, table)); }
  // From the back, so that a number still means the stage it was said about.
  const { esrgan_x4: enlarger } = MODEL_FILES, sharp = enlarger && kitchen.installed.find(enlarger.folder, enlarger.name) !== null ? { with: "esrgan_x4" as const } : {};
  for (const { after, step } of wanted.add.map((row, place) => ({ ...row, place })).sort((a, b) => b.after - a.after || b.place - a.place)) { const at = stage(after); if (at) attempt(() => change(next, { op: "add", after: at.id, step: step.do === "enlarge" ? { ...sharp, ...step } : step }, kitchen, table)); }
  return { graph: next, left };
}

const usable = (recipe: Recipe, installed: Installed): boolean => !resolveParts(recipe, defaults(recipe), installed).missing.length;
/** What can go in without a download: models that go over a picture again, and those that restore and enlarge one. */
export function addable(installed: Installed, video: boolean, tight: (recipe: Recipe) => boolean): { redraw: Recipe[]; through: Recipe[] } {
  const here = RECIPES.filter((recipe) => (video ? recipe.task === "vupscale" : recipe.task === "upscale" || canRedraw(recipe)) && usable(recipe, installed) && !tight(recipe));
  return { redraw: here.filter((recipe) => recipe.task === "t2i").slice(0, 8), through: here.filter((recipe) => recipe.task !== "t2i").slice(0, 4) };
}

export interface OfferedLora { name: string; stages: number[]; strength: number; about: string; triggers: string[] }
/** Installed LoRAs made for a model that draws here, with the stages they can go to; the words of their pages are kept short. */
export function lorasFor(stages: readonly StageView[], files: readonly string[], recordOf: (file: string) => LoraRecord | null | undefined, commercialOnly: boolean): OfferedLora[] {
  const kin = stages.map((stage) => { const home = RECIPES.find((recipe) => recipe.family === stage.family); return new Set(home ? kinOf(home) : stage.family ? [stage.family] : []); });
  return files.flatMap((file): OfferedLora[] => {
    const row = recordOf(file), fits = row ? stages.flatMap((stage, at) => !stage.models.some((model) => model.file === file) && row.families.some((id) => kin[at]!.has(id)) ? [stage.pass ?? at + 1] : []) : [];
    return row && fits.length && !(commercialOnly && row.licence.commercial === "no") ? [{ name: file, stages: fits, strength: row.strength, about: plainWords(`${row.name}. ${row.review?.summary ?? ""}`, 240), triggers: row.triggers.slice(0, 5).map((word) => plainWords(word, 200)).filter(Boolean) }] : [];
  }).slice(0, 20);
}
