/**
 * Training with ComfyUI's own nodes: nothing to install, and the LoRA lies where ComfyUI looks for LoRAs. The nodes are
 * marked experimental, give no states on the way, and lose everything when stopped, so this is for a first try. Its
 * defaults do harm in several places (nodes_train.py, 0.50.0); what is set below is set for that reason.
 */
import { RECIPES } from "./catalog.ts";
import { family } from "./families.ts";
import type { Graph } from "./graph.ts";
import { hubAddress, hubFileUrl } from "./hub.ts";
import { sameLine } from "./lora-bases.ts";
import { MODEL_FILES, type ModelFile } from "./model-files.ts";
import { defaults, resolveParts, type Installed, type Recipe } from "./recipes.ts";
import type { Studio } from "./studio.ts";
import { olderThan } from "./templates.ts";
import { GB, text, type Dict, type Text } from "./types.ts";
import type { WayFacts } from "./train-types.ts";

const NODES = ["LoadImageTextDataSetFromFolder", "ImageScale", "MakeTrainingDataset", "TrainLoraNode", "SaveLoRA"] as const;
/** Before this one, FLUX and Qwen-Image 2.1 trained wrongly without any error (ComfyUI pull request 18576). */
const SINCE = "0.50.0";
/** Families for which people have reported LoRAs made with these nodes. */
const PROVEN: ReadonlySet<string> = new Set(["krea2", "zimage", "zimagebase", "klein", "sdxl"]);
const LOADER = /^(?:UNETLoader|CheckpointLoaderSimple)$/u, ENCODER = /CLIPLoader$/u;

// -- which file to train on --------------------------------------------------------------------------------------
/** Models made fast by distillation learn badly; their makers publish the version from before beside them. */
const SHORTENED = /^(?:turbo|distill(?:ed)?|lightning|schnell|fast|flash|lcm|hyper|sft|aesthetic|preview\d*|edit|\d+steps?)$/u, WHOLE = /^(?:base|raw)$/u;
const PRECISION = /^(?:bf16|fp16|fp32|fp8|int[48]|nf4|nvfp4|mxfp8|w\d+a\d+|scaled|mixed|convrot|e4m3fn|pruned|awq|gptq|v\d+(?:\.\d+)*[a-z]?|\d+\.\d+[a-z]?)$/u;
const tokens = (name: string): string[] => name.replace(/\.\w+$/u, "").toLowerCase().split(/[_\-\s]+/u).filter(Boolean);
const core = (name: string): string => tokens(name).filter((word) => !PRECISION.test(word) && !SHORTENED.test(word) && !WHOLE.test(word)).join(" ");
export const shortened = (name: string): boolean => tokens(name).some((word) => SHORTENED.test(word));
/** Beside the weights a training needs room for one block spelled out, what it remembers, and the LoRA itself. */
const BESIDE = 4;
/** 8-bit floats have been trained with; for 8-bit integers there are no reports, so they come in only where nothing else fits. */
const rank = ({ name, bytes }: { name: string; bytes: number }): number => { const words = tokens(name); return words.includes("fp8") ? 1 : words.some((word) => /^(?:int|nf|nvfp|mxfp|w\d)/u.test(word)) ? words.includes("int8") ? 3 : 5 : bytes > 15e9 ? 4 : 2; };

export interface BaseFile { name: string; folder: string; url: string; bytes: number }
export const fitsCard = (bytes: number, vram: number | null): boolean => vram === null || bytes / GB + BESIDE <= vram;
/** The best of these to train on, for a model that is drawn with `own`, on a card with `vram` GB. Null: only shortened ones are left. */
export function chooseBase(own: string, files: readonly BaseFile[], here: (file: BaseFile) => boolean, vram: number | null = null): BaseFile | null {
  const mine = core(own), fit = files.filter((file) => core(file.name) === mine && !shortened(file.name)), whole = fit.filter((file) => tokens(file.name).some((word) => WHOLE.test(word))), pool = whole.length ? whole : fit;
  // One that is here, then one the card can hold, then what has been trained with. Where none fits, the smallest; 4 bits only when there is nothing else.
  const order = (file: BaseFile): number[] => { const fits = fitsCard(file.bytes, vram); return [here(file) ? 0 : 1, rank(file) === 5 ? 1 : 0, fits ? 0 : 1, fits ? rank(file) : 0, file.bytes]; };
  return pool.map((file) => ({ file, at: order(file) })).sort((a, b) => a.at.map((value, n) => value - b.at[n]!).find((gap) => gap !== 0) ?? 0)[0]?.file ?? null;
}

