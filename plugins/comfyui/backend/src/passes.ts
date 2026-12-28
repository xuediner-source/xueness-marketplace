/**
 * A workflow read as the stages a person thinks in: load, text, first sampling, second sampling, enlarge, decode, save.
 * The graph stays the only truth; this only says what it does, so whatever is shown is what ComfyUI gets, also for a
 * file from somebody else or one the text model changed. Every setting names the node and input it stands for.
 */
import { isLink, linksOf, order, type Graph, type GraphNode, type Link } from "./graph.ts";
import { activeInputs, type NodeTable, type Scalar } from "./nodes.ts";
import type { ParamKey } from "./types.ts";
import { modelFolder } from "./validate.ts";

export type StageKind = "source" | "load" | "text" | "control" | "sample" | "resize" | "decode" | "finish" | "look" | "save" | "other";
export type SettingKey = "prompt" | "negative" | "width" | "height" | "steps" | "cfg" | "sampler" | "scheduler" | "denoise" | "seed" | "start" | "end" | "batch" | "length" | "fps" | "grow" | "method" | "strength" | "file" | "amount";
export interface Setting { key: SettingKey; node: string; input: string; value: Scalar; min?: number; max?: number; step?: number; options?: Scalar[]; /** The setting of the form it stands for, while the form makes this workflow. */ param?: ParamKey }
export interface ModelUse { node: string; input: string; file: string; folder: string }
export interface Size { width: number; height: number }
export interface Stage {
  /** Its most important node. */
  id: string;
  kind: StageKind;
  nodes: string[];
  /** Sampling stages are counted from one. */
  pass?: number;
  /** Files it reads, the drawing model first; for a sampling stage the ones it draws with, wherever they were loaded. */
  models: ModelUse[];
  settings: Setting[];
  /** The size of what comes out, where that can be told. */
  size: Size | null;
  /** Out of what size, for one that changes it. */
  before?: Size | null;
  /** Noise it starts with and leaves, from 1 (nothing but noise) to 0 (finished). */
  noise?: { from: number; to: number };
  /** Steps it really runs. */
  runs?: number;
  /** It works on squares of the picture, one after another. */
  tiles?: number;
  /** It works on a clip a stretch at a time. */
  stretches?: boolean;
  /** Uses text or models an earlier stage already has. */
  shares?: boolean;
}

export const SAMPLER = /^(?:KSampler|KSamplerAdvanced|SamplerCustom|SamplerCustomAdvanced)$/u;
const RESIZE = /^(?:LatentUpscale(?:By)?|ImageScale(?:By|ToTotalPixels|ToMaxDimension)?|ImageUpscaleWithModel|ResizeImageMaskNode|LTXVLatentUpsampler)$/u;
const JOIN = "ImageMergeTileList", DECODE = /^VAEDecode(?!Audio)|^ImageMergeTileList$/u, SOURCE = /^Load(?:Image|Video|Audio)/u, SAVE = /^(?:Save|Preview)/u, TEXT = /TextEncode|^MiniMaxH3ImageToVideo$/u;
const CONTROL = /ControlNet|Controlnet|ReferenceLatent|ReferenceMultiLatent|FluxKontextMulti|IPAdapter|StyleModel|CLIPVision|Canny/u;
const FINISH = /^(?:ImageSharpen|ImageBlur|ImageAddNoise|ColorTransfer|ImageBlend|ImageStitch|ImageInvert|ImageCompositeMasked)$/u;
const LOADER = /Loader/u;
/** Decoding and reading back in between two samplings change nothing about the picture's meaning. */
const READ = /^VAEEncode/u, TILED = "SplitImageToTileList";

const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const isScalar = (value: unknown): value is Scalar => ["string", "number", "boolean"].includes(typeof value);
export const consumers = (graph: Graph, from: Link): { id: string; input: string }[] => Object.entries(graph).flatMap(([id, node]) => linksOf(node).filter((row) => row.from[0] === from[0] && row.from[1] === from[1]).map(({ input }) => ({ id, input })));

