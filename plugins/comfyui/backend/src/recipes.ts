/**
 * A recipe is one job done with one model: which files it needs, which settings it takes, and the workflow it builds.
 * The wiring follows the official templates (Comfy-Org/workflow_templates, MIT); see NOTICE.md.
 */
import { family, type FamilyId, type Part } from "./families.ts";
import type { Graph } from "./graph.ts";
import { MAX_LORAS, type LoraRecord, type LoraUse } from "./lora-types.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import { ComfyError, isDict, type Dict, type ParamKey, type Params, type Task, type Text } from "./types.ts";

export interface NumberSpec { default: number; min: number; max: number; step: number }
export type ParamSpec = NumberSpec | { default: boolean } | { default: string; options?: readonly string[] };

export interface Recipe {
  id: string;
  task: Task;
  family: FamilyId;
  title: Text;
  /** Role → acceptable files. */
  parts: Record<string, Part>;
  /** Parts only needed when an option is on. */
  optional?: Record<string, (params: Params) => boolean>;
  /** Pictures it takes: how many at least and at most. */
  pictures?: { min: number; max: number };
  takesMask?: boolean;
  takesLastImage?: boolean;
  takesVideo?: boolean;
  takesCheckpoint?: boolean;
  takesLora?: boolean;
  /** Settings it honours. A setting that is not here is not offered. */
  params: Partial<Record<ParamKey, ParamSpec>>;
  /** Sizes are rounded to this. */
  multiple: number;
  /** Clip lengths the model accepts: frames = base + n × every. */
  frames?: { base: number; every: number; fps?: number };
  /** It works on squares of a megapixel, one after another. */
  tiled?: boolean;
  /** Denoising passes of a run, where steps and guidance do not tell. */
  passes?(params: Params): number;
  /** Oldest ComfyUI that runs it, when that differs from the family's. */
  minComfy?: string;
  /** The official template it was made from. */
  template?: string;
  build(params: Params, file: (role: string) => string): Graph;
}

const range = (value: number, min: number, max: number, step: number): NumberSpec => ({ default: value, min, max, step });
export const SEED: NumberSpec = { default: -1, min: -1, max: Number.MAX_SAFE_INTEGER, step: 1 };
export const picture = (steps: NumberSpec, cfg: NumberSpec, size = 1024): Partial<Record<ParamKey, ParamSpec>> =>
  ({ width: range(size, 256, 2048, 16), height: range(size, 256, 2048, 16), steps, cfg, seed: SEED, batch: range(1, 1, 8, 1) });
export { range };

export const SAMPLERS = ["euler", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde", "dpmpp_sde", "res_multistep", "uni_pc", "ddim", "lcm"] as const;
export const SCHEDULERS = ["simple", "normal", "karras", "sgm_uniform", "beta", "exponential"] as const;

const EMPTY: Params = {
  prompt: "", negative: "", width: 1024, height: 1024, steps: 20, cfg: 1, sampler: "euler", scheduler: "simple", seed: -1, batch: 1, denoise: 1, shift: 3, seconds: 5, fps: 24, scale: 2,
  turbo: false, grow: 8, checkpoint: "", loras: [], lora: "", loraStrength: 1, images: [], mask: "", lastImage: "", video: "", encoderOnCpu: false,
};
/** Settings that change nothing in the workflow's meaning when a recipe does not list them. */
const ALWAYS = new Set<ParamKey>(["prompt", "negative", "images", "mask", "lastImage", "video", "checkpoint", "encoderOnCpu"]);

export const isNumberSpec = (spec: ParamSpec | undefined): spec is NumberSpec => spec !== undefined && typeof spec.default === "number";

export function defaults(recipe: Recipe): Params {
  const out: Dict = structuredClone(EMPTY) as unknown as Dict;
  for (const [key, spec] of Object.entries(recipe.params)) out[key] = spec.default;
  return out as unknown as Params;
}

const snap = (value: number, multiple: number): number => Math.max(multiple, Math.round(value / multiple) * multiple);
export const randomSeed = (): number => Math.floor(Math.random() * 2 ** 48);

/** The LoRAs a request switches on. A list, even an empty one, counts before the single LoRA of older requests. */
export function readLoras(given: Dict): LoraUse[] {
  const rows: unknown[] = Array.isArray(given.loras) ? given.loras : [{ name: given.lora, strength: given.loraStrength }], uses = new Map<string, LoraUse>();
  for (const row of rows) {
    const { name, strength } = isDict(row) ? row : { name: row, strength: 1 }, number = Number(strength ?? 1);
    if (typeof name !== "string" || !name || uses.has(name)) continue;
    if (name.length > 300) throw new ComfyError(400, "bad_params", "LoRA 的文件名太长", "The LoRA's file name is too long");
    if (!Number.isFinite(number)) throw new ComfyError(400, "bad_params", "LoRA 的强度要填数字", "A LoRA's strength must be a number");
    uses.set(name, { name, strength: Math.round(Math.min(2, Math.max(-2, number)) * 20) / 20 });
  }
  return [...uses.values()].slice(0, MAX_LORAS);
}

export type RecordOf = (file: string) => LoraRecord | null | undefined;
/** Words from a stranger's page, on one line and short. */
export const plainWords = (value: string, max: number): string => value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max);
/** A LoRA wakes up at its trigger word: where the prompt has none of them, the first one goes in front, for all to see. */
export function withTriggers(params: Params, recordOf: RecordOf): Params {
  // "ink" is not in "pink"; next to Chinese a word may stand without a space.
  const has = (word: string): boolean => new RegExp(`(?<![a-z0-9_])${word.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&")}(?![a-z0-9_])`, "iu").test(params.prompt), missing: string[] = [];
  for (const { name, strength } of params.loras) {
    const words = (recordOf(name)?.triggers ?? []).map((word) => plainWords(word, 200)).filter(Boolean);
    if (strength !== 0 && words.length && !words.some(has) && !missing.includes(words[0]!)) missing.push(words[0]!);
  }
  return missing.length ? { ...params, prompt: `${missing.join(", ")}, ${params.prompt}` } : params;
}

