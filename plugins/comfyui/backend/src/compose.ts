/**
 * Workflows put together from recipes. A recipe is a whole workflow for one model; here one draws, the next samples its
 * picture again, another enlarges or animates it. Any recipe that draws from text can also be a second sampling: its
 * empty canvas gives way to the picture, read with its own VAE, and it only starts from part of the noise.
 *
 * Everything works on the graph itself: a stage is put in, taken out or exchanged by joining the ends again. Nothing
 * keeps a second description that could say something else than what runs.
 */
import { isLink, linksOf, order, type Graph, type Link } from "./graph.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import { consumers, isCanvas, isReading, isSampler, readStages, SAMPLER, samplerSettings, sizer, upstream, type Stage } from "./passes.ts";
import type { NodeTable } from "./nodes.ts";
import { complete, isNumberSpec, resolveParts, type Installed, type Recipe } from "./recipes.ts";
import { ComfyError, type Dict, type Params, type Task } from "./types.ts";

export type Step =
  /** Draws from the words (and the pictures of the form). */
  | { do: "draw"; recipe: string; set?: Dict }
  /** Starts from the picture in the form, at about a megapixel. */
  | { do: "given" }
  /** Samples the picture again: `denoise` of it is drawn anew, after growing it `grow` times. */
  | { do: "redraw"; recipe: string; denoise: number; grow?: number; by?: "picture" | "latent"; method?: string; /** An upscaling model that enlarges first. */ with?: FileId; tiles?: boolean; set?: Dict }
  /** Sends the picture (or video) through a recipe that takes one: an edit, an upscaler, a video model. */
  | { do: "through"; recipe: string; set?: Dict }
  | { do: "enlarge"; grow: number; with?: FileId }
  | { do: "sharpen"; strength?: number };
/** Something on its way through the workflow. Sizes are 0 where a picture of the user's decides them. */
interface Carried { link: Link; video: boolean; width: number; height: number }
export interface Kitchen { recipe(id: string): Recipe; installed: Installed; /** What the form says: words, size, seed, pictures. */ params: Dict }

export const TILE = 1024, OVERLAP = 128;
/** Stands for a picture that is not there yet. */
export const HANDED = "xueness/handed-on.png";
const ENDS = /^(?:Save|Preview)/u, DECODES = /^VAEDecode(?!Audio)/u;
export const FIRST_LOOK = "First sampling";
/** Whether a node only shows the picture on its way. */
export const isLook = (graph: Graph, id: string): boolean => graph[id]?.class_type === "PreviewImage" && graph[id]!._meta?.title === FIRST_LOOK;
const unfit = (zh: string, en: string): ComfyError => new ComfyError(422, "does_not_fit", zh, en);
const snap = (value: number, multiple: number): number => Math.max(multiple, Math.round(value / multiple) * multiple);
export const factorOf = (file: string): number => Number(/(?:^|[^\d])([248])x|x([248])/iu.exec(file)?.slice(1).find(Boolean)) || 4;

/** A graph being taken apart and put together. */
export class Bench {
  graph: Graph;
  private last: number;
  constructor(graph: Graph = {}) { this.graph = structuredClone(graph); this.last = Math.max(0, ...Object.keys(graph).map((id) => /^\d+$/u.test(id) ? Number(id) : 0)); }
  add(type: string, inputs: Dict, title?: string): Link { const id = String(this.last += 1); this.graph[id] = { class_type: type, inputs, ...(title ? { _meta: { title } } : {}) }; return [id, 0]; }
  /** Takes in another workflow under new numbers; answers where its nodes are now. */
  graft(piece: Graph): (link: Link) => Link {
    const names = new Map(Object.keys(piece).map((id) => [id, String(this.last += 1)])), to = (link: Link): Link => [names.get(link[0]) ?? link[0], link[1]];
    for (const [id, node] of Object.entries(piece)) this.graph[names.get(id)!] = { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).map(([name, value]) => [name, isLink(value) ? to(value) : value])) };
    return to;
  }
  /** Whoever took `from` takes `to` now. */
  rewire(from: Link, to: Link, only: ReadonlySet<string> | null = null): void { for (const { id, input } of consumers(this.graph, from)) if (id !== to[0] && (!only || only.has(id))) this.graph[id]!.inputs[input] = [...to]; }
}

