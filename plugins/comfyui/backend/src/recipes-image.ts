/** Picture recipes. Node wiring after the official templates (MIT), without their editor-only switches. */
import { GraphBuilder, type Graph, type Link } from "./graph.ts";
import { picture, range, SAMPLERS, SCHEDULERS, SEED, type Recipe } from "./recipes.ts";
import { text, type ParamKey, type Params } from "./types.ts";
import type { ParamSpec } from "./recipes.ts";

type File = (role: string) => string;
export const loraTitle = (index: number): string => index ? `LoRA ${index + 1}` : "LoRA";
type Out = (slot?: number) => Link;

const save = (g: GraphBuilder, images: Link, task: string): Graph => { g.add("SaveImage", { images, filename_prefix: `xueness/${task}` }, "Save"); return g.graph; };
const encoder = (params: Params): string => params.encoderOnCpu ? "cpu" : "default";
/** One loader per LoRA, each behind the one before. */
export const withLora = (g: GraphBuilder, model: Link, params: Pick<Params, "loras">): Link =>
  params.loras.reduce((from, { name, strength }, index) => g.add("LoraLoaderModelOnly", { model: from, lora_name: name, strength_model: strength }, loraTitle(index))(), model);

/** The source picture, kept near one megapixel: larger ones only slow these models down. */
const source = (g: GraphBuilder, name: string, steps: number): { image: Link; loaded: Out } => {
  const loaded = g.add("LoadImage", { image: name }, "Source picture");
  return { loaded, image: g.add("ImageScaleToTotalPixels", { image: loaded(), upscale_method: "lanczos", megapixels: 1, resolution_steps: steps }, "Working size")() };
};

/**
 * The painted area as a mask of the working size, grown a little so the seam lies outside the painting. Its rim fades out
 * over the same distance: with a hard rim the new part ends in a line, whatever "Soft edge" does while drawing.
 */
const paintedArea = (g: GraphBuilder, params: Params, steps: number): Link => {
  const loaded = g.add("LoadImage", { image: params.mask }, "Painted area");
  const scaled = g.add("ImageScaleToTotalPixels", { image: loaded(), upscale_method: "bilinear", megapixels: 1, resolution_steps: steps }, "Working size")();
  const mask = g.add("ImageToMask", { image: scaled, channel: "red" }, "Mask")();
  const grown = g.add("GrowMask", { mask, expand: params.grow, tapered_corners: true }, "Grow mask")(), rim = Math.min(31, Math.round(params.grow));
  if (rim < 1) return grown;
  const soft = g.add("ImageBlur", { image: g.add("MaskToImage", { mask: grown }, "Mask as picture")(), blur_radius: rim, sigma: Math.min(10, Math.max(0.5, rim / 2)) }, "Fade the rim")();
  return g.add("ImageToMask", { image: soft, channel: "red" }, "Soft mask")();
};
/** Put the untouched pixels back, so only the painted part changes. */
const compose = (g: GraphBuilder, original: Link, drawn: Link, mask: Link): Link =>
  g.add("ImageCompositeMasked", { destination: original, source: drawn, x: 0, y: 0, resize_source: false, mask }, "Keep the rest")();

// -- Z-Image Turbo -----------------------------------------------------------------------------------------
const Z_PARTS = { model: ["zimage_int8", "zimage_bf16"], text: ["qwen3_4b_fp8", "qwen3_4b"], vae: ["flux_vae"] } as const;
const Z_STEPS = range(8, 4, 20, 1), Z_CFG = range(1, 1, 4, 0.1), Z_SHIFT = range(3, 1, 7, 0.1);

