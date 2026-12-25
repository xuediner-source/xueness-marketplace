/** Video recipes. Node wiring after the official templates (MIT), without their editor-only switches. */
import { GraphBuilder, type Graph, type Link } from "./graph.ts";
import { restore, withLora } from "./recipes-image.ts";
import { frameCount, range, SEED, type ParamSpec, type Recipe } from "./recipes.ts";
import { text, type ParamKey, type Params } from "./types.ts";

type File = (role: string) => string;

const save = (g: GraphBuilder, video: Link, task: string): Graph => { g.add("SaveVideo", { video, filename_prefix: `xueness/${task}`, format: "auto", "format.codec": "auto", codec: "auto" }, "Save"); return g.graph; };
const encoder = (params: Params): string => params.encoderOnCpu ? "cpu" : "default";
/** The first frame, cropped to the clip's shape rather than squeezed. */
const firstFrame = (g: GraphBuilder, name: string, params: Params, title: string): Link =>
  g.add("ImageScale", { image: g.add("LoadImage", { image: name }, title)(), upscale_method: "lanczos", width: params.width, height: params.height, crop: "center" }, "Fit the frame")();

/** The negative prompt Wan's own templates ship with. */
const WAN_NEGATIVE = "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走";
const size = (width: number, height: number, max: number, step: number): Partial<Record<ParamKey, ParamSpec>> => ({ width: range(width, 256, max, step), height: range(height, 256, max, step) });

// -- Wan 2.2 5B --------------------------------------------------------------------------------------------
const WAN5_PARTS = { model: ["wan22_5b"], text: ["umt5_fp8"], vae: ["wan22_vae"] } as const;
const WAN5_PARAMS: Partial<Record<ParamKey, ParamSpec>> = { ...size(1280, 704, 1280, 32), seconds: range(5, 1, 5, 0.5), fps: range(24, 12, 30, 1), steps: range(20, 8, 40, 1), cfg: range(5, 1, 10, 0.5), shift: range(8, 1, 12, 0.5), seed: SEED, negative: { default: WAN_NEGATIVE } };