/** The result of a workflow without the node that saves it. */
function openEnd(graph: Graph): { graph: Graph; link: Link; video: boolean } {
  const ends = Object.entries(graph).filter(([, node]) => ENDS.test(node.class_type)), main = ends.find(([, node]) => /^Save/u.test(node.class_type)) ?? ends[0], out = main && linksOf(main[1]).find(({ input }) => /^(?:images|video|filenames)$/u.test(input));
  if (!main || !out) throw unfit("这个工作流没有可以接下去的结果", "This workflow has no result to go on from");
  return { graph: Object.fromEntries(Object.entries(graph).filter(([id]) => !ends.some(([end]) => end === id))), link: out.from, video: out.input === "video" };
}
const build = (recipe: Recipe, params: Params, installed: Installed): Graph => recipe.build(params, resolveParts(recipe, params, installed).file);
/** What the form says, as far as this recipe has a use for it. */
function paramsFor(recipe: Recipe, kitchen: Kitchen, set: Dict = {}): Params {
  const { prompt, negative, seed, width, height, seconds, encoderOnCpu } = kitchen.params, words = { prompt: prompt || " ", seed, encoderOnCpu };
  // Things to avoid were written for one model; another one keeps its own list.
  return complete(recipe, { ...words, ...(negative && isNumberSpec(recipe.params.cfg) ? { negative } : {}), ...(width && height ? { width, height } : {}), ...(seconds ? { seconds } : {}), ...set });
}

/** Settings a source names for a stage. They count as they are, also where the recipe on its own would not offer them. */
function tune(graph: Graph, set: Dict | undefined): void {
  if (!set) return;
  for (const id of Object.keys(graph)) if (SAMPLER.test(graph[id]!.class_type)) for (const { key, node, input } of samplerSettings(graph, null, id)) if (["steps", "cfg", "sampler", "scheduler"].includes(key) && set[key] !== undefined && typeof set[key] === typeof graph[node]!.inputs[input]) graph[node]!.inputs[input] = set[key];
}

/** The only sampler of a workflow, the node that decodes for it, and the VAE it decodes with. */
function heart(graph: Graph): { sampler: string; decode: string; vae: Link } | null {
  const samplers = Object.keys(graph).filter((id) => SAMPLER.test(graph[id]!.class_type)), sampler = samplers[0];
  if (samplers.length !== 1 || !sampler || !isLink(graph[sampler]!.inputs.latent_image)) return null;
  const decode = Object.keys(graph).find((id) => DECODES.test(graph[id]!.class_type) && upstream(graph, id).has(sampler)), vae = decode && graph[decode]!.inputs.vae;
  return decode && isLink(vae) ? { sampler, decode, vae } : null;
}
const redraws = new Map<string, boolean>();
/** Whether a recipe that draws from text can also draw on from a picture. */
export function canRedraw(recipe: Recipe): boolean {
  if (recipe.task !== "t2i") return false;
  if (!redraws.has(recipe.id)) {
    const graph = recipe.build(complete(recipe, { prompt: "x" }), (role) => role), found = heart(graph), latent = found && graph[found.sampler]!.inputs.latent_image;
    redraws.set(recipe.id, !!found && isLink(latent) && isCanvas(graph[latent[0]]!));
  }
  return redraws.get(recipe.id)!;
}