function zimage(g: GraphBuilder, params: Params, file: File): { model: Link; positive: Link; negative: Link; vae: Link } {
  const unet = withLora(g, g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Picture model")(), params);
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "lumina2", device: encoder(params) }, "Text encoder")();
  const vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  const positive = g.add("CLIPTextEncode", { text: params.prompt, clip }, "Prompt")();
  const negative = params.cfg > 1 && params.negative ? g.add("CLIPTextEncode", { text: params.negative, clip }, "Negative prompt")() : g.add("ConditioningZeroOut", { conditioning: positive }, "No negative")();
  return { model: g.add("ModelSamplingAuraFlow", { model: unet, shift: params.shift }, "Noise shift")(), positive, negative, vae };
}
const zSample = (g: GraphBuilder, params: Params, parts: ReturnType<typeof zimage>, latent: Link, model = parts.model): Link =>
  g.add("VAEDecode", { samples: g.add("KSampler", { model, seed: params.seed, steps: params.steps, cfg: params.cfg, sampler_name: params.sampler, scheduler: params.scheduler, positive: parts.positive, negative: parts.negative, latent_image: latent, denoise: params.denoise }, "Sampler")(), vae: parts.vae }, "Decode")();
const Z_SAMPLING: Partial<Record<ParamKey, ParamSpec>> = { sampler: { default: "res_multistep", options: SAMPLERS }, scheduler: { default: "simple", options: SCHEDULERS }, shift: Z_SHIFT };

// -- SDXL and the user's own checkpoints -------------------------------------------------------------------
function sdxl(g: GraphBuilder, params: Params, file: File): { model: Link; positive: Link; negative: Link; vae: Link } {
  const loaded = g.add("CheckpointLoaderSimple", { ckpt_name: file("checkpoint") }, "Checkpoint");
  const lora = params.loras.reduce<Out>((from, { name, strength }, index) => g.add("LoraLoader", { model: from(0), clip: from(1), lora_name: name, strength_model: strength, strength_clip: strength }, loraTitle(index)), loaded);
  const encode = (value: string, title: string): Link => g.add("CLIPTextEncode", { text: value, clip: lora(1) }, title)();
  return { model: lora(0), positive: encode(params.prompt, "Prompt"), negative: encode(params.negative, "Negative prompt"), vae: loaded(2) };
}
const SDXL_SAMPLING: Partial<Record<ParamKey, ParamSpec>> = { sampler: { default: "dpmpp_2m", options: SAMPLERS }, scheduler: { default: "karras", options: SCHEDULERS } };
const SDXL_NEGATIVE = { negative: { default: "blurry, low quality, deformed, extra fingers, watermark, signature, text" } };

// -- FLUX.2 Klein ------------------------------------------------------------------------------------------
function klein(g: GraphBuilder, params: Params, file: File, size: { width: number | Link; height: number | Link }, pictures: Link[]): Link {
  const model = withLora(g, g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Picture model")(), params);
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "flux2", device: encoder(params) }, "Text encoder")();
  const vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  let positive = g.add("CLIPTextEncode", { text: params.prompt, clip }, "Prompt")(), negative = g.add("ConditioningZeroOut", { conditioning: positive }, "No negative")();
  for (const [index, pixels] of pictures.entries()) {
    const latent = g.add("VAEEncode", { pixels, vae }, `Read picture ${index + 1}`)();
    positive = g.add("ReferenceLatent", { conditioning: positive, latent }, `Reference ${index + 1}`)();
    negative = g.add("ReferenceLatent", { conditioning: negative, latent }, `Reference ${index + 1}`)();
  }
  const sampled = g.add("SamplerCustomAdvanced", {
    noise: g.add("RandomNoise", { noise_seed: params.seed }, "Noise")(), guider: g.add("CFGGuider", { model, positive, negative, cfg: params.cfg }, "Guidance")(),
    sampler: g.add("KSamplerSelect", { sampler_name: params.sampler }, "Sampler")(), sigmas: g.add("Flux2Scheduler", { steps: params.steps, width: size.width, height: size.height }, "Noise schedule")(),
    latent_image: g.add("EmptyFlux2LatentImage", { width: size.width, height: size.height, batch_size: params.batch }, "Canvas")(),
  }, "Denoise")();
  return g.add("VAEDecode", { samples: sampled, vae }, "Decode")();
}
const KLEIN_PARTS = { model: ["klein_4b"], text: ["qwen3_4b"], vae: ["flux2_vae"] } as const;
const KLEIN_SAMPLING: Partial<Record<ParamKey, ParamSpec>> = { sampler: { default: "euler", options: SAMPLERS } };