/** Where a value really stands: an input may take it from a node that only holds it. */
export function placeOf(graph: Graph, id: string, input: string): { node: string; input: string; value: Scalar } | null {
  for (let at = id, name = input, hop = 0; hop < 6; hop += 1) {
    const value = graph[at]?.inputs[name];
    if (isScalar(value)) return { node: at, input: name, value };
    if (!isLink(value) || !/^Primitive/u.test(graph[value[0]]?.class_type ?? "")) return null;
    [at, name] = [value[0], "value"];
  }
  return null;
}
/** Everything a node needs, itself included. */
export function upstream(graph: Graph, id: string, stop: (id: string) => boolean = () => false): Set<string> {
  const seen = new Set<string>(), queue = [id];
  while (queue.length) { const at = queue.pop()!; if (seen.has(at) || !graph[at] || stop(at)) continue; seen.add(at); for (const { from } of linksOf(graph[at])) queue.push(from[0]); }
  return seen;
}
export const isSampler = (graph: Graph, id: string, table: NodeTable | null): boolean => {
  const node = graph[id];
  if (!node) return false;
  if (SAMPLER.test(node.class_type)) return true;
  // Samplers of extensions: they turn a latent into another by means of steps.
  return isLink(node.inputs.latent_image) && ("steps" in node.inputs || isLink(node.inputs.sigmas)) && (table?.get(node.class_type)?.outputs.some((out) => out.type === "LATENT") ?? /sampler/iu.test(node.class_type));
};

/** Sizes travel along the pictures and latents; a chosen picture's own size is not known here. */
export function sizer(graph: Graph): (link: Link | undefined) => Size | null {
  const known = new Map<string, Size | null>();
  const of = (link: Link | undefined, depth = 0): Size | null => {
    if (!link || depth > 60) return null;
    const [id] = link, node = graph[id];
    if (!node) return null;
    if (known.has(id)) return known.get(id)!;
    known.set(id, null);
    const { inputs, class_type: type } = node, into = (name: string): Size | null => of(isLink(inputs[name]) ? inputs[name] : undefined, depth + 1), width = number(placeOf(graph, id, "width")?.value ?? inputs.final_width), height = number(placeOf(graph, id, "height")?.value ?? inputs.final_height);
    const times = (size: Size | null, factor: number | null): Size | null => size && factor ? { width: Math.round(size.width * factor), height: Math.round(size.height * factor) } : null;
    let size: Size | null;
    if (width && width > 1 && height && height > 1 && !/Scheduler|ModelSampling/u.test(type)) size = { width, height };
    else if (/ScaleBy|UpscaleBy/u.test(type)) size = times(into("image") ?? into("samples"), number(inputs.scale_by));
    else if (type === "ImageUpscaleWithModel") { const loader = isLink(inputs.upscale_model) ? graph[inputs.upscale_model[0]] : undefined; size = times(into("image"), Number(/(?:^|[^\d])([248])x|x([248])/iu.exec(String(loader?.inputs.model_name ?? ""))?.slice(1).find(Boolean)) || null); }
    else if (type === "ResizeImageMaskNode") size = times(into("input"), number(inputs["resize_type.multiplier"]));
    else if (type === "LTXVLatentUpsampler") size = times(into("samples"), 2);
    else if (type === "ImageScaleToTotalPixels") { const from = into("image"), pixels = number(inputs.megapixels); size = from && pixels ? times(from, Math.sqrt(pixels * 1024 * 1024 / (from.width * from.height))) : null; }
    else size = linksOf(node).filter(({ input }) => /^(?:samples|latent|latent_image|image|images|pixels|input|video|av_latent|video_latent|image_list|destination|source|resized_images|vae_conditioning|latents)$/u.test(input)).reduce<Size | null>((found, { from }) => found ?? of(from, depth + 1), null);
    known.set(id, size);
    return size;
  };
  return (link) => of(link);
}