/** Starts a sampler from part of the noise only. */
function partOfNoise(bench: Bench, sampler: string, denoise: number): void {
  const node = bench.graph[sampler]!;
  if ("denoise" in node.inputs) { node.inputs.denoise = denoise; return; }
  const { sigmas } = node.inputs;
  if (!isLink(sigmas)) throw unfit("这个模型的采样方式不能只重画一部分", "This model's way of sampling can not redraw only a part");
  const schedule = bench.graph[sigmas[0]]!;
  if ("denoise" in schedule.inputs) schedule.inputs.denoise = denoise;
  else { const [id] = bench.add("SplitSigmasDenoise", { sigmas: [...sigmas], denoise }, "Only the last part"); node.inputs.sigmas = [id, 1]; }
}
const sameSource = (graph: Graph, a: Link, b: Link): boolean => a[1] === b[1] && (a[0] === b[0] || graph[a[0]]!.class_type === graph[b[0]]!.class_type && JSON.stringify(graph[a[0]]!.inputs) === JSON.stringify(graph[b[0]]!.inputs));

function enlarge(bench: Bench, from: Carried, grow: number, file: FileId | undefined, to: { width: number; height: number } | null): Carried {
  let { link } = from, factor = 1;
  if (file) { const { name } = MODEL_FILES[file]!; link = bench.add("ImageUpscaleWithModel", { upscale_model: bench.add("UpscaleModelLoader", { model_name: name }, "Upscaling model"), image: link }, "Enlarge with a model"); factor = factorOf(name); }
  if (to) { if (factor !== 1 || to.width !== from.width || to.height !== from.height) link = bench.add("ImageScale", { image: link, upscale_method: "lanczos", width: to.width, height: to.height, crop: "disabled" }, "Enlarge"); return { ...from, ...to, link }; }
  if (grow !== factor) link = bench.add("ImageScaleBy", { image: link, upscale_method: "lanczos", scale_by: Math.round(grow / factor * 1000) / 1000 }, "Enlarge");
  return { ...from, link, width: 0, height: 0 };
}

function redraw(bench: Bench, from: Carried, step: Extract<Step, { do: "redraw" }>, kitchen: Kitchen, to: { width: number; height: number } | null = null): Carried {
  const recipe = kitchen.recipe(step.recipe), grow = step.grow ?? 1, { multiple } = recipe;
  if (!canRedraw(recipe)) throw unfit(`「${recipe.title.zh}」不能接着别的图画`, `"${recipe.title.en}" can not go on from a picture`);
  const goal = to ?? (from.width ? { width: snap(from.width * grow, multiple), height: snap(from.height * grow, multiple) } : null), tiles = step.tiles === true && step.by !== "latent";
  const params = paramsFor(recipe, kitchen, step.set), held = tiles ? { width: TILE, height: TILE } : goal ?? { width: params.width, height: params.height };
  // A finished size may be larger than what the model draws from nothing.
  const end = openEnd(build(recipe, { ...params, ...held, batch: 1 }, kitchen.installed)), core = heart(end.graph)!, at = (tune(end.graph, step.set), bench.graft(end.graph)), [sampler] = at([core.sampler, 0]), [decode] = at([core.decode, 0]), vae = at(core.vae);
  const canvas = bench.graph[sampler]!.inputs.latent_image as Link, before = bench.graph[from.link[0]]!;
  let latent: Link, whole = goal;
  if (step.by === "latent") {
    const direct = DECODES.test(before.class_type) && isLink(before.inputs.samples) && isLink(before.inputs.vae) && sameSource(bench.graph, before.inputs.vae, vae) ? before.inputs.samples : null, read = direct ?? bench.add("VAEEncode", { pixels: from.link, vae }, "Read picture");
    latent = goal && (goal.width !== from.width || goal.height !== from.height) ? bench.add("LatentUpscale", { samples: read, upscale_method: step.method ?? "bicubic", width: goal.width, height: goal.height, crop: "disabled" }, "Enlarge the latent") : grow !== 1 ? bench.add("LatentUpscaleBy", { samples: read, upscale_method: step.method ?? "bicubic", scale_by: grow }, "Enlarge the latent") : read;
  } else {
    let picture = step.with || goal ? enlarge(bench, from, grow, step.with, goal).link : from.link;
    if (!goal) { picture = bench.add("ImageScaleToTotalPixels", { image: picture, upscale_method: "lanczos", megapixels: Math.min(16, Math.round(grow * grow * 100) / 100), resolution_steps: multiple }, "Working size"); whole = null; }
    if (tiles) picture = bench.add("SplitImageToTileList", { image: picture, tile_width: TILE, tile_height: TILE, overlap: OVERLAP }, "Cut into tiles");
    latent = bench.add("VAEEncode", { pixels: picture, vae }, "Read picture");
    if (!goal && !tiles) {
      // Schedules that depend on the size read it from the picture.
      const size = bench.add("GetImageSize", { image: picture }, "Picture size");
      for (const node of Object.values(bench.graph)) if (/Scheduler|ModelSampling/u.test(node.class_type) && node.inputs.width === held.width && node.inputs.height === held.height) { node.inputs.width = [size[0], 0]; node.inputs.height = [size[0], 1]; }
    }
  }
  bench.graph[sampler]!.inputs.latent_image = latent;
  if (!consumers(bench.graph, canvas).length && isCanvas(bench.graph[canvas[0]]!) && !Object.values(bench.graph).some((node) => linksOf(node).some((row) => row.from[0] === canvas[0]))) delete bench.graph[canvas[0]];
  partOfNoise(bench, sampler, Math.min(1, Math.max(0.01, step.denoise)));
  let link: Link = [decode, 0];
  if (tiles) {
    const final = whole ? { final_width: whole.width, final_height: whole.height } : (() => { const size = bench.add("GetImageSize", { image: (bench.graph[(bench.graph[latent[0]]!.inputs.pixels as Link)[0]]!.inputs.image as Link) }, "Picture size"); return { final_width: [size[0], 0], final_height: [size[0], 1] }; })();
    link = bench.add("ImageMergeTileList", { image_list: link, ...final, overlap: OVERLAP }, "Join the tiles");
  }
  return { link, video: false, width: whole?.width ?? 0, height: whole?.height ?? 0 };
}

