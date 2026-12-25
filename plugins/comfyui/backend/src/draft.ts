/**
 * An official template turned into a recipe: which settings it takes and where they go, which files it loads, which
 * pictures it can do without. The catalogue of the package was made this way with a person's help for each template
 * (scripts/catalog-seeds.ts); a model that came out later goes the same way without, when the user asks for it.
 */
import type { CatalogueRecipe } from "./catalogue.ts";
import { convertWorkflow, type ModelHint } from "./convert.ts";
import type { Graph } from "./graph.ts";
import type { InputSpec, NodeTable } from "./nodes.ts";
import { keepUsed, optionalPictures, ownSize, paintedArea, sound, workingSize } from "./pictures.ts";
import { simplify, type Loader, type Place, type Places } from "./simplify.ts";
import type { Task } from "./types.ts";

export interface Clip { base: number; every: number; fps: number; seconds: number; max: number }
/** What a person may say about a template; everything is optional, and what is left out is read from the template. */
export interface Help {
  /** Files of style LoRAs and the like that only the sample picture needs. */
  drop?: RegExp;
  /** The size to start from, where the template takes it from a selector. */
  size?: [number, number];
  multiple?: number;
  /** Clip lengths the model accepts, its frame rate, and the longest that makes sense. */
  clip?: Clip;
  /** The workflow draws at half size first and doubles it; the setting is the finished size. */
  half?: boolean;
  /** Nodes that take the size, where that cannot be seen from the workflow. */
  sizeAt?: string[];
  /** Values to set before anything else: "node.input". */
  set?: Record<string, unknown>;
}
export type Parts = CatalogueRecipe["parts"];
/** A recipe without its files: those have to be looked up first. */
export interface Draft { loaders: (Loader & { hint: ModelHint; role: string })[]; finish(parts: Parts): Omit<CatalogueRecipe, "id" | "task" | "family" | "template" | "minComfy"> }
/** Why a template cannot be a recipe. It still opens as the workflow it is. */
export class Unfit extends Error { constructor(why: string) { super(why); this.name = "Unfit"; } }

const ROLES: Readonly<Record<string, string>> = { diffusion_models: "model", checkpoints: "checkpoint", text_encoders: "clip", vae: "vae", loras: "lora", latent_upscale_models: "enlarger", clip_vision: "vision", controlnet: "control", model_patches: "patch" };
const number = (value: unknown, fallback: number): number => typeof value === "number" ? value : fallback;
const RATIOS = /^(\d+):(\d+)/u;

/** The size a selector in the template gives, worked out as its node does it. */
function chosenSize(graph: Graph): [number, number] | null {
  const node = Object.values(graph).find((row) => row.class_type === "ResolutionSelector"), ratio = RATIOS.exec(String(node?.inputs.aspect_ratio ?? ""));
  if (!node || !ratio) return null;
  const [across, down] = [Number(ratio[1]), Number(ratio[2])], multiple = number(node.inputs.multiple, 8), scale = Math.sqrt(number(node.inputs.megapixels, 1) * 1024 * 1024 / (across * down)), side = (parts: number): number => Math.max(multiple, Math.round(parts * scale / multiple) * multiple);
  return [side(across), side(down)];
}
const specAt = (graph: Graph, table: NodeTable, [node, input]: Place): InputSpec | undefined => table.get(graph[node]?.class_type ?? "")?.inputs.find((row) => row.name === input);