function setting(graph: Graph, table: NodeTable | null, key: SettingKey, id: string, input: string): Setting[] {
  const at = placeOf(graph, id, input);
  if (!at) return [];
  const node = graph[at.node]!, spec = table?.get(node.class_type), found = spec && activeInputs(spec, node.inputs).find((row) => row.name === at.input);
  return [{ key, node: at.node, input: at.input, value: at.value, ...(found?.min !== undefined ? { min: found.min } : {}), ...(found?.max !== undefined ? { max: found.max } : {}), ...(found?.step !== undefined ? { step: found.step } : {}), ...(found?.options?.length ? { options: found.options.slice(0, 200) } : {}) }];
}
/** What a sampler is told, whichever way its settings are spread over helper nodes. */
export function samplerSettings(graph: Graph, table: NodeTable | null, id: string): Setting[] {
  const node = graph[id]!, own = (key: SettingKey, input: string, at = id): Setting[] => input in (graph[at]?.inputs ?? {}) ? setting(graph, table, key, at, input) : [], to = (name: string): string | null => isLink(node.inputs[name]) ? node.inputs[name][0] : null;
  const out = [...own("steps", "steps"), ...own("cfg", "cfg"), ...own("sampler", "sampler_name"), ...own("scheduler", "scheduler"), ...own("denoise", "denoise"), ...own("seed", "seed"), ...own("seed", "noise_seed"), ...own("start", "start_at_step"), ...own("end", "end_at_step")];
  const noise = to("noise"), guider = to("guider"), sampler = to("sampler"), sigmas = to("sigmas");
  if (noise) out.push(...own("seed", "noise_seed", noise));
  if (guider) out.push(...own("cfg", "cfg", guider));
  if (sampler) out.push(...own("sampler", "sampler_name", sampler));
  for (let at = sigmas, hop = 0; at && graph[at] && hop < 6; hop += 1) { out.push(...own("steps", "steps", at), ...own("scheduler", "scheduler", at), ...own("denoise", "denoise", at)); const next = Object.values(graph[at]!.inputs).find((value): value is Link => isLink(value) && value[0] in graph && /Sigma|Schedul/u.test(graph[value[0]]!.class_type)); at = next?.[0] ?? null; }
  const canvas = isLink(node.inputs.latent_image) ? node.inputs.latent_image[0] : null;
  if (canvas && isCanvas(graph[canvas]!) && Number(graph[canvas]!.inputs.width) !== 0) out.push(...own("width", "width", canvas), ...own("height", "height", canvas), ...own("batch", "batch_size", canvas), ...own("length", "length", canvas));
  return out.filter((row, index) => out.findIndex((other) => other.key === row.key) === index);
}
/** An empty picture to start from. */
export const isCanvas = (node: GraphNode): boolean => "width" in node.inputs && "height" in node.inputs && !linksOf(node).some(({ input }) => /^(?:samples|pixels|image|latent|latent_image)$/u.test(input));

/** How noisy it starts and ends, and how many steps it runs. */
function noiseOf(graph: Graph, id: string, settings: readonly Setting[]): { noise: { from: number; to: number }; runs: number } {
  const value = (key: SettingKey): number | null => number(settings.find((row) => row.key === key)?.value), steps = value("steps"), start = value("start"), end = value("end");
  let at: string | null = isLink(graph[id]!.inputs.sigmas) ? graph[id]!.inputs.sigmas[0] : null, fixed = 0, first = 1, split = false;
  for (let hop = 0; at && graph[at] && hop < 6; hop += 1) { const node = graph[at]!; if (typeof node.inputs.sigmas === "string") { const rows = node.inputs.sigmas.split(",").map(Number).filter(Number.isFinite); fixed = rows.length - 1; first = Math.min(1, rows[0] ?? 1); } if (node.class_type === "SplitSigmasDenoise") split = true; at = Object.values(node.inputs).find((row): row is Link => isLink(row) && /Sigma|Schedul/u.test(graph[row[0]]?.class_type ?? ""))?.[0] ?? null; }
  const denoise = Math.min(1, Math.max(0, value("denoise") ?? 1)), all = steps ?? (fixed || 1);
  if (start !== null || end !== null) { const from = Math.min(all, start ?? 0), last = Math.min(all, end ?? all); return { noise: { from: 1 - from / all, to: 1 - last / all }, runs: Math.max(0, last - from) }; }
  // A schedule that is cut keeps only its last part; one that is told the amount spreads all its steps over it.
  return { noise: { from: Math.min(denoise, first), to: 0 }, runs: split ? Math.max(1, Math.floor(all * denoise)) : all };
}