/** Sends what there is through a recipe that takes a picture or a video. */
function through(bench: Bench, from: Carried, step: Extract<Step, { do: "through" }>, kitchen: Kitchen): Carried {
  const recipe = kitchen.recipe(step.recipe), takesVideo = recipe.takesVideo === true;
  if (takesVideo !== from.video || (!takesVideo && !recipe.pictures)) throw unfit(`「${recipe.title.zh}」接不上前面的结果`, `"${recipe.title.en}" does not take what comes before it`);
  const shape: Dict = {};
  if (recipe.params.width && from.width && from.height) { const { width, height } = complete(recipe, {}), area = width * height, ratio = from.width / from.height; shape.width = Math.sqrt(area * ratio); shape.height = Math.sqrt(area / ratio); }
  const params = { ...paramsFor(recipe, { ...kitchen, params: { ...kitchen.params, width: 0, height: 0 } }, { ...shape, ...step.set }), images: takesVideo ? [] : [HANDED], video: takesVideo ? HANDED : "", mask: "", lastImage: "" };
  const end = openEnd(build(recipe, params, kitchen.installed)), at = bench.graft(end.graph);
  for (const [id, node] of Object.entries(bench.graph)) if (Object.values(node.inputs).includes(HANDED)) { bench.rewire([id, 0], from.link); delete bench.graph[id]; }
  const grown = recipe.params.scale ? params.scale : 0;
  return { link: at(end.link), video: end.video, width: recipe.params.width ? params.width : Math.round(from.width * grown), height: recipe.params.height ? params.height : Math.round(from.height * grown) };
}

