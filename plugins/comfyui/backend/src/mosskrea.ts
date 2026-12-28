/**
 * MOSS-Image SFT 一采 -> 彻底释放显存与模型缓存 -> Krea 2 二采（两段独立串行任务，中间显式 /free 卸载）。
 *
 * Unlike one big two-stage graph where ComfyUI parks stage-1 models in CPU RAM cache, each stage is submitted as its
 * own native studio job; between them `client.freeMemory()` (`POST /free { unload_models: true, free_memory: true }`)
 * unloads the models from both VRAM and the model cache before Krea 2 is loaded. Both jobs are native studio Jobs, so
 * they appear in 作品 and 队列 with their real graphs, settings and outputs. Pure built-in ComfyUI nodes only.
 */
import { randomUUID } from "node:crypto";
import { needRecipe } from "./catalog.ts";
import { complete, defaults, resolveParts } from "./recipes.ts";
import type { Job } from "./store.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, FINISHED, isDict, type Dict } from "./types.ts";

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
export function buildKreaRefineGraph(imageName: string, p: MossKreaParams, file: (role: string) => string, width: number, height: number): Record<string, { class_type: string; inputs: Dict; _meta?: { title: string } }> {
  const w2 = Math.max(256, Math.round(width * p.scale / 16) * 16), h2 = Math.max(256, Math.round(height * p.scale / 16) * 16);
  const picture: [string, number] = p.scale === 1 ? ["1", 0] : ["2", 0];
  const graph: Record<string, { class_type: string; inputs: Dict; _meta?: { title: string } }> = {
    "1": { class_type: "LoadImage", inputs: { image: imageName }, _meta: { title: "MOSS 一采图片" } },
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

type RunStage = "start" | "moss-1st" | "free-vram" | "krea-2nd" | "done";
interface MossKreaRun {
  id: string;
  state: "running" | "done" | "failed" | "cancelled";
  stage: RunStage;
  message: string;
  error: string | null;
  prompt: string;
  params: MossKreaParams;
  job1Id: string | null;
  job2Id: string | null;
  startedAt: number;
  stage1DoneAt: number | null;
  freedAt: number | null;
  finishedAt: number | null;
  cancelRequested: boolean;
  source: "panel" | "chat";
}

const runs = new Map<string, MossKreaRun>();
const activeByStudio = new WeakMap<Studio, string>();

export function viewMossKrea(studio: Studio, run: MossKreaRun | undefined): Dict | null {
  if (!run) return null;
  const progress = run.job1Id && run.stage === "moss-1st" ? studio.jobs.progress(run.job1Id) : run.job2Id && run.stage === "krea-2nd" ? studio.jobs.progress(run.job2Id) : null;
  const j1 = run.job1Id ? studio.store.job(run.job1Id) : null, j2 = run.job2Id ? studio.store.job(run.job2Id) : null;
  return {
    id: run.id, state: run.state, stage: run.stage, message: run.message, error: run.error, prompt: run.prompt, params: run.params,
    job1Id: run.job1Id, job2Id: run.job2Id,
    job1State: j1?.state ?? null, job2State: j2?.state ?? null,
    job1Outputs: j1?.outputs.map((o) => ({ filename: o.filename, type: o.media })) ?? [],
    job2Outputs: j2?.outputs.map((o) => ({ filename: o.filename, type: o.media })) ?? [],
    startedAt: run.startedAt, stage1DoneAt: run.stage1DoneAt, freedAt: run.freedAt, finishedAt: run.finishedAt,
    progress: progress ? { value: progress.value, max: progress.max, classType: progress.classType } : null,
  };
}

function latestFor(studio: Studio): MossKreaRun | undefined {
  const id = activeByStudio.get(studio);
  if (id) return runs.get(id);
  let newest: MossKreaRun | undefined;
  for (const r of runs.values()) if (!newest || r.startedAt > newest.startedAt) newest = r;
  return newest;
}

export function getMossKrea(studio: Studio, id?: string): { run: Dict | null } {
  const run = id ? runs.get(id) : latestFor(studio);
  return { run: viewMossKrea(studio, run) };
}

async function waitJob(studio: Studio, id: string, run: MossKreaRun): Promise<Job> {
  for (;;) {
    const job = studio.work.job(id);
    if (run.cancelRequested && !FINISHED.has(job.state)) await studio.work.cancel(id).catch(() => undefined);
    if (FINISHED.has(job.state)) {
      if (run.cancelRequested || job.state === "cancelled") throw new ComfyError(499, "cancelled", "已取消这次二采接力", "Pipeline cancelled");
      if (job.state !== "done") {
        const text = job.problem?.text ? (job.problem.text.zh || job.problem.text.en) : "任务没有成功完成";
        throw new ComfyError(502, "stage_failed", `${job.title} 失败：${text}`, `${job.title} failed: ${job.problem?.text.en ?? text}`);
      }
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
}

async function execute(run: MossKreaRun, studio: Studio): Promise<void> {
  try {
    const p = run.params;
    const client = await studio.ready(); // starts ComfyUI if not running yet
    const { installed } = await studio.library.installed();

    // 0. Clear any leftover models before stage 1 as well so MOSS starts on a clean card.
    await client.freeMemory().catch(() => undefined);

    // Stage 1: MOSS SFT t2i (official recipe graph, core nodes only)
    const mossRecipe = needRecipe("moss-t2i");
    const params1 = complete(mossRecipe, { prompt: p.prompt, negative: p.negative, width: p.width, height: p.height, steps: p.steps, cfg: p.cfg, seed: p.seed < 0 ? -1 : p.seed, batch: 1, loras: p.loras });
    const parts1 = resolveParts(mossRecipe, params1, installed);
    if (parts1.missing.length) throw new ComfyError(422, "missing_model", `MOSS 模型还没下载齐：${parts1.missing.map((m) => m.file).join(", ")}`, `Missing MOSS model files: ${parts1.missing.map((m) => m.file).join(", ")}`);
    const graph1 = mossRecipe.build(params1, parts1.file);
    for (const node of Object.values(graph1)) if (node.class_type === "SaveImage") node.inputs.filename_prefix = "xueness/moss-krea-1st";

    run.stage = "moss-1st"; run.message = "第 1 步：MOSS SFT 一采运行中（25 步级构图）…"; studio.changed();
    const jobs1 = await studio.work.submit({ graph: graph1, recipe: "moss-t2i", params: params1 as unknown as Dict, task: "t2i", title: `MOSS一采 · ${p.prompt.slice(0, 24) || "精绘接力"}`, request: p.prompt, source: run.source });
    const j1 = jobs1[0]!;
    run.job1Id = j1.id; studio.changed();
    const done1 = await waitJob(studio, j1.id, run);
    run.stage1DoneAt = Date.now();

    // Free VRAM AND cached models between stages — hard boundary.
    run.stage = "free-vram"; run.message = "第 2 步：MOSS 已完成，正在调用 freeMemory 释放显存与模型缓存…"; studio.changed();
    await client.freeMemory();
    run.freedAt = Date.now();
    run.message = "已释放显存与模型缓存，正在把一采图片交给 Krea 2…"; studio.changed();
    await new Promise((resolve) => setTimeout(resolve, 600));

    // Hand off via picture file (decodes Flux2 VAE output -> uploads PNG -> Krea re-encodes with qwen_image_vae)
    const out0 = await studio.work.output(done1.id, 0);
    const uploadedName = await client.upload(`moss-krea-1st-${run.id.slice(0, 8)}.png`, out0.bytes, out0.type || "image/png", "xueness");

    // Stage 2: Krea 2 low-denoise redraw using installed Krea 2 files
    const kreaRecipe = needRecipe("krea2-t2i"), kDefaults = defaults(kreaRecipe);
    const kParts = resolveParts(kreaRecipe, kDefaults, installed);
    if (kParts.missing.length) throw new ComfyError(422, "missing_model", `缺少 Krea 2 模型文件：${kParts.missing.map((m) => m.file).join(", ")}`, `Missing Krea 2 model files: ${kParts.missing.map((m) => m.file).join(", ")}`);
    const graph2 = buildKreaRefineGraph(uploadedName, p, kParts.file, p.width, p.height);

    run.stage = "krea-2nd"; run.message = `第 3 步：Krea 2 二采重绘中（denoise ${p.denoise}）…`; studio.changed();
    const jobs2 = await studio.work.submit({ graph: graph2, task: "i2i", title: `Krea2二采 · ${p.prompt.slice(0, 24) || "精绘接力"}`, request: p.prompt, source: run.source });
    const j2 = jobs2[0]!;
    run.job2Id = j2.id; studio.changed();
    await waitJob(studio, j2.id, run);

    run.state = "done"; run.stage = "done"; run.message = "完成：MOSS 一采 → 释放显存 → Krea 2 二采，成品已保存。"; run.finishedAt = Date.now(); studio.changed();
  } catch (error) {
    run.state = run.cancelRequested ? "cancelled" : "failed";
    const msg = error instanceof ComfyError ? error.text.zh : String(error instanceof Error ? error.message : error);
    run.error = msg; run.message = run.cancelRequested ? "已取消" : `失败：${msg}`; run.finishedAt = Date.now(); studio.changed();
  }
}

export function startMossKrea(studio: Studio, input: Dict, source: "panel" | "chat" = "panel"): { run: Dict } {
  studio.requireEnabled();
  const currentId = activeByStudio.get(studio), current = currentId ? runs.get(currentId) : undefined;
  if (current && current.state === "running") {
    if (input.reuseRunning === true) return { run: viewMossKrea(studio, current)! };
    throw new ComfyError(409, "pipeline_busy", "已经有一次 MOSS→Krea 二采接力在跑，等它完成或先取消", "A MOSS to Krea pipeline run is already in progress");
  }
  const params = readMossKreaParams(input);
  if (!params.prompt && !params.loras.length) throw new ComfyError(422, "need_prompt", "请先写一采的画面提示词", "Write a prompt for the MOSS first pass first");
  const run: MossKreaRun = {
    id: randomUUID(), state: "running", stage: "start", message: "正在准备 MOSS 一采…", error: null, prompt: params.prompt, params,
    job1Id: null, job2Id: null, startedAt: Date.now(), stage1DoneAt: null, freedAt: null, finishedAt: null, cancelRequested: false, source,
  };
  runs.set(run.id, run);
  activeByStudio.set(studio, run.id);
  if (runs.size > 30) { const oldest = [...runs.values()].filter((r) => r.state !== "running").sort((a, b) => a.startedAt - b.startedAt)[0]; if (oldest) runs.delete(oldest.id); }
  void execute(run, studio);
  return { run: viewMossKrea(studio, run)! };
}

export async function waitMossKrea(studio: Studio, id: string, timeoutMs: number): Promise<{ run: Dict | null; jobs: Job[] }> {
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  while (Date.now() < deadline) {
    const run = runs.get(id);
    if (!run) throw new ComfyError(404, "unknown_pipeline", "找不到这次接力任务", "This pipeline run was not found");
    if (run.state !== "running") {
      const jobs = [run.job1Id ? studio.store.job(run.job1Id) : null, run.job2Id ? studio.store.job(run.job2Id) : null].filter((j): j is Job => j !== null);
      return { run: viewMossKrea(studio, run), jobs };
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  const run = runs.get(id)!;
  const jobs = [run.job1Id ? studio.store.job(run.job1Id) : null, run.job2Id ? studio.store.job(run.job2Id) : null].filter((j): j is Job => j !== null);
  return { run: viewMossKrea(studio, run), jobs };
}

export async function cancelMossKrea(studio: Studio, id?: string): Promise<{ ok: true }> {
  const run = id ? runs.get(id) : latestFor(studio);
  if (run && run.state === "running") {
    run.cancelRequested = true;
    for (const jid of [run.job1Id, run.job2Id]) if (jid) await studio.work.cancel(jid).catch(() => undefined);
    studio.changed();
  }
  return { ok: true };
}