const DRAWING = ["diffusion_models", "checkpoints"], rank = (folder: string): number => { const at = ["diffusion_models", "checkpoints", "loras", "controlnet", "model_patches", "upscale_models", "text_encoders", "vae"].indexOf(folder); return at < 0 ? 9 : at; };
function modelsIn(graph: Graph, ids: Iterable<string>): ModelUse[] {
  const out: ModelUse[] = [];
  for (const id of ids) { const node = graph[id]!; for (const [input, value] of Object.entries(node.inputs)) { const folder = typeof value === "string" ? modelFolder(node.class_type, input, value) || (/^ModelPatchLoader$/u.test(node.class_type) && input === "name" ? "model_patches" : null) : null; if (folder) out.push({ node: id, input, file: String(value), folder }); } }
  return out.sort((a, b) => rank(a.folder) - rank(b.folder));
}
/** The models a sampler draws with: what stands behind its model or guider, without the text and picture sides. */
export function drawnWith(graph: Graph, id: string): ModelUse[] {
  const from = [graph[id]!.inputs.model, graph[id]!.inputs.guider].find(isLink);
  if (!from) return [];
  const seen = new Set<string>(), queue = [from[0]];
  while (queue.length) { const at = queue.pop()!; if (seen.has(at) || !graph[at]) continue; seen.add(at); for (const { input, from: next } of linksOf(graph[at])) if (/^model|^unet|^lora|patch/iu.test(input)) queue.push(next[0]); }
  return modelsIn(graph, seen).filter((row) => DRAWING.includes(row.folder) || ["loras", "model_patches", "controlnet"].includes(row.folder));
}
/** Text that ends up on a sampler's side to avoid. */
function sideOf(graph: Graph, id: string): "prompt" | "negative" | null {
  const queue = [id], seen = new Set<string>();
  let found: "prompt" | "negative" | null = null;
  while (queue.length) { const at = queue.shift()!; if (seen.has(at)) continue; seen.add(at); for (const [next, node] of Object.entries(graph)) for (const { input, from } of linksOf(node)) if (from[0] === at) { if (/^positive|^conditioning$|^cond1|^cond_pos/u.test(input) && (/^positive/u.test(input) || /Guider|Guid/u.test(node.class_type))) return "prompt"; if (/^negative/u.test(input)) { found ??= "negative"; continue; } if (!/ZeroOut/u.test(node.class_type)) queue.push(next); } }
  return found;
}
const WORDS = /^(?:text|prompt|positive_prompt|text_g|t5xxl|clip_l|caption)$/u;
function textSettings(graph: Graph, table: NodeTable | null, ids: readonly string[]): Setting[] {
  const out: Setting[] = [];
  for (const id of ids) {
    const node = graph[id]!, side = sideOf(graph, id) ?? "prompt";
    for (const input of Object.keys(node.inputs)) if (/^negative_?prompt$/u.test(input)) out.push(...setting(graph, table, "negative", id, input)); else if (WORDS.test(input)) out.push(...setting(graph, table, side, id, input).filter((row) => typeof row.value === "string"));
  }
  return out.filter((row, index) => out.findIndex((other) => other.node === row.node && other.input === row.input) === index);
}
const RESIZE_KEYS: readonly [SettingKey, string][] = [["grow", "scale_by"], ["grow", "resize_type.multiplier"], ["width", "width"], ["height", "height"], ["amount", "megapixels"], ["method", "upscale_method"], ["method", "scale_method"]];
const FINISH_KEYS: readonly [SettingKey, string][] = [["strength", "alpha"], ["strength", "strength"], ["amount", "sharpen_radius"], ["amount", "blur_radius"], ["method", "method"]];