/** Clip lengths as the node that makes the canvas allows them. */
function clipOf(graph: Graph, table: NodeTable, places: Places): Clip | null {
  const at = places.length.find((place) => (specAt(graph, table, place)?.step ?? 1) > 1) ?? places.length[0];
  if (!at) return null;
  const spec = specAt(graph, table, at), every = spec?.step ?? 1, frames = number(graph[at[0]]!.inputs[at[1]], number(spec?.default, 81)), rates = places.fps.map(([node, input]) => number(graph[node]!.inputs[input], 0)).filter((rate) => rate >= 4), fps = rates[0] ?? 24;
  const seconds = Math.max(1, Math.round(frames / fps));
  // Longer clips than twice the sample were never tried by whoever made it, and need memory accordingly.
  return { base: number(spec?.default, frames) % every || Math.min(every, number(spec?.min, 1)), every, fps, seconds: Math.min(5, seconds), max: Math.min(15, Math.max(5, seconds * 2)) };
}
/** What a sample shows off with is often too much to start from: about a megapixel, in the same shape. */
const MODEST = 1024 * 1024;
const modest = ([width, height]: [number, number]): [number, number] => { const much = width * height / MODEST; return much > 2.2 ? [width / Math.sqrt(much), height / Math.sqrt(much)] : [width, height]; };
/** It enlarges its own first pass, so what it draws at is half of what comes out. */
const drawsHalf = (graph: Graph): boolean => Object.values(graph).some((node) => /LatentUpsampl|LatentUpscaleModelLoader/u.test(node.class_type));
/** Sizes both the canvas and this studio's menus can live with. */
const stepOf = (graph: Graph, table: NodeTable, places: Places): number => { const steps = places.width.map((place) => specAt(graph, table, place)?.step ?? 1), largest = Math.max(16, ...steps); return largest > 128 ? 16 : largest; };