/**
 * Complete and tidy a request: missing settings take the recipe's defaults, numbers are kept inside its range,
 * sizes snap to what the model accepts, and a seed of -1 becomes a real one so the result can be repeated.
 */
export function complete(recipe: Recipe, input: unknown): Params {
  const given = isDict(input) ? input : {}, out = defaults(recipe) as unknown as Dict;
  for (const key of Object.keys(EMPTY) as ParamKey[]) {
    const value = given[key], spec = recipe.params[key];
    if (value === undefined || value === null || (!spec && !ALWAYS.has(key))) continue;
    if (isNumberSpec(spec)) {
      const number = Number(value);
      if (!Number.isFinite(number)) throw new ComfyError(400, "bad_params", `「${key}」要填数字`, `"${key}" must be a number`);
      const kept = Math.min(spec.max, Math.max(spec.min, number));
      out[key] = spec.step >= 1 ? Math.round(kept) : Math.round(kept * 1000) / 1000;
    } else if (typeof EMPTY[key] === "boolean") out[key] = value === true;
    else if (key === "images") out[key] = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "").slice(0, recipe.pictures?.max ?? 0) : [];
    else if (typeof value === "string") out[key] = value.slice(0, 12_000);
  }
  const params = out as unknown as Params;
  params.width = snap(params.width, recipe.multiple);
  params.height = snap(params.height, recipe.multiple);
  if (params.seed < 0) params.seed = randomSeed();
  params.loras = recipe.takesLora ? readLoras(given) : [];
  params.lora = params.loras[0]?.name ?? ""; params.loraStrength = params.loras[0]?.strength ?? 1;
  return params;
}

/** Settings that were given and that this recipe does not have; leaving them out silently looks like a mistake of the model. */
export function ignoredSettings(recipe: Recipe, input: unknown): string[] {
  const given = isDict(input) ? input : {};
  return Object.keys(given).filter((key) => given[key] !== null && given[key] !== undefined && !(key in recipe.params) && !ALWAYS.has(key as ParamKey) && !["lora", "loraStrength", "loras", "images", "mask", "lastImage", "video", "checkpoint"].includes(key) && !(key === "fps" && given.fps === recipe.frames?.fps));
}

/** What is still missing before the recipe can run, apart from files. */
export function missingInput(recipe: Recipe, params: Params): ComfyError | null {
  if (recipe.pictures && params.images.length < recipe.pictures.min) return new ComfyError(422, "need_picture", "先放一张图片进来", "Add a picture first");
  if (recipe.takesMask && !params.mask) return new ComfyError(422, "need_mask", "先涂出要重画的地方", "Paint the part to redraw first");
  if (recipe.takesVideo && !params.video) return new ComfyError(422, "need_video", "先放一段视频进来", "Add a video first");
  if (!["upscale", "vupscale"].includes(recipe.task) && !params.prompt.trim()) return new ComfyError(422, "need_prompt", "先写一句你想要什么", "Say what you want first");
  return null;
}

export const frameCount = (recipe: Recipe, seconds: number, fps: number): number => {
  const { base, every } = recipe.frames ?? { base: 1, every: 4 };
  return base + every * Math.max(1, Math.ceil((seconds * fps - base) / every - 1e-9));
};

/** Roles this request actually loads. */
export const usedRoles = (recipe: Recipe, params: Params): string[] =>
  Object.keys(recipe.parts).filter((role) => (recipe.optional?.[role]?.(params) ?? true) && !(role === "checkpoint" && recipe.takesCheckpoint && params.checkpoint));

export interface Installed {
  /** The name to write in the workflow, or null when the folder has no such file. */
  find(folder: string, name: string): string | null;
}

export interface ResolvedParts { file(role: string): string; missing: { role: string; file: FileId }[]; /** The files in use: installed ones, or what would be downloaded. */ used: FileId[] }

/** Choose an installed file for every role; what is missing falls back to the recommended file so the workflow still reads well. */
export function resolveParts(recipe: Recipe, params: Params, installed: Installed): ResolvedParts {
  const names = new Map<string, string>(), missing: { role: string; file: FileId }[] = [], used: FileId[] = [];
  const active = new Set(usedRoles(recipe, params));
  for (const [role, options] of Object.entries(recipe.parts)) {
    const here = options.find((id) => installed.find(MODEL_FILES[id]!.folder, MODEL_FILES[id]!.name) !== null), { folder, name } = MODEL_FILES[here ?? options[0]!]!;
    names.set(role, (here && installed.find(folder, name)) ?? name);
    if (active.has(role)) used.push(here ?? options[0]!);
    if (!here && active.has(role)) missing.push({ role, file: options[0]! });
  }
  return { missing, used, file: (role) => role === "checkpoint" && recipe.takesCheckpoint && params.checkpoint ? params.checkpoint : names.get(role) ?? "" };
}

export const totalBytes = (files: readonly FileId[]): number => [...new Set(files)].reduce((sum, id) => sum + MODEL_FILES[id]!.bytes, 0);
/** Everything a recipe needs with its default options. */
export const recipeFiles = (recipe: Recipe, params: Params = defaults(recipe)): FileId[] => usedRoles(recipe, params).map((role) => recipe.parts[role]![0]!);
export const recipeFamily = (recipe: Recipe) => family(recipe.family);