/** The stages of a workflow in the order they run. */
export function readStages(graph: Graph, table: NodeTable | null): Stage[] {
  const { sorted } = order(graph), size = sizer(graph), claimed = new Set<string>(), stages: Stage[] = [];
  const claim = (ids: string[]): string[] => { ids.forEach((id) => claimed.add(id)); return ids; };
  const add = (stage: Omit<Stage, "models"> & { models?: ModelUse[] }): void => { stages.push({ models: [], ...stage }); };
  const keyed = (id: string, keys: readonly [SettingKey, string][]): Setting[] => { const rows = keys.flatMap(([key, input]) => input in graph[id]!.inputs ? setting(graph, table, key, id, input) : []); return rows.filter((row, index) => rows.findIndex((other) => other.key === row.key) === index); };
  let pass = 0;
  /** Nodes that turn words into conditions, whatever an extension calls them. */
  const reads = (id: string): boolean => { const { class_type: name, inputs } = graph[id]!, spec = table?.get(name); return TEXT.test(name) || spec !== undefined && spec.outputs.some((out) => out.type === "CONDITIONING") && Object.keys(inputs).some((input) => WORDS.test(input) && spec.inputs.some((row) => row.name === input && row.type === "STRING")); };
  // Stages that only start something, in front of the one that needs it.
  const before = (ids: string[], kind: StageKind): string[] => {
    const type = (id: string): string => graph[id]!.class_type, take = (test: (id: string) => boolean): string[] => claim(ids.filter((id) => !claimed.has(id) && test(id)));
    for (const id of take((row) => SOURCE.test(type(row)) && !LOADER.test(type(row)))) { const input = Object.keys(graph[id]!.inputs).find((name) => ["image", "file", "video", "audio"].includes(name)); add({ id, kind: "source", nodes: [id], settings: input ? setting(graph, table, "file", id, input) : [], size: null }); }
    const loaders = take((row) => LOADER.test(type(row)) || modelsIn(graph, [row]).length > 0), models = modelsIn(graph, loaders);
    // What only the decoding or enlarging needs is loaded along with the rest.
    const last = kind === "sample" ? undefined : stages.findLast((stage) => stage.kind === "load");
    if (loaders.length && last) { last.nodes.push(...loaders); last.models.push(...models.filter((row) => row.folder !== "upscale_models")); } else if (loaders.length) add({ id: models[0]?.node ?? loaders[0]!, kind: "load", nodes: loaders, models, settings: loaders.flatMap((id) => /LoraLoader/u.test(type(id)) ? setting(graph, table, "strength", id, "strength_model") : []), size: null });
    const words = ids.filter((id) => !claimed.has(id) && reads(id)), helpers = words.length ? claim([...new Set([...words, ...ids.filter((id) => !claimed.has(id) && (/^Primitive(?!Int|Float|Boolean)/u.test(type(id)) || type(id) === "ConditioningZeroOut"))])]) : [];
    if (words.length) add({ id: words[0]!, kind: "text", nodes: helpers, settings: textSettings(graph, table, words), size: null });
    const control = take((row) => CONTROL.test(type(row)));
    if (control.length) add({ id: control.at(-1)!, kind: "control", nodes: control, settings: control.flatMap((id) => "strength" in graph[id]!.inputs ? setting(graph, table, "strength", id, "strength") : []), size: null });
    return ids.filter((id) => !claimed.has(id));
  };
  for (const id of sorted) {
    if (claimed.has(id)) continue;
    const node = graph[id]!, type = node.class_type, sampler = isSampler(graph, id, table), latent = isLink(node.inputs.latent_image) ? node.inputs.latent_image : undefined;
    const kind: StageKind | null = sampler ? "sample" : RESIZE.test(type) ? "resize" : DECODE.test(type) && (type === JOIN || !consumers(graph, [id, 0]).some((row) => graph[row.id]!.class_type === JOIN)) ? "decode" : FINISH.test(type) ? "finish" : SAVE.test(type) && (table?.get(type)?.output ?? true) ? /^Preview/u.test(type) ? "look" : "save" : null;
    if (!kind) continue;
    const own = [...upstream(graph, id, (row) => claimed.has(row))].sort((a, b) => sorted.indexOf(a) - sorted.indexOf(b)), rest = claim(before(own, kind));
    const out = size([id, 0]), into = linksOf(node).find(({ input }) => /^(?:samples|image|input|pixels)$/u.test(input))?.from;
    if (kind === "sample") {
      const settings = samplerSettings(graph, table, id), tiled = rest.some((row) => graph[row]!.class_type === TILED);
      pass += 1;
      add({ id, kind, pass, nodes: rest, models: drawnWith(graph, id), settings, size: out ?? size(latent), ...noiseOf(graph, id, settings), ...(tiled ? { tiles: 0 } : {}), ...(rest.some((row) => /TemporalChunk/u.test(graph[row]!.class_type)) ? { stretches: true } : {}) });
    } else if (kind === "resize") {
      const models = modelsIn(graph, type === "ImageUpscaleWithModel" && isLink(node.inputs.upscale_model) ? [node.inputs.upscale_model[0]] : []), last = stages.at(-1);
      // Enlarging with a model and then to the exact size is one thing to a person.
      if (last?.kind === "resize" && into?.[0] === last.id && (last.models.length > 0 || last.size === null)) { Object.assign(last, { id, nodes: [...last.nodes, ...rest], models: [...last.models, ...models], settings: keyed(id, RESIZE_KEYS), size: out }); continue; }
      add({ id, kind, nodes: rest, models, settings: keyed(id, RESIZE_KEYS), size: out, before: size(into) });
    }
    else add({ id, kind, nodes: rest, settings: kind === "finish" ? keyed(id, FINISH_KEYS) : [], size: size(kind === "save" || kind === "look" ? linksOf(node)[0]?.from : [id, 0]) });
  }
  // A picture that is cut up is put together again after decoding; that belongs to the sampling it was cut for.
  for (const stage of stages) if (stage.tiles !== undefined) { const cut = stage.nodes.find((id) => graph[id]!.class_type === TILED)!, whole = size(isLink(graph[cut]!.inputs.image) ? graph[cut]!.inputs.image as Link : undefined), side = number(graph[cut]!.inputs.tile_width) ?? 1024, down = number(graph[cut]!.inputs.tile_height) ?? 1024, over = number(graph[cut]!.inputs.overlap) ?? 0; stage.size = whole; stage.tiles = whole ? count(whole.width, side, over) * count(whole.height, down, over) : 0; }
  const loose = Object.keys(graph).filter((id) => !claimed.has(id));
  if (loose.length) add({ id: loose[0]!, kind: "other", nodes: loose, settings: [], size: null });
  return stages;
}
const count = (length: number, tile: number, overlap: number): number => length <= tile ? 1 : Math.ceil((length - overlap) / Math.max(1, tile - overlap));