export function draft(workflow: unknown, table: NodeTable, task: Task, kind: "image" | "video", help: Help = {}): Draft {
  const converted = convertWorkflow(workflow, table);
  if (converted.notes.length) throw new Unfit(`these nodes are not there: ${converted.notes.slice(0, 5).join(", ")}`);
  const chosen = chosenSize(converted.graph), size = help.size ?? (chosen && modest(chosen)) ?? (kind === "video" ? [864, 480] as [number, number] : [1024, 1024] as [number, number]);
  const { graph: raw, places, loaders } = simplify(converted.graph, table, { ...(help.drop ? { drop: help.drop } : {}), size, ...(help.sizeAt ? { sizeAt: help.sizeAt } : {}), ...(help.set ? { set: help.set } : {}), plainPrompt: true });
  let graph = raw;
  const speechless = ["upscale", "vupscale"].includes(task), value = ([node, input]: Place): unknown => graph[node]!.inputs[input];
  if (!speechless && !places.prompt.length) throw new Unfit("no place for the prompt was found");
  if (["edit", "i2i", "inpaint", "i2v", "upscale"].includes(task) && !places.pictures.length) throw new Unfit("no picture goes in");
  if (task === "vupscale" && !places.video.length) throw new Unfit("no video goes in");

  let multiple = help.multiple ?? stepOf(graph, table, places);
  if (task === "inpaint") { const why = paintedArea(graph, places, multiple); if (why) throw new Unfit(why); }
  else if (task === "edit") workingSize(graph, places, multiple);
  else if (task === "i2v" && !places.width.length) { graph = ownSize(graph, places, help.size ?? [864, 480], table); multiple = help.multiple ?? stepOf(graph, table, places); }
  graph = keepUsed(graph, table);
  for (const [index, node] of [...places.pictures, ...places.last].entries()) { if (!graph[node]) throw new Unfit("a picture of the sample is not used"); graph[node].inputs.image = `xueness/picture-${index + 1}.png`; }
  const trims = optionalPictures(graph, table, places);
  for (const node of places.video) { const name = Object.keys(graph[node]!.inputs).find((key) => ["file", "video"].includes(key)) ?? "file"; graph[node]!.inputs[name] = "xueness/video.mp4"; }
  for (const [node, input] of places.prompt) graph[node]!.inputs[input] = "";

  const roles = new Set<string>(), found = loaders.map((loader) => {
    const hint = converted.models.find((model) => model.name === loader.name && model.folder === loader.folder) ?? converted.models.find((model) => model.name === loader.name.split("/").at(-1));
    if (!hint) throw new Unfit(`no address for ${loader.folder}/${loader.name}`);
    const name = ROLES[loader.folder] ?? loader.folder;
    let role = name;
    for (let count = 2; roles.has(role); count += 1) role = `${name}${count}`;
    roles.add(role);
    return { ...loader, hint, role };
  });
  if (!roles.has("model") && !roles.has("checkpoint")) throw new Unfit("no model is loaded");

  const alone = Object.keys(help).length === 0, half = help.half ?? (alone && places.width.length > 0 && drawsHalf(graph));
  // Half of the finished size still has to be a size the first pass can draw.
  if (alone && half) multiple *= 2;
  const whole = (side: number): number => !alone ? side : Math.max(multiple, Math.round(side / multiple) * multiple);
  const params: Record<string, unknown> = places.seed.length ? { seed: { default: -1, min: -1, max: Number.MAX_SAFE_INTEGER, step: 1 } } : {}, top = kind === "video" ? 1920 : 2048;
  if (places.width.length) for (const side of ["width", "height"] as const) { const wide = whole(number(value(places[side][0]!), 1024) * (half ? 2 : 1)); params[side] = { default: wide, min: 256, max: Math.max(top, wide), step: multiple }; } else { places.fullWidth = []; places.fullHeight = []; }
  const steps = [...new Set(places.steps.map(value))], cfg = [...new Set(places.cfg.map(value))];
  if (steps.length === 1 && number(steps[0], 1) > 1) params.steps = { default: steps[0], min: Math.max(1, Math.min(4, number(steps[0], 4))), max: Math.max(12, Math.min(100, number(steps[0], 20) * 2)), step: 1 }; else places.steps = [];
  if (cfg.length === 1 && number(cfg[0], 1) > 1) params.cfg = { default: cfg[0], min: 1, max: 12, step: 0.1 }; else places.cfg = [];
  if (places.negative.length && params.cfg) params.negative = { default: String(value(places.negative[0]!) ?? "") }; else places.negative = [];
  if (places.batch.length === 1 && kind === "image" && !places.pictures.length) params.batch = { default: 1, min: 1, max: 8, step: 1 }; else places.batch = [];
  const clip = kind === "video" && !speechless ? help.clip ?? clipOf(graph, table, places) : null;
  if (clip && places.length.length) params.seconds = { default: clip.seconds, min: 1, max: clip.max, step: 1 }; else places.length = [];
  if (task === "upscale" && places.scale.length) params.scale = { default: 2, min: 1, max: Math.max(4, number(value(places.scale[0]!), 4)), step: 0.5 }; else places.scale = [];
  if (places.grow.length) params.grow = { default: 8, min: 0, max: 64, step: 1 };
  // Work for the time estimate: a fixed schedule names its noise levels, and a first stage at half size is a quarter of the work.
  const fixed = Object.values(graph).filter((node) => node.class_type === "ManualSigmas").map((node) => String(node.inputs.sigmas).split(",").filter((row) => row.trim()).length - 1).sort((a, b) => b - a);
  const passes = params.steps ? 0 : fixed.reduce((sum, count, index) => sum + (index === 0 && (half || help.sizeAt) ? count / 4 : count), 0) || number(steps[0], 1);
  const broken = sound(graph, table);
  if (broken.length) throw new Unfit(broken.slice(0, 3).join("; "));

  return { loaders: found, finish: (parts) => ({
    ...(half ? { half: true } : {}), graph: Object.fromEntries(Object.entries(graph).map(([key, node]) => [key, { class_type: node.class_type, inputs: node.inputs, ...(node._meta?.title ? { _meta: { title: node._meta.title } } : {}) }])),
    places: Object.fromEntries(Object.entries(places).filter(([, rows]) => rows.length)) as CatalogueRecipe["places"], parts, params: params as CatalogueRecipe["params"], multiple,
    ...(passes ? { passes } : {}), ...(Object.values(graph).some((node) => node.class_type === "SplitImageToTileList") ? { tiled: true } : {}), ...(Object.keys(trims).length ? { trims } : {}),
    ...(places.pictures.length ? { pictures: { min: places.pictures.length - places.optional.length, max: places.pictures.length } } : {}), ...(clip && places.length.length ? { clip: { base: clip.base, every: clip.every, fps: clip.fps } } : {}),
  }) };
}