const asFile = ({ name, folder, url, bytes }: ModelFile): BaseFile => ({ name, folder, url, bytes });
/** Files of the same model: those beside it in its repository as they are now, and those of its sister families. `sure`: the repository was asked. */
async function siblings(studio: Studio, recipe: Recipe, own: ModelFile): Promise<{ files: BaseFile[]; sure: boolean }> {
  const at = hubAddress(own.url), folder = at?.path.slice(0, at.path.lastIndexOf("/")) ?? "";
  const told = at ? await studio.hub.list(at.repo, at.branch, folder) : [], beside = !at || !told ? [] : told.filter((file) => /\.safetensors$/iu.test(file.path)).map((file): BaseFile => ({ name: file.path.slice(file.path.lastIndexOf("/") + 1), folder: own.folder, url: hubFileUrl(at.repo, at.branch, file.path), bytes: file.bytes }));
  const name = family(recipe.family).name, sisters = RECIPES.filter((row) => row.family !== recipe.family && row.takesLora && sameLine(family(row.family).name, name));
  return { sure: told !== null, files: [asFile(own), ...beside, ...sisters.flatMap((row) => Object.values(row.parts).flat()).map((id) => MODEL_FILES[id]!).filter((file) => file.folder === own.folder).map(asFile)] };
}

// -- the workflow --------------------------------------------------------------------------------------------------
interface Loaders { main: string; clip: [string, number]; vae: [string, number]; graph: Graph }
/** The three loaders of a recipe. Several main models or several decoders are more than the training node can take. */
export function loadersOf(graph: Graph): Loaders | null {
  const of = (test: RegExp): string[] => Object.keys(graph).filter((id) => test.test(graph[id]!.class_type)), [main, second] = of(LOADER), clips = of(ENCODER), vaes = of(/^VAELoader$/u);
  if (!main || second !== undefined || clips.length > 1 || vaes.length > 1) return null;
  const whole = graph[main]!.class_type === "CheckpointLoaderSimple";
  if (!whole && (!clips.length || !vaes.length)) return null;
  return { main, clip: clips[0] ? [clips[0], 0] : [main, 1], vae: vaes[0] ? [vaes[0], 0] : [main, 2], graph: Object.fromEntries([main, ...clips, ...vaes].map((id) => [id, structuredClone(graph[id]!)])) };
}
export interface ComfyTraining { folder: string; name: string; steps: number; size: { width: number; height: number }; seed: number }
export function trainingGraph(loaders: Loaders, { folder, name, steps, size, seed }: ComfyTraining): Graph {
  const { main, clip, vae } = loaders, file = String(loaders.graph[main]!.inputs.unet_name ?? ""), packed = rank({ name: file, bytes: 0 }) !== 2;
  return {
    ...loaders.graph,
    train_set: { class_type: "LoadImageTextDataSetFromFolder", inputs: { folder } },
    // Pictures of several sizes train on wrongly scaled numbers (ComfyUI issue 18561), so all get one size.
    train_size: { class_type: "ImageScale", inputs: { image: ["train_set", 0], upscale_method: "lanczos", ...size, crop: "center" } },
    train_data: { class_type: "MakeTrainingDataset", inputs: { images: ["train_size", 0], vae, clip, texts: ["train_set", 1] } },
    train: {
      class_type: "TrainLoraNode", inputs: {
        model: [main, 0], latents: ["train_data", 0], positive: ["train_data", 1], batch_size: 1, grad_accumulation_steps: 1, steps, learning_rate: 5e-4, rank: 16, optimizer: "AdamW", loss_function: "MSE", seed, algorithm: "LoRA",
        // In half precision most of these small steps would round to nothing.
        lora_dtype: "fp32", training_dtype: packed ? "none" : "bf16", quantized_backward: false,
        // At depth 1 the whole model is one checkpoint, which saves no memory at all.
        gradient_checkpointing: true, checkpoint_depth: 2, offloading: false, existing_lora: "[None]", bucket_mode: false,
        // Beside the layer ("bypass") the LoRA would learn from the weights as they lie in ComfyUI's loading buffer. Where the
        // model does not fit on the card, the next layer has overwritten them by then (ops.py, cast_modules_with_vbar), without
        // any error. Added to the weights, every layer keeps its own copy.
        bypass_mode: false,
      },
    },
    train_save: { class_type: "SaveLoRA", inputs: { lora: ["train", 0], prefix: `loras/xueness/${name}`, steps: ["train", 2] } },
  };
}