function apply(bench: Bench, from: Carried | null, step: Step, kitchen: Kitchen): Carried {
  if (step.do === "draw") {
    const recipe = kitchen.recipe(step.recipe), { images, mask, video, lastImage } = kitchen.params, params = paramsFor(recipe, kitchen, { ...step.set, images, mask, video, lastImage }), end = openEnd(build(recipe, params, kitchen.installed)), at = (tune(end.graph, step.set), bench.graft(end.graph));
    return { link: at(end.link), video: end.video, width: recipe.params.width ? params.width : 0, height: recipe.params.height ? params.height : 0 };
  }
  if (step.do === "given") {
    const [name] = Array.isArray(kitchen.params.images) ? kitchen.params.images as string[] : [], loaded = bench.add("LoadImage", { image: name || "picture.png" }, "Source picture");
    return { link: bench.add("ImageScaleToTotalPixels", { image: loaded, upscale_method: "lanczos", megapixels: 1, resolution_steps: 1 }, "Working size"), video: false, width: 0, height: 0 };
  }
  if (!from) throw unfit("工作流要先画出一张图，才能接着处理", "A workflow has to draw something before it can go on with it");
  if (step.do === "through") return through(bench, from, step, kitchen);
  if (from.video) throw unfit("这一步只能处理图片，前面出来的是视频", "This step takes pictures, but what comes before it is a video");
  if (step.do === "redraw") return redraw(bench, from, step, kitchen);
  if (step.do === "enlarge") return enlarge(bench, from, step.grow, step.with, from.width ? { width: Math.round(from.width * step.grow), height: Math.round(from.height * step.grow) } : null);
  return { ...from, link: bench.add("ImageSharpen", { image: from.link, sharpen_radius: 1, sigma: 0.6, alpha: step.strength ?? 0.4 }, "Sharpen") };
}

/** Nodes that do the very same are one node: two samplings share a model, a text or a VAE instead of loading it twice. */
export function fuse(graph: Graph): Graph {
  const next = structuredClone(graph), seen = new Map<string, string>();
  for (const id of order(next).sorted) {
    const node = next[id]!;
    if (ENDS.test(node.class_type)) continue;
    const key = `${node.class_type}|${JSON.stringify(Object.entries(node.inputs).sort(([a], [b]) => a < b ? -1 : 1))}`, first = seen.get(key);
    if (first === undefined) { seen.set(key, id); continue; }
    for (const other of Object.values(next)) for (const { input, from } of linksOf(other)) if (from[0] === id) other.inputs[input] = [first, from[1]];
    delete next[id];
  }
  return next;
}
/** Only what leads to a result that is saved or shown. */
export function sweep(graph: Graph, table: NodeTable | null): Graph {
  const ends = Object.keys(graph).filter((id) => ENDS.test(graph[id]!.class_type) || table?.get(graph[id]!.class_type)?.output === true), kept = new Set(ends.flatMap((id) => [...upstream(graph, id)]));
  return ends.length ? Object.fromEntries(Object.entries(graph).filter(([id]) => kept.has(id))) : graph;
}

export function compose(steps: readonly Step[], kitchen: Kitchen, task: Task): Graph {
  const bench = new Bench();
  let at: Carried | null = null;
  for (const [index, step] of steps.entries()) {
    const next: Carried = apply(bench, at, step, kitchen);
    // The first sampling can be looked at beside what the later ones made of it.
    if (at && index > 0 && step.do === "redraw" && steps[index - 1]!.do === "draw") bench.add("PreviewImage", { images: at.link }, FIRST_LOOK);
    at = next;
  }
  if (!at) throw unfit("工作流是空的", "The workflow is empty");
  if (at.video) bench.add("SaveVideo", { video: at.link, filename_prefix: `xueness/${task}`, format: "auto", "format.codec": "auto", codec: "auto" }, "Save"); else bench.add("SaveImage", { images: at.link, filename_prefix: `xueness/${task}` }, "Save");
  return sweep(fuse(bench.graph), null);
}

// -- changing one that is there ---------------------------------------------------------------------------------
export type Change =
  | { op: "add"; /** The stage it goes behind. */ after: string; step: Step }
  | { op: "remove"; stage: string }
  | { op: "swap"; stage: string; recipe: string }
  | { op: "lora"; stage: string; name: string; strength: number }
  /** Takes a LoRA out again; `node` is its loader. */
  | { op: "unlora"; node: string }
  /** Another size or shape for the first sampling; everything after it grows along. */
  | { op: "size"; width: number; height: number };