// -- Qwen Image 2.1 ----------------------------------------------------------------------------------------
function qwen(g: GraphBuilder, params: Params, file: File, pictures: Link[]): Link {
  const model = withLora(g, g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Picture model")(), params);
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "qwen_image", device: encoder(params) }, "Text encoder")();
  const vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  const encoded = g.add("TextEncodeQwenImage21", { clip, vae, prompt: params.prompt, negative_prompt: params.negative, resolution: 1024, ...Object.fromEntries(pictures.map((image, index) => [`images.image_${index + 1}`, image])) }, "Prompt");
  const latent = pictures.length ? encoded(2) : g.add("EmptyLatentImage", { width: params.width, height: params.height, batch_size: params.batch }, "Canvas")();
  const samples = g.add("KSampler", { model, seed: params.seed, steps: params.steps, cfg: params.cfg, sampler_name: params.sampler, scheduler: params.scheduler, positive: encoded(0), negative: encoded(1), latent_image: latent, denoise: 1 }, "Sampler")();
  return g.add("VAEDecode", { samples, vae }, "Decode")();
}
const QWEN_PARTS = { model: ["qwen21_int8"], text: ["qwen3vl_8b"], vae: ["qwen21_vae"] } as const;
const QWEN_SAMPLING: Partial<Record<ParamKey, ParamSpec>> = { sampler: { default: "euler", options: SAMPLERS }, scheduler: { default: "simple", options: SCHEDULERS } };

const noSize = (params: Partial<Record<ParamKey, ParamSpec>>): Partial<Record<ParamKey, ParamSpec>> => { const { width: _w, height: _h, batch: _b, ...rest } = params; return rest; };