// -- whether it can be done here -------------------------------------------------------------------------------------
export interface ComfyWay { facts: WayFacts; /** Only when nothing stands in the way. */ graph: ((training: ComfyTraining) => Graph) | null }
export async function comfyWay(studio: Studio, familyId: string, checkpoint: string): Promise<ComfyWay | null> {
  const recipe = RECIPES.find((row) => row.family === familyId && row.takesLora && row.task === "t2i");
  if (!recipe) return null;
  const facts: WayFacts = { way: "comfyui", arch: "", name: "ComfyUI", base: "", gate: null, needs: [], not: null, proven: PROVEN.has(familyId), short: false, tight: false }, no = (not: Text): ComfyWay => ({ facts: { ...facts, not }, graph: null });
  const client = studio.engine.client, machine = await studio.machine();
  if (!client) return no(text("先启动 ComfyUI", "Start ComfyUI first"));
  if (machine.cpuOnly) return no(text("没有独立显卡，练不动", "Without a dedicated graphics card this can not be done"));
  const table = await client.table(), version = studio.engine.stats?.version ?? "";
  if (NODES.some((name) => !table.has(name)) || !version || olderThan(version, SINCE)) return no(text("要 ComfyUI 0.50 以上，请先更新", "It needs ComfyUI 0.50 or later; update it first"));
  const { installed } = await studio.library.installed(), params = { ...defaults(recipe), checkpoint: recipe.takesCheckpoint ? checkpoint : "" }, parts = resolveParts(recipe, params, installed), loaders = loadersOf(recipe.build(params, parts.file));
  if (!loaders) return no(text("ComfyUI 的训练节点练不了这种由几个模型组成的", "ComfyUI's training node can not train a model that is made of several"));
  const drawing = parts.used.map((id) => MODEL_FILES[id]!).find((file) => ["diffusion_models", "checkpoints"].includes(file.folder)), nameHere = (file: { folder: string; name: string }): string | null => (installed as Installed).find(file.folder, file.name);
  const near = drawing && drawing.folder === "diffusion_models" ? await siblings(studio, recipe, drawing) : null, base = near ? chooseBase(drawing!.name, near.files, (file) => nameHere(file) !== null, machine.vram) : null, chosen = base ?? (drawing ? asFile(drawing) : null);
  // Without its repository nobody knows whether there is a better file than the one that draws; a fast one would teach badly and nobody would see why.
  if (near && !near.sure && (!base || base.name === drawing!.name)) return no(text("连不上 Hugging Face，还查不到该用哪个底模文件，稍后再试", "Hugging Face cannot be reached, so the right base model file is not known yet; try again later"));
  // The LoRA that makes it draw faster has no part in this.
  const wanted: BaseFile[] = [...(chosen ? [chosen] : []), ...parts.missing.map((row) => MODEL_FILES[row.file]!).filter((file) => file !== drawing && ["text_encoders", "vae"].includes(file.folder)).map(asFile)];
  facts.needs = wanted.filter((file) => nameHere(file) === null).map(({ name, folder, url }) => ({ name, folder, url }));
  facts.base = checkpoint || (chosen?.name ?? ""); facts.short = !checkpoint && shortened(facts.base); facts.tight = chosen !== null && !fitsCard(chosen.bytes, machine.vram);
  // The reports are about whole numbers and 8-bit floats.
  if (chosen && [3, 5].includes(rank(chosen))) facts.proven = false;
  if (facts.needs.length) return { facts, graph: null };
  const main = loaders.graph[loaders.main]!.inputs as Dict;
  if (chosen && "unet_name" in main) main.unet_name = nameHere(chosen);
  return { facts, graph: (training) => trainingGraph(loaders, training) };
}