/** Where the words and pictures of a form go. The words the first sampling reads are the main ones; all that say the same follow. */
export interface Places { prompt: { node: string; input: string }[]; negative: { node: string; input: string }[]; seed: { node: string; input: string }[]; pictures: { node: string; input: string; video: boolean }[]; width: { node: string; input: string }[]; height: { node: string; input: string }[] }
export function readPlaces(stages: readonly Stage[]): Places {
  const all = (key: SettingKey): Setting[] => stages.flatMap((stage) => stage.settings.filter((row) => row.key === key)), at = ({ node, input }: Setting): { node: string; input: string } => ({ node, input });
  const same = (rows: Setting[]): { node: string; input: string }[] => rows.filter((row) => row.value === rows[0]!.value).map(at), first = stages.find((stage) => stage.kind === "sample");
  return {
    prompt: same(all("prompt")), negative: same(all("negative")), seed: all("seed").map(at), pictures: stages.filter((stage) => stage.kind === "source").flatMap((stage) => stage.settings.filter((row) => row.key === "file").map((row) => ({ ...at(row), video: row.input !== "image" }))),
    width: (first?.settings ?? []).filter((row) => row.key === "width").map(at), height: (first?.settings ?? []).filter((row) => row.key === "height").map(at),
  };
}
export const isReading = (type: string): boolean => READ.test(type) || RESIZE.test(type) || type === TILED;
