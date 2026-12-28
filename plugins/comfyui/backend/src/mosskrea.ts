/**
 * The ready pair the chat tool can name: MOSS-Image draws, the memory is cleared, Krea 2 goes over the picture. The page
 * leaves the models to the user; clearing in between is the same for every workflow (relay.ts).
 */
import { needRecipe } from "./catalog.ts";
import { HANDED } from "./compose.ts";
import type { Graph } from "./graph.ts";
import { FROM, join, SAVED } from "./parts.ts";
import { complete, defaults, resolveParts } from "./recipes.ts";
import type { Job } from "./store.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

const CLEAN_MOSS_NEGATIVE = "worst quality, bad anatomy, watermark, jpeg artifact";

export interface MossKreaParams {
  prompt: string;
  negative: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  seed: number;
  denoise: number;
  kreaSteps: number;
  kreaPrompt: string;
  kreaSeed: number;
  scale: number;
  loras: { name: string; strength: number }[];
}

export function readMossKreaParams(input: Dict): MossKreaParams {
  const mossDefaults = defaults(needRecipe("moss-t2i")), kreaDefaults = defaults(needRecipe("krea2-t2i"));
  const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
  const num = (v: unknown, dflt: number): number => { const n = Number(v); return Number.isFinite(n) ? n : dflt; };
  const prompt = typeof input.prompt === "string" ? input.prompt.trim().slice(0, 12000) : "";
  const rawNeg = typeof input.negative === "string" ? input.negative : CLEAN_MOSS_NEGATIVE;
  const neg = String(rawNeg).split(",").map((s) => s.trim()).filter(Boolean).join(", ");
  const loras = Array.isArray(input.loras) ? input.loras.filter(isDict).map((row) => ({ name: typeof row.name === "string" ? row.name.slice(0, 200) : "", strength: clamp(row.strength, -2, 2, 0.8) })).filter((row) => row.name).slice(0, 5) : [];
  return {
    prompt,
    negative: neg || CLEAN_MOSS_NEGATIVE,
    width: Math.round(clamp(input.width, 256, 2048, 1024) / 16) * 16,
    height: Math.round(clamp(input.height, 256, 2048, 1024) / 16) * 16,
    steps: Math.round(clamp(input.steps ?? input.mossSteps, 4, 50, Number(mossDefaults.steps ?? 25))),
    cfg: clamp(input.cfg ?? input.mossCfg, 1, 12, Number(mossDefaults.cfg ?? 2.5)),
    seed: Math.round(num(input.seed, -1)),
    denoise: clamp(input.denoise, 0.05, 0.95, 0.3),
    kreaSteps: Math.round(clamp(input.kreaSteps, 4, 16, 10)),
    kreaPrompt: typeof input.kreaPrompt === "string" ? input.kreaPrompt.slice(0, 8000) : prompt,
    kreaSeed: Math.round(num(input.kreaSeed, -1)),
    scale: clamp(input.scale, 0.5, 1.5, 1),
    loras,
  };
}

/** Stage 2: pure built-in nodes redraw of a picture in ComfyUI's input folder with the installed Krea 2 files. */
export function buildKreaRefineGraph(p: MossKreaParams, file: (role: string) => string, width: number, height: number): Graph {
  const w2 = Math.max(256, Math.round(width * p.scale / 16) * 16), h2 = Math.max(256, Math.round(height * p.scale / 16) * 16);
  const picture: [string, number] = p.scale === 1 ? ["1", 0] : ["2", 0];
  const graph: Graph = {
    "1": { class_type: "LoadImage", inputs: { image: HANDED }, _meta: { title: FROM } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: p.kreaPrompt, clip: ["8", 0] }, _meta: { title: "二采提示词" } },
    "10": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["3", 0] } },
    "7": { class_type: "UNETLoader", inputs: { unet_name: file("model"), weight_dtype: "default" }, _meta: { title: "Krea 2 二采模型" } },
    "8": { class_type: "CLIPLoader", inputs: { clip_name: file("clip"), type: "krea2", device: "default" } },
    "9": { class_type: "VAELoader", inputs: { vae_name: file("vae") } },
    "12": { class_type: "VAEEncode", inputs: { pixels: picture, vae: ["9", 0] } },
    "5": { class_type: "KSampler", inputs: { seed: p.kreaSeed >= 0 ? p.kreaSeed : Math.floor(Math.random() * 1_000_000_000), steps: p.kreaSteps, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: p.denoise, model: ["7", 0], positive: ["3", 0], negative: ["10", 0], latent_image: ["12", 0] }, _meta: { title: "Krea 2 二采采样" } },
    "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["9", 0] } },
    "4": { class_type: "SaveImage", inputs: { images: ["6", 0], filename_prefix: "xueness/moss-krea-2nd" }, _meta: { title: "保存二采成品" } },
  };
  if (p.scale !== 1) graph["2"] = { class_type: "ImageScale", inputs: { upscale_method: "lanczos", width: w2, height: h2, crop: "disabled", image: ["1", 0] }, _meta: { title: "二采尺寸调整" } };
  return graph;
}

/** Puts both on one line and draws them with the memory cleared in between; the first job comes back at once. */
export async function startMossKrea(studio: Studio, input: Dict): Promise<Job> {
  studio.requireEnabled();
  const p = readMossKreaParams(input);
  if (!p.prompt && !p.loras.length) throw new ComfyError(422, "need_prompt", "请先写一采的画面提示词", "Write a prompt for the MOSS first pass first");
  await studio.ready();
  const { installed } = await studio.library.installed(), moss = needRecipe("moss-t2i"), krea = needRecipe("krea2-t2i"), params = complete(moss, { prompt: p.prompt, negative: p.negative, width: p.width, height: p.height, steps: p.steps, cfg: p.cfg, seed: p.seed < 0 ? -1 : p.seed, batch: 1, loras: p.loras }), one = resolveParts(moss, params, installed), two = resolveParts(krea, defaults(krea), installed);
  for (const [name, { missing }] of [["MOSS", one], ["Krea 2", two]] as const) if (missing.length) throw new ComfyError(422, "missing_model", `${name} 模型还没下载齐：${missing.map((row) => row.file).join(", ")}`, `Missing ${name} model files: ${missing.map((row) => row.file).join(", ")}`);
  const first = moss.build(params, one.file);
  for (const node of Object.values(first)) if (node.class_type === "SaveImage") node.inputs.filename_prefix = SAVED;
  const [job] = await studio.work.submit({ graph: join([first, buildKreaRefineGraph(p, two.file, p.width, p.height)]), clear: true, task: "t2i", title: p.prompt.slice(0, 40) || "MOSS → Krea 2", request: p.prompt, source: "chat" });
  return job!;
}