const videoOut = (graph: Graph, link: Link, table: NodeTable | null): boolean => (table?.get(graph[link[0]]!.class_type)?.outputs[link[1]]?.type ?? (graph[link[0]]!.class_type === "CreateVideo" ? "VIDEO" : "IMAGE")) === "VIDEO";
/** Where a sampling leaves its picture. */
export function pictureOf(graph: Graph, stages: readonly Stage[], sampler: string): Link | null {
  const next = stages.slice(stages.findIndex((stage) => stage.id === sampler) + 1).find((stage) => stage.kind === "decode" && upstream(graph, stage.id).has(sampler));
  return next ? [next.id, 0] : null;
}
/** The first decoding downstream says which VAE a latent belongs to. */
function vaeAfter(graph: Graph, id: string): Link | null {
  const queue = [id], seen = new Set<string>();
  while (queue.length) { const at = queue.shift()!; if (seen.has(at)) continue; seen.add(at); const { class_type: type, inputs } = graph[at]!; if (DECODES.test(type) && isLink(inputs.vae)) return inputs.vae; for (const [next, node] of Object.entries(graph)) if (linksOf(node).some(({ from }) => from[0] === at)) queue.push(next); }
  return null;
}
/** A sampling that hands its latent on hands on its picture instead, so that something can stand in between. */
function throughPicture(bench: Bench, table: NodeTable | null, sampler: string): Link {
  let picture = pictureOf(bench.graph, readStages(bench.graph, table), sampler);
  const takers = [0, 1].flatMap((slot) => consumers(bench.graph, [sampler, slot])).filter(({ id }) => !DECODES.test(bench.graph[id]!.class_type));
  if (!picture) { const vae = vaeAfter(bench.graph, sampler); if (!vae) throw unfit("找不到这一段的画面从哪里出来", "Where this stage leaves its picture can not be told"); picture = bench.add("VAEDecode", { samples: [sampler, 0], vae: [...vae] }, "Decode"); }
  for (const { id, input } of takers) { const vae = vaeAfter(bench.graph, id); if (vae && isReading(bench.graph[id]!.class_type)) bench.graph[id]!.inputs[input] = bench.add("VAEEncode", { pixels: [...picture], vae: [...vae] }, "Read picture"); else if (vae && isSampler(bench.graph, id, table)) bench.graph[id]!.inputs[input] = bench.add("VAEEncode", { pixels: [...picture], vae: [...vae] }, "Read picture"); }
  return picture;
}
/** What a later sampling starts from: back through enlarging and reading to where a picture or latent was made. */
function sourceOf(graph: Graph, sampler: string): Link | null {
  let at = graph[sampler]!.inputs.latent_image;
  for (let hop = 0; hop < 12 && isLink(at); hop += 1) { const node = graph[at[0]]!; if (!isReading(node.class_type)) return at; const next = linksOf(node).find(({ input }) => /^(?:pixels|samples|image|input)$/u.test(input)); if (!next) return null; at = next.from; }
  return null;
}