export const IMAGE_RECIPES: readonly Recipe[] = [
  {
    id: "zimage-t2i", task: "t2i", family: "zimage", title: text("文生图 · Z-Image Turbo", "Text to picture · Z-Image Turbo"), parts: Z_PARTS, takesLora: true, multiple: 16,
    params: { ...picture(Z_STEPS, Z_CFG), ...Z_SAMPLING },
    build(params, file) {
      const g = new GraphBuilder(), parts = zimage(g, params, file);
      return save(g, zSample(g, params, parts, g.add("EmptySD3LatentImage", { width: params.width, height: params.height, batch_size: params.batch }, "Canvas")()), "t2i");
    },
  },
  {
    id: "zimage-i2i", task: "i2i", family: "zimage", title: text("照着图重画 · Z-Image Turbo", "Redraw a picture · Z-Image Turbo"), parts: Z_PARTS, pictures: { min: 1, max: 1 }, takesLora: true, multiple: 16,
    params: { ...noSize(picture(Z_STEPS, Z_CFG)), ...Z_SAMPLING, denoise: range(0.6, 0.05, 1, 0.05) },
    build(params, file) {
      const g = new GraphBuilder(), parts = zimage(g, params, file), { image } = source(g, params.images[0] ?? "", 16);
      return save(g, zSample(g, params, parts, g.add("VAEEncode", { pixels: image, vae: parts.vae }, "Read picture")()), "i2i");
    },
  },
  {
    id: "zimage-inpaint", task: "inpaint", family: "zimage", title: text("局部重画 · Z-Image Turbo", "Repaint a part · Z-Image Turbo"), parts: Z_PARTS, pictures: { min: 1, max: 1 }, takesMask: true, takesLora: true, multiple: 16,
    params: { ...noSize(picture(Z_STEPS, Z_CFG)), ...Z_SAMPLING, denoise: range(0.9, 0.05, 1, 0.05), grow: range(8, 0, 64, 1) },
    build(params, file) {
      const g = new GraphBuilder(), parts = zimage(g, params, file), { image } = source(g, params.images[0] ?? "", 16), mask = paintedArea(g, params, 16);
      const latent = g.add("SetLatentNoiseMask", { samples: g.add("VAEEncode", { pixels: image, vae: parts.vae }, "Read picture")(), mask }, "Only the painted part")();
      return save(g, compose(g, image, zSample(g, params, parts, latent, g.add("DifferentialDiffusion", { model: parts.model }, "Soft edge")()), mask), "inpaint");
    },
  },
  {
    id: "klein-edit", task: "edit", family: "klein", title: text("一句话改图 · FLUX.2 Klein", "Edit with a sentence · FLUX.2 Klein"), parts: KLEIN_PARTS, pictures: { min: 1, max: 2 }, takesLora: true, multiple: 16,
    params: { steps: range(4, 2, 12, 1), cfg: range(1, 1, 5, 0.1), seed: SEED, batch: range(1, 1, 4, 1), ...KLEIN_SAMPLING },
    build(params, file) {
      const g = new GraphBuilder(), pictures = params.images.map((name) => source(g, name, 16).image), size = g.add("GetImageSize", { image: pictures[0]! }, "Same size as the picture");
      return save(g, klein(g, params, file, { width: size(0), height: size(1) }, pictures), "edit");
    },
  },
  {
    id: "klein-t2i", task: "t2i", family: "klein", title: text("文生图 · FLUX.2 Klein", "Text to picture · FLUX.2 Klein"), parts: KLEIN_PARTS, takesLora: true, multiple: 16,
    params: { ...picture(range(4, 2, 12, 1), range(1, 1, 5, 0.1)), ...KLEIN_SAMPLING },
    build(params, file) { const g = new GraphBuilder(); return save(g, klein(g, params, file, params, []), "t2i"); },
  },
  {
    id: "qwen-t2i", task: "t2i", family: "qwen", title: text("文生图 · Qwen Image 2.1", "Text to picture · Qwen Image 2.1"), parts: QWEN_PARTS, takesLora: true, multiple: 32,
    params: { ...picture(range(25, 8, 50, 1), range(1, 1, 6, 0.1)), ...QWEN_SAMPLING },
    build(params, file) { const g = new GraphBuilder(); return save(g, qwen(g, params, file, []), "t2i"); },
  },
  {
    id: "qwen-edit", task: "edit", family: "qwen", title: text("多图编辑 · Qwen Image 2.1", "Edit several pictures · Qwen Image 2.1"), parts: QWEN_PARTS, pictures: { min: 1, max: 4 }, takesLora: true, multiple: 32,
    params: { steps: range(25, 8, 50, 1), cfg: range(1, 1, 6, 0.1), seed: SEED, ...QWEN_SAMPLING },
    build(params, file) { const g = new GraphBuilder(); return save(g, qwen(g, params, file, params.images.map((name, index) => g.add("LoadImage", { image: name }, `Picture ${index + 1}`)())), "edit"); },
  },
  {
    id: "sdxl-t2i", task: "t2i", family: "sdxl", title: text("文生图 · SDXL 或你自己的模型", "Text to picture · SDXL or your own model"), parts: { checkpoint: ["sdxl_base"] }, takesCheckpoint: true, takesLora: true, multiple: 8,
    params: { ...picture(range(25, 10, 60, 1), range(7, 1, 15, 0.5)), ...SDXL_SAMPLING, ...SDXL_NEGATIVE },
    build(params, file) {
      const g = new GraphBuilder(), parts = sdxl(g, params, file);
      return save(g, zSample(g, params, parts, g.add("EmptyLatentImage", { width: params.width, height: params.height, batch_size: params.batch }, "Canvas")()), "t2i");
    },
  },
  {
    id: "sdxl-i2i", task: "i2i", family: "sdxl", title: text("照着图重画 · SDXL 或你自己的模型", "Redraw a picture · SDXL or your own model"), parts: { checkpoint: ["sdxl_base"] }, pictures: { min: 1, max: 1 }, takesCheckpoint: true, takesLora: true, multiple: 8,
    params: { ...noSize(picture(range(30, 10, 60, 1), range(7, 1, 15, 0.5))), ...SDXL_SAMPLING, ...SDXL_NEGATIVE, denoise: range(0.55, 0.05, 1, 0.05) },
    build(params, file) {
      const g = new GraphBuilder(), parts = sdxl(g, params, file), { image } = source(g, params.images[0] ?? "", 8);
      return save(g, zSample(g, params, parts, g.add("VAEEncode", { pixels: image, vae: parts.vae }, "Read picture")()), "i2i");
    },
  },
  {
    id: "sdxl-inpaint", task: "inpaint", family: "sdxl", title: text("局部重画 · SDXL 或你自己的模型", "Repaint a part · SDXL or your own model"), parts: { checkpoint: ["sdxl_base"] }, pictures: { min: 1, max: 1 }, takesMask: true, takesCheckpoint: true, takesLora: true, multiple: 8,
    params: { ...noSize(picture(range(30, 10, 60, 1), range(7, 1, 15, 0.5))), ...SDXL_SAMPLING, ...SDXL_NEGATIVE, denoise: range(0.85, 0.05, 1, 0.05), grow: range(8, 0, 64, 1) },
    build(params, file) {
      const g = new GraphBuilder(), parts = sdxl(g, params, file), { image } = source(g, params.images[0] ?? "", 8), mask = paintedArea(g, params, 8);
      const latent = g.add("SetLatentNoiseMask", { samples: g.add("VAEEncode", { pixels: image, vae: parts.vae }, "Read picture")(), mask }, "Only the painted part")();
      return save(g, compose(g, image, zSample(g, params, parts, latent, g.add("DifferentialDiffusion", { model: parts.model }, "Soft edge")()), mask), "inpaint");
    },
  },
  {
    id: "seedvr2-upscale", task: "upscale", family: "seedvr2", title: text("放大并修复 · SeedVR2", "Upscale and restore · SeedVR2"), parts: { model: ["seedvr2_3b", "seedvr2_7b"], vae: ["seedvr2_vae"] }, pictures: { min: 1, max: 1 }, multiple: 8,
    params: { scale: range(2, 1, 4, 0.5), denoise: range(1, 0.1, 1, 0.05), seed: SEED },
    build(params, file) {
      const g = new GraphBuilder(), image = g.add("LoadImage", { image: params.images[0] ?? "" }, "Source picture")();
      return save(g, restore(g, params, file, image).images, "upscale");
    },
  },
];

