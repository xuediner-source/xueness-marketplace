/**
 * What a recipe asks of a computer. Estimates, not measurements: file sizes, plus the memory ComfyUI itself expects to
 * need while drawing (its formula, with the factors catalog.json took from its source).
 */
import { facts } from "./families.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import { defaults, frameCount, recipeFiles, type Recipe } from "./recipes.ts";
import { GB, type Params } from "./types.ts";

/** What is known about the computer; nulls when nothing could be read. */
export interface Machine {
  gpu: string | null;
  /** GB. For Apple chips and other shared memory this equals the RAM. */
  vram: number | null;
  ram: number | null;
  shared: boolean;
  /** `comfyui` reports the device it really uses; `probe` is Xueness's own look at the hardware. */
  source: "comfyui" | "probe" | "looking" | "unknown";
  cpuOnly: boolean;
}
export type Fit = "good" | "slow" | "tight" | "unknown";

export interface Demand {
  /** GB: the largest drawing model, the text encoder, and the room to work in. */
  main: number; text: number; work: number;
  /** GB of video memory where the drawing model stays on the card, and the least that works with RAM lending a hand. */
  whole: number; least: number;
  /** GB of RAM without which the files cannot be passed to the card. */
  ram: number;
  /** Work of one run, only good for comparing recipes. */
  effort: number;
}

/** GB kept free by ComfyUI for the system and small things, and what an estimate may be off by. */
const RESERVE = 1, SLACK = 0.4;
/** Part of the memory a system that shares it lets a program use. */
const SHARED_PART = 0.75;
/** How much longer a run takes, roughly, when all of the model has to come from RAM. */
const BORROWED = 3;
const MEGAPIXEL = 1024 * 1024, SMALL_CLIP = 832 * 480;
/** Long clips are enlarged a stretch at a time, as long as fits; a short one has to. */
export const STRETCH = 9;

/** Billions of numbers in a model file, from its size and the precision its name gives. */
function billions(id: FileId): number {
  const { name, bytes } = MODEL_FILES[id]!, each = /fp32/iu.test(name) ? 4 : /w6a8/iu.test(name) ? 0.75 : /int8|fp8|[-_]8b_mot_int8/iu.test(name) ? 1 : 2;
  return bytes / GB / each;
}

/** The pixels it holds at once and draws in all, and the frames. */
function canvas(recipe: Recipe, params: Params): { pixels: number; rounds: number; frames: number } {
  const video = recipe.task === "vupscale", pixels = recipe.params.width ? params.width * params.height : (video ? SMALL_CLIP : MEGAPIXEL) * (recipe.params.scale ? params.scale ** 2 : video ? 16 : 1);
  const held = recipe.tiled ? Math.min(pixels, MEGAPIXEL) : pixels;
  return { pixels: held, rounds: pixels / held, frames: recipe.params.seconds ? frameCount(recipe, params.seconds, recipe.frames?.fps ?? params.fps) : video ? STRETCH : 1 };
}
const passes = (recipe: Recipe, params: Params): number => recipe.passes?.(params) ?? (recipe.params.steps ? params.steps * (recipe.params.cfg && params.cfg > 1 ? 2 : 1) : 1);

/** Room to work in (GB) and tokens to look at, for so many pixels and frames at once. `seen`: pictures looked at the whole time, the canvas among them. */
function canvasLoad(family: string, pixels: number, frames: number, batch: number, seen: number): { work: number; tokens: number } {
  const { memory } = facts(family), stretches = Math.floor((frames - 1) / memory.time) + 1;
  return { work: pixels / memory.space ** 2 * stretches * batch * seen * 0.02 * memory.factor * 1.048576 / 1000, tokens: pixels / memory.patch ** 2 * (memory.space === 1 ? 1 : stretches) * seen };
}
/** Every token looks at every other one, which makes long clips much slower than their size says. */
const effortOf = (size: number, tokens: number, passes: number, rounds: number): number => size * tokens * (1 + tokens / 16_000) * passes * rounds / 1000;

/** The same estimate for one sampling stage of any workflow; `tiles` of `pixels` each are drawn one after another. */
export function stageDemand(family: string, file: FileId, encoders: readonly FileId[], { pixels, frames, batch, passes, tiles, seen }: { pixels: number; frames: number; batch: number; passes: number; tiles: number; seen: number }): Demand {
  const main = MODEL_FILES[file]!.bytes / GB, encoder = encoders.reduce((sum, id) => sum + MODEL_FILES[id]!.bytes / GB, 0), { work, tokens } = canvasLoad(family, pixels, frames, batch, seen);
  return { main, text: encoder, work, whole: main + work + RESERVE, least: work + RESERVE + Math.min(2, main * 0.1), ram: Math.max(main, encoder) + 3, effort: effortOf(Math.max(0.1, billions(file)), tokens, passes, tiles) };
}

export function demandOf(recipe: Recipe, params: Params = defaults(recipe), files: readonly FileId[] = recipeFiles(recipe, params)): Demand {
  const rows = files.map((id) => MODEL_FILES[id]!), size = (folders: readonly string[]): number[] => rows.filter((row) => folders.includes(row.folder)).map((row) => row.bytes / GB);
  // Models that take turns are swapped, so the larger one counts.
  const main = Math.max(0, ...size(["diffusion_models", "checkpoints"])), encoder = size(["text_encoders"]).reduce((sum, each) => sum + each, 0);
  const { pixels, rounds, frames } = canvas(recipe, params);
  // An edit looks at the given pictures the whole time, so they count like the canvas.
  const seen = recipe.task === "edit" ? 1 + Math.max(1, params.images.length) : 1;
  const { work, tokens } = canvasLoad(recipe.family, pixels, frames, params.batch, seen), drawing = files.filter((id) => ["diffusion_models", "checkpoints"].includes(MODEL_FILES[id]!.folder));
  return {
    main, text: encoder, work, whole: main + work + RESERVE, least: work + RESERVE + Math.min(2, main * 0.1), ram: Math.max(main, encoder) + 3,
    effort: effortOf(Math.max(0.1, ...drawing.map(billions)), tokens, passes(recipe, params), rounds),
  };
}

/** How much slower than on a card that holds the whole model. */
export function slowdown(demand: Demand, machine: Machine): number {
  if (machine.vram === null || machine.cpuOnly || machine.shared) return 1;
  return 1 + BORROWED * Math.min(1, Math.max(0, (demand.whole - machine.vram - SLACK) / Math.max(0.1, demand.main)));
}

/** Compare: "good" keeps the model on the card, "slow" borrows RAM, "tight" may fail or take very long. */
export function fitOf(demand: Demand, machine: Machine): Fit {
  if (machine.vram === null || machine.ram === null) return "unknown";
  if (machine.cpuOnly) return "tight";
  if (machine.shared) {
    const free = machine.ram * SHARED_PART + SLACK, turns = Math.max(demand.main + demand.work, demand.text) + RESERVE;
    return demand.main + demand.text + demand.work + RESERVE <= free ? "good" : turns <= free ? "slow" : "tight";
  }
  if (machine.ram + 1 < demand.ram) return "tight";
  return machine.vram + SLACK >= demand.whole ? "good" : machine.vram + SLACK >= demand.least ? "slow" : "tight";
}