/** The shape of the workflow after one change. Values are set directly on the graph and need none of this. */
export function change(source: Graph, wanted: Change, kitchen: Kitchen, table: NodeTable | null): Graph {
  const stages = readStages(source, table), find = (id: string): Stage => { const stage = stages.find((row) => row.id === id || row.nodes.includes(id)); if (!stage) throw new ComfyError(404, "unknown_stage", "工作流里没有这一段", "The workflow has no such stage"); return stage; };
  const bench = new Bench(source), size = sizer(source);
  const done = (): Graph => { const next = sweep(fuse(bench.graph), table); if (!Object.values(next).some((node) => /^Save/u.test(node.class_type))) throw unfit("这样改以后就没有结果了", "This change would leave no result"); return next; };
  const swapEnds = (old: Link, next: Link, before: ReadonlySet<string>): Graph => { bench.rewire(old, next, before); return done(); };

  if (wanted.op === "size") {
    const old = stages.find((stage) => stage.kind === "sample")?.size;
    if (!old) throw unfit("这个工作流的大小跟着图片走", "The size of this workflow follows its picture");
    const [across, down] = [wanted.width / old.width, wanted.height / old.height], fit = (value: number, factor: number): number => snap(value * factor, value % 32 === 0 ? 32 : value % 16 === 0 ? 16 : 8);
    const sides = [["width", across, old.width, wanted.width], ["height", down, old.height, wanted.height], ["final_width", across, old.width, wanted.width], ["final_height", down, old.height, wanted.height]] as const;
    for (const { inputs } of Object.values(bench.graph)) for (const [name, factor, was, now] of sides) { const value = inputs[name]; if (typeof value === "number" && value > 16) inputs[name] = value === was ? now : fit(value, factor); }
    return bench.graph;
  }
  if (wanted.op === "lora") {
    const stage = find(wanted.stage), main = stage.models.find((row) => ["diffusion_models", "checkpoints"].includes(row.folder));
    if (!main) throw unfit("这一段没有能加 LoRA 的模型", "This stage has no model that takes a LoRA");
    // Behind the last LoRA that is there already.
    let at: Link = [main.node, 0];
    for (let hop = 0; hop < 20; hop += 1) { const next = consumers(bench.graph, at).find(({ id, input }) => input === "model" && /^LoraLoader/u.test(bench.graph[id]!.class_type)); if (!next) break; at = [next.id, 0]; }
    const takers = new Set(consumers(bench.graph, at).map(({ id }) => id));
    return swapEnds(at, bench.add("LoraLoaderModelOnly", { model: [...at], lora_name: wanted.name, strength_model: wanted.strength }, "LoRA"), takers);
  }
  if (wanted.op === "unlora") {
    const loader = bench.graph[wanted.node];
    if (!loader || !/^LoraLoader/u.test(loader.class_type)) throw new ComfyError(404, "unknown_stage", "工作流里没有这个 LoRA", "The workflow has no such LoRA");
    // What went through it goes past it now: the model, and for the older kind the text encoder.
    for (const [slot, input] of ["model", "clip"].entries()) { const from = loader.inputs[input]; if (isLink(from)) bench.rewire([wanted.node, slot], from); }
    return done();
  }
  if (wanted.op === "add") {
    const stage = find(wanted.after), at: Link = stage.kind === "sample" ? throughPicture(bench, table, stage.id) : stage.kind === "save" ? linksOf(source[stage.id]!)[0]!.from : stage.kind === "decode" || stage.kind === "finish" || stage.kind === "resize" && !/^Latent/u.test(source[stage.id]!.class_type) ? [stage.id, 0] : (() => { throw unfit("这个位置接不了东西，放在画面出来以后", "Nothing can go here; put it where a picture comes out"); })();
    if (stage.kind === "decode") { const last = stages.findLast((row) => row.kind === "sample" && upstream(source, stage.id).has(row.id)); if (last) throughPicture(bench, table, last.id); }
    // A video leaves its frames before it is put together; what takes videos wants the whole.
    const video = videoOut(bench.graph, at, table), sized = size(at), takers = new Set(consumers(bench.graph, at).map(({ id }) => id).filter((id) => bench.graph[id]!.class_type !== "PreviewImage"));
    const next = apply(bench, { link: at, video, width: sized?.width ?? 0, height: sized?.height ?? 0 }, wanted.step, { ...kitchen, params: { ...kitchen.params, ...wordsOf(stages) } });
    if (next.video !== video) return endAs(bench, at, next, done);
    if (wanted.step.do === "redraw" && !Object.values(bench.graph).some((node) => node.class_type === "PreviewImage")) bench.add("PreviewImage", { images: [...at] }, FIRST_LOOK);
    return swapEnds(at, next.link, takers);
  }
  const stage = find(wanted.stage);
  if (wanted.op === "remove") {
    if (stage.kind === "sample") {
      const from = sourceOf(source, stage.id);
      if (!from || stage.pass === 1) throw unfit("第一次采样是整张图的来源，不能拿掉，可以换别的模型", "The first sampling is where the picture comes from. It can not go, but it can use another model");
      const latent = /LATENT/u.test(table?.get(source[from[0]]!.class_type)?.outputs[from[1]]?.type ?? (SAMPLER.test(source[from[0]]!.class_type) ? "LATENT" : "IMAGE")), out: Link | null = latent ? [stage.id, 0] : pictureOf(source, stages, stage.id);
      if (!out) throw unfit("这一段和后面的连得太紧，拿不掉", "This stage is tied too closely to what follows");
      bench.rewire(out, from);
      return done();
    }
    const feeds = (id: string): Link | undefined => linksOf(source[id]!).find(({ input }) => /^(?:samples|image|input|image_target|destination|image1)$/u.test(input))?.from;
    let into = feeds(stage.id);
    while (into && stage.nodes.includes(into[0])) into = feeds(into[0]);
    if (!["resize", "finish"].includes(stage.kind) || !into) throw unfit("这一段是工作流离不开的，不能拿掉", "The workflow can not do without this stage");
    bench.rewire([stage.id, 0], into);
    return done();
  }
  if (stage.kind !== "sample") throw unfit("只有采样的那几段能换模型", "Only sampling stages can use another model");
  const recipe = kitchen.recipe(wanted.recipe), old = throughPicture(bench, table, stage.id), from = sourceOf(bench.graph, stage.id), words = { ...kitchen, params: { ...kitchen.params, ...wordsOf(stages, stage), ...(stage.size ? { width: stage.size.width, height: stage.size.height } : {}) } }, takers = new Set(consumers(bench.graph, old).map(({ id }) => id));
  const start = from && !isCanvas(bench.graph[from[0]]!) && canRedraw(recipe) ? from : null;
  if (start && stage.pass !== 1) {
    const picture = SAMPLER.test(bench.graph[start[0]]!.class_type) ? throughPicture(bench, table, start[0]) : start, sized = size(picture), next = redraw(bench, { link: picture, video: false, width: sized?.width ?? 0, height: sized?.height ?? 0 }, { do: "redraw", recipe: recipe.id, denoise: Number(stage.settings.find((row) => row.key === "denoise")?.value ?? stage.noise?.from ?? 0.4) || 0.4 }, words, stage.size && { width: snap(stage.size.width, recipe.multiple), height: snap(stage.size.height, recipe.multiple) });
    return swapEnds(old, next.link, takers);
  }
  const next = apply(bench, null, { do: "draw", recipe: recipe.id }, words);
  if (next.video !== videoOut(bench.graph, old, table)) throw unfit("图片模型和视频模型不能直接对换", "A picture model and a video model can not simply trade places");
  return swapEnds(old, next.link, takers);
}
/** The words of a workflow, so that a new stage says the same as the others. */
function wordsOf(stages: readonly Stage[], stage?: Stage): Dict {
  const at = stage ? stages.indexOf(stage) : stages.length, value = (key: "prompt" | "negative" | "seed"): unknown => stages.slice(0, at + 1).flatMap((row) => row.settings).findLast((row) => row.key === key)?.value ?? stages.flatMap((row) => row.settings).find((row) => row.key === key)?.value;
  const prompt = value("prompt"), seed = value("seed");
  return { ...(prompt ? { prompt } : {}), ...(typeof seed === "number" && seed > 0 ? { seed } : {}) };
}
/** A picture workflow that becomes a video, or the other way round, needs another way to save. */
function endAs(bench: Bench, old: Link, next: Carried, done: () => Graph): Graph {
  for (const { id } of consumers(bench.graph, old)) if (/^Save/u.test(bench.graph[id]!.class_type)) delete bench.graph[id];
  bench.add(next.video ? "SaveVideo" : "SaveImage", next.video ? { video: next.link, filename_prefix: "xueness/i2v", format: "auto", "format.codec": "auto", codec: "auto" } : { images: next.link, filename_prefix: "xueness/t2i" }, "Save");
  return done();
}