/** SeedVR2's one-step restoration, shared by pictures and video frames. */
export function restore(g: GraphBuilder, params: Params, file: File, input: Link, chunked = false): { images: Link } {
  const model = g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Restoration model")(), vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  const resized = g.add("ResizeImageMaskNode", { input, resize_type: "scale by multiplier", "resize_type.multiplier": params.scale, scale_method: "lanczos" }, "Enlarge")();
  const whole = g.add("VAEEncode", { pixels: g.add("SeedVR2Preprocess", { resized_images: resized }, "Prepare")(), vae }, "Read picture")();
  // Long clips are restored a stretch at a time, so memory use stays level.
  const chunk = chunked ? g.add("SeedVR2TemporalChunk", { latent: whole, temporal_overlap: 0, chunking_mode: "auto" }, "Split into stretches") : null;
  const latent = chunk ? chunk(0) : whole, conditioned = g.add("SeedVR2Conditioning", { model, vae_conditioning: latent }, "Condition");
  const sampled = g.add("KSampler", { model, seed: params.seed, steps: 1, cfg: 1, sampler_name: "euler", scheduler: "simple", positive: conditioned(0), negative: conditioned(1), latent_image: latent, denoise: params.denoise }, "Restore")();
  const samples = chunk ? g.add("SeedVR2TemporalMerge", { latents: sampled, temporal_overlap: chunk(1) }, "Join stretches")() : sampled;
  const drawn = g.add("VAEDecode", { samples, vae }, "Decode")();
  return { images: g.add("SeedVR2PostProcessing", { images: drawn, original_resized_images: resized, color_correction_method: "lab" }, "Keep the colours")() };
}