function wan5(params: Params, file: File, recipe: Recipe): Graph {
  const g = new GraphBuilder();
  const model = g.add("ModelSamplingSD3", { model: withLora(g, g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Video model")(), params), shift: params.shift }, "Noise shift")();
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "wan", device: encoder(params) }, "Text encoder")(), vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  const encode = (value: string, title: string): Link => g.add("CLIPTextEncode", { text: value, clip }, title)();
  const latent = g.add("Wan22ImageToVideoLatent", {
    vae, width: params.width, height: params.height, length: frameCount(recipe, params.seconds, params.fps), batch_size: 1,
    ...(params.images[0] ? { start_image: firstFrame(g, params.images[0], params, "First frame") } : {}),
  }, "Canvas")();
  const samples = g.add("KSampler", { model, seed: params.seed, steps: params.steps, cfg: params.cfg, sampler_name: "uni_pc", scheduler: "simple", positive: encode(params.prompt, "Prompt"), negative: encode(params.negative, "Negative prompt"), latent_image: latent, denoise: 1 }, "Sampler")();
  return save(g, g.add("CreateVideo", { images: g.add("VAEDecode", { samples, vae }, "Decode")(), fps: params.fps }, "Join frames")(), recipe.task);
}

// -- Wan 2.2 14B: one model for the noisy half, one for the clean half --------------------------------------
const WAN14_PARAMS: Partial<Record<ParamKey, ParamSpec>> = { ...size(832, 480, 1280, 16), seconds: range(5, 1, 5, 0.5), fps: range(16, 8, 24, 1), steps: range(20, 4, 40, 2), cfg: range(3.5, 1, 8, 0.5), shift: range(5, 1, 12, 0.5), turbo: { default: true }, seed: SEED, negative: { default: WAN_NEGATIVE } };
/** LoRAs for Wan 2.2 14B often come as a pair, one file for each half; a file that names no half goes on both. */
const HALVES = { high: /high[\s_.-]?noise/iu, low: /low[\s_.-]?noise/iu }, SHORT = { high: ["high", "hn"], low: ["low", "ln"] }, FILLER = new Set(["", "lora", "model", "rank", "v"]);
export function forHalf(name: string, half: "high" | "low"): boolean {
  // Without the word "noise" only the end of the name counts: "high_quality" says nothing about noise.
  const end = name.replace(/\.[a-z]+$/iu, "").toLowerCase().split(/[^a-z]+/u).filter((word) => !FILLER.has(word)).at(-1) ?? "", is = (which: "high" | "low"): boolean => HALVES[which].test(name) || SHORT[which].includes(end);
  return is("high") === is("low") || is(half);
}
const fast = (params: Params): boolean => params.turbo;
const WAN14_OPTIONAL = { fastHigh: fast, fastLow: fast };
const wan14Passes = (params: Params): number => params.turbo ? 4 : params.steps * (params.cfg > 1 ? 2 : 1), h3Passes = (params: Params): number => params.turbo ? 8 : params.steps;

function wan14(params: Params, file: File, recipe: Recipe): Graph {
  const g = new GraphBuilder(), steps = params.turbo ? 4 : params.steps, cfg = params.turbo ? 1 : params.cfg, half = Math.floor(steps / 2);
  const stage = (model: string, lora: string, title: string, half: "high" | "low"): Link => {
    const loaded = g.add("UNETLoader", { unet_name: file(model), weight_dtype: "default" }, title)();
    const quick = params.turbo ? g.add("LoraLoaderModelOnly", { model: loaded, lora_name: file(lora), strength_model: 1 }, "4-step LoRA")() : loaded;
    return g.add("ModelSamplingSD3", { model: withLora(g, quick, { loras: params.loras.filter(({ name }) => forHalf(name, half)) }), shift: params.shift }, "Noise shift")();
  };
  const high = stage("modelHigh", "fastHigh", "Video model, noisy half", "high"), low = stage("modelLow", "fastLow", "Video model, clean half", "low");
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "wan", device: encoder(params) }, "Text encoder")(), vae = g.add("VAELoader", { vae_name: file("vae") }, "VAE")();
  let positive = g.add("CLIPTextEncode", { text: params.prompt, clip }, "Prompt")(), negative = g.add("CLIPTextEncode", { text: params.negative, clip }, "Negative prompt")();
  const length = frameCount(recipe, params.seconds, params.fps), canvas = { width: params.width, height: params.height, length, batch_size: 1 };
  let latent: Link;
  if (params.images[0]) {
    const start = g.add("WanImageToVideo", { positive, negative, vae, ...canvas, start_image: firstFrame(g, params.images[0], params, "First frame") }, "Start from the picture");
    [positive, negative, latent] = [start(0), start(1), start(2)];
  } else latent = g.add("EmptyHunyuanLatentVideo", canvas, "Canvas")();
  const pass = (model: Link, input: Link, first: boolean): Link => g.add("KSamplerAdvanced", {
    model, add_noise: first ? "enable" : "disable", noise_seed: first ? params.seed : 0, steps, cfg, sampler_name: "euler", scheduler: "simple", positive, negative, latent_image: input,
    start_at_step: first ? 0 : half, end_at_step: first ? half : steps, return_with_leftover_noise: first ? "enable" : "disable",
  }, first ? "Sampler, noisy half" : "Sampler, clean half")();
  const samples = pass(low, pass(high, latent, true), false);
  return save(g, g.add("CreateVideo", { images: g.add("VAEDecode", { samples, vae }, "Decode")(), fps: params.fps }, "Join frames")(), recipe.task);
}

// -- MiniMax H3: picture and sound in one pass --------------------------------------------------------------
const H3_PARTS = { model: ["h3_w6a8", "h3_int8"], text: ["h3_text"], videoVae: ["h3_video_vae"], audioVae: ["h3_audio_vae"], fast: ["h3_fast"] } as const;
const H3_PARAMS: Partial<Record<ParamKey, ParamSpec>> = { ...size(864, 480, 1344, 32), seconds: range(5, 1, 15, 1), steps: range(20, 8, 50, 1), turbo: { default: true }, seed: SEED };

function h3(params: Params, file: File, recipe: Recipe): Graph {
  const g = new GraphBuilder(), loaded = g.add("UNETLoader", { unet_name: file("model"), weight_dtype: "default" }, "Video model")();
  const model = withLora(g, params.turbo ? g.add("LoraLoaderModelOnly", { model: loaded, lora_name: file("fast"), strength_model: 1 }, "8-step LoRA")() : loaded, params);
  const clip = g.add("CLIPLoader", { clip_name: file("text"), type: "minimax", device: encoder(params) }, "Text encoder")();
  const vae = g.add("VAELoader", { vae_name: file("videoVae") }, "Video VAE")(), audioVae = g.add("VAELoader", { vae_name: file("audioVae") }, "Audio VAE")();
  const start = g.add("MiniMaxH3ImageToVideo", {
    clip, vae, prompt: params.prompt, width: params.width, height: params.height, length: frameCount(recipe, params.seconds, 24),
    ...(params.images[0] ? { first_frame: firstFrame(g, params.images[0], params, "First frame") } : {}), ...(params.lastImage ? { last_frame: firstFrame(g, params.lastImage, params, "Last frame") } : {}),
  }, "Prompt and canvas");
  const samples = g.add("SamplerCustomAdvanced", {
    noise: g.add("RandomNoise", { noise_seed: params.seed }, "Noise")(), guider: g.add("BasicGuider", { model, conditioning: start(0) }, "Guidance")(), sampler: g.add("KSamplerSelect", { sampler_name: "res_multistep" }, "Sampler")(),
    sigmas: g.add("BasicScheduler", { model, scheduler: "simple", steps: params.turbo ? 8 : params.steps, denoise: 1 }, "Noise schedule")(), latent_image: start(1),
  }, "Denoise")();
  const images = g.add("VAEDecode", { samples, vae }, "Decode picture")(), audio = g.add("VAEDecodeAudio", { samples, vae: audioVae }, "Decode sound")();
  return save(g, g.add("CreateVideo", { images, audio, fps: 24 }, "Join picture and sound")(), recipe.task);
}

const WAN_FRAMES = { base: 1, every: 4 }, H3_FRAMES = { base: 5, every: 17 };

export const VIDEO_RECIPES: readonly Recipe[] = [
  { id: "wan5b-t2v", task: "t2v", family: "wan5b", title: text("文生视频 · Wan 2.2 5B", "Text to video · Wan 2.2 5B"), parts: WAN5_PARTS, takesLora: true, params: WAN5_PARAMS, multiple: 32, frames: WAN_FRAMES, build(params, file) { return wan5({ ...params, images: [] }, file, this); } },
  { id: "wan5b-i2v", task: "i2v", family: "wan5b", title: text("图生视频 · Wan 2.2 5B", "Picture to video · Wan 2.2 5B"), parts: WAN5_PARTS, takesLora: true, params: WAN5_PARAMS, pictures: { min: 1, max: 1 }, multiple: 32, frames: WAN_FRAMES, build(params, file) { return wan5(params, file, this); } },
  {
    id: "wan14b-t2v", task: "t2v", family: "wan14b", title: text("文生视频 · Wan 2.2 14B", "Text to video · Wan 2.2 14B"), params: WAN14_PARAMS, passes: wan14Passes, optional: WAN14_OPTIONAL, takesLora: true, multiple: 16, frames: WAN_FRAMES,
    parts: { modelHigh: ["wan22_t2v_high"], modelLow: ["wan22_t2v_low"], fastHigh: ["wan22_t2v_fast_high"], fastLow: ["wan22_t2v_fast_low"], text: ["umt5_fp8"], vae: ["wan21_vae"] },
    build(params, file) { return wan14({ ...params, images: [] }, file, this); },
  },
  {
    id: "wan14b-i2v", task: "i2v", family: "wan14b", title: text("图生视频 · Wan 2.2 14B", "Picture to video · Wan 2.2 14B"), params: WAN14_PARAMS, passes: wan14Passes, optional: WAN14_OPTIONAL, takesLora: true, pictures: { min: 1, max: 1 }, multiple: 16, frames: WAN_FRAMES,
    parts: { modelHigh: ["wan22_i2v_high"], modelLow: ["wan22_i2v_low"], fastHigh: ["wan22_i2v_fast_high"], fastLow: ["wan22_i2v_fast_low"], text: ["umt5_fp8"], vae: ["wan21_vae"] },
    build(params, file) { return wan14(params, file, this); },
  },
  { id: "h3-t2v", task: "t2v", family: "h3", title: text("文生视频（带声音）· MiniMax H3", "Text to video with sound · MiniMax H3"), passes: h3Passes, parts: H3_PARTS, takesLora: true, optional: { fast }, params: H3_PARAMS, multiple: 32, frames: H3_FRAMES, build(params, file) { return h3({ ...params, images: [], lastImage: "" }, file, this); } },
  { id: "h3-i2v", task: "i2v", family: "h3", title: text("图生视频（带声音）· MiniMax H3", "Picture to video with sound · MiniMax H3"), passes: h3Passes, parts: H3_PARTS, takesLora: true, optional: { fast }, params: H3_PARAMS, pictures: { min: 1, max: 1 }, takesLastImage: true, multiple: 32, frames: H3_FRAMES, build(params, file) { return h3(params, file, this); } },
  {
    id: "seedvr2-video", task: "vupscale", family: "seedvr2", title: text("视频放大 · SeedVR2", "Upscale a video · SeedVR2"), parts: { model: ["seedvr2_3b", "seedvr2_7b"], vae: ["seedvr2_vae"] }, takesVideo: true, multiple: 8,
    params: { scale: range(2, 1, 4, 0.5), denoise: range(1, 0.1, 1, 0.05), seed: SEED },
    build(params, file) {
      const g = new GraphBuilder(), clip = g.add("GetVideoComponents", { video: g.add("LoadVideo", { file: params.video }, "Source video")() }, "Frames and sound");
      return save(g, g.add("CreateVideo", { images: restore(g, params, file, clip(0), true).images, audio: clip(1), fps: clip(2) }, "Join frames")(), "vupscale");
    },
  },
];
