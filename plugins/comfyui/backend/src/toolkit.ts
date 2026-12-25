/**
 * ai-toolkit (MIT, github.com/ostris/ai-toolkit), a trainer that runs beside Xueness on this computer. It is only
 * talked to over loopback, through the same calls its own page makes: pictures in, a job, and how far it is. It is
 * never installed or started from here. What it can train and how comes from its own list, so a model it learns
 * tomorrow is here tomorrow. The calls are not documented; whatever comes back other than expected ends in a plain
 * message, and the folder with the pictures always remains.
 */
import { basename, dirname, isAbsolute, join } from "node:path";
import { baseUrl } from "./client.ts";
import { fromPictures, readTrainables, type Trainable } from "./toolkit-list.ts";
import { savesEvery, sizesFor } from "./train-plan.ts";
import type { RunState, Save } from "./train-types.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

export const TOOLKIT_PORT = 8675, TOOLKIT_PAGE = "https://github.com/ostris/ai-toolkit";
const PATIENCE_MS = 15_000, SEND_MS = 180_000, PER_CALL = 20, KEEP_LIST_MS = 60_000, KEEP_AWAY_MS = 6000, LOOK_MS = 4000;

/** away: nothing answers. other: something else does. locked: it asks for a password. old: it has no list yet. */
export type ToolkitState = "ready" | "away" | "other" | "locked" | "old";
export interface ToolkitView { state: ToolkitState; url: string; models: Trainable[]; /** It knows a Hugging Face account, for models with terms. */ account: boolean }
interface Places { datasets: string; training: string; account: boolean }
export interface ToolkitJob { state: RunState | "gone"; step: number; info: string; speed: string }
export interface Wanted { name: string; row: Trainable; /** Another base: a file of the user's own. */ base: string; steps: number; vram: number | null; prompts: readonly string[] }

const str = (value: unknown, most = 400): string => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, most) : "";
const strange = (): ComfyError => new ComfyError(502, "trainer_strange", "ai-toolkit 的回答和预想的不一样，可能换了版本。素材文件夹还在，可以在它的页面里自己建任务", "ai-toolkit answered in an unexpected way; it may be another version. The folder with your pictures is there, so you can set up the job on its page yourself");
const away = (): ComfyError => new ComfyError(503, "trainer_away", "连不上 ai-toolkit，请先打开它", "ai-toolkit does not answer; open it first");

/** Puts one value where a dotted place says. Names come from a list that is not ours, so nothing inherited is touched. */
function put(at: Dict, place: string, value: unknown): void {
  const keys = place.split("."), last = keys.pop()!;
  if ([...keys, last].some((key) => ["__proto__", "constructor", "prototype"].includes(key))) return;
  let spot = at;
  for (const key of keys) { const next = Object.hasOwn(spot, key) ? spot[key] : undefined; spot = isDict(next) ? next : (spot[key] = {}) as Dict; }
  spot[last] = value;
}

/** The job as ai-toolkit's page would write it: its usual settings, those of the model, then this collection's. */
export function jobConfig({ name, row, base, steps, vram, prompts }: Wanted, folder: string, training: string): Dict {
  const dataset: Dict = { folder_path: folder, mask_path: null, mask_min_value: 0.1, default_caption: "", caption_ext: "txt", caption_dropout_rate: 0.05, cache_latents_to_disk: true, is_reg: false, network_weight: 1, resolution: sizesFor(vram), controls: [], shrink_video_to_frames: true, num_frames: 1, flip_x: false, flip_y: false, num_repeats: 1 };
  const process: Dict = {
    type: "diffusion_trainer", training_folder: training, sqlite_db_path: "./aitk_db.db", device: "cuda", trigger_word: null, performance_log_every: 10,
    network: { type: "lora", linear: 32, linear_alpha: 32, conv: 16, conv_alpha: 16, lokr_full_rank: true, lokr_factor: -1, network_kwargs: { ignore_if_contains: [] } },
    save: { dtype: "bf16", save_every: savesEvery(steps), max_step_saves_to_keep: 12, save_format: "diffusers", push_to_hub: false },
    train: {
      batch_size: 1, bypass_guidance_embedding: true, steps, gradient_accumulation: 1, train_unet: true, train_text_encoder: false, gradient_checkpointing: true, noise_scheduler: "flowmatch", optimizer: "adamw8bit", timestep_type: "sigmoid", content_or_style: "balanced", optimizer_params: { weight_decay: 1e-4 },
      unload_text_encoder: false, cache_text_embeddings: false, lr: 1e-4, ema_config: { use_ema: false, ema_decay: 0.99 }, skip_first_sample: false, force_first_sample: false, dtype: "bf16", diff_output_preservation: false, diff_output_preservation_multiplier: 1, diff_output_preservation_class: "person", switch_boundary_every: 1, loss_type: "mse",
      // Its test pictures take a fifth of the time; the studio draws them afterwards, with the model that will be used.
      disable_sampling: true,
    },
    logging: { log_every: 1, use_ui_logger: true },
    model: { name_or_path: row.base, quantize: true, qtype: "qfloat8", quantize_te: true, qtype_te: "qfloat8", arch: row.arch, low_vram: false, model_kwargs: {}, compile: false },
    sample: { sampler: "flowmatch", sample_every: savesEvery(steps), sample_start_step: 0, width: 1024, height: 1024, samples: prompts.map((prompt) => ({ prompt })), neg: "", seed: 42, walk_seed: true, guidance_scale: 4, sample_steps: 25, num_frames: 1, fps: 1 },
  };
  for (const [place, value] of Object.entries(row.settings)) if (place.startsWith("datasets[x].")) put(dataset, place.slice("datasets[x].".length), structuredClone(value)); else put(process, place, structuredClone(value));
  if (base) put(process, "model.name_or_path", base);
  return { job: "extension", config: { name, process: [{ ...process, datasets: [dataset] }] }, meta: { name: "[name]", version: "1.0" } };
}

const STATES: Readonly<Record<string, RunState>> = { queued: "queued", running: "running", stopping: "running", completed: "done", stopped: "stopped", error: "failed" };

export class Toolkit {
  private readonly port: () => number;
  private listed: { at: number; port: number; view: ToolkitView } | null = null;
  constructor(port: () => number) { this.port = port; }
  get url(): string { return baseUrl(this.port()).replace("127.0.0.1", "localhost"); }

  private async ask(path: string, init: RequestInit = {}, patience = PATIENCE_MS): Promise<Response> {
    try { return await fetch(baseUrl(this.port()) + path, { ...init, redirect: "error", signal: AbortSignal.timeout(patience) }); } catch { throw away(); }
  }
  private async json(path: string, init: RequestInit = {}, patience?: number): Promise<unknown> {
    const response = await this.ask(path, init, patience);
    if (response.status === 401) { await response.body?.cancel(); throw new ComfyError(409, "trainer_locked", "这个 ai-toolkit 设了密码，这里连不上。可以去掉密码，或者用素材文件夹自己建任务", "This ai-toolkit has a password, so it can not be reached from here. Remove the password, or set up the job yourself from the folder"); }
    if (response.status === 409) { await response.body?.cancel(); throw new ComfyError(409, "trainer_name", "ai-toolkit 里已经有同名的任务", "ai-toolkit already has a job of this name"); }
    if (!response.ok) { await response.body?.cancel(); throw strange(); }
    return response.json().catch(() => { throw strange(); });
  }
  private post(path: string, body: Dict): Promise<unknown> { return this.json(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }

  /** Its answer also carries the user's Hugging Face token. Only whether there is one is kept. */
  private async places(patience?: number): Promise<Places> {
    const raw = await this.json("/api/settings", {}, patience);
    if (!isDict(raw) || typeof raw.DATASETS_FOLDER !== "string" || typeof raw.TRAINING_FOLDER !== "string" || !raw.DATASETS_FOLDER || !raw.TRAINING_FOLDER) throw strange();
    return { datasets: raw.DATASETS_FOLDER, training: raw.TRAINING_FOLDER, account: typeof raw.HF_TOKEN === "string" && raw.HF_TOKEN.trim() !== "" };
  }

  /** Whether it is there, and what it can train from pictures. */
  async view(again = false): Promise<ToolkitView> {
    const port = this.port(), old = this.listed;
    if (!again && old?.port === port && Date.now() - old.at < (old.view.state === "ready" ? KEEP_LIST_MS : KEEP_AWAY_MS)) return old.view;
    const state = (state: ToolkitState, models: Trainable[] = [], account = false): ToolkitView => ({ state, url: this.url, models, account });
    let view: ToolkitView;
    try {
      const { account } = await this.places(LOOK_MS), response = await this.ask("/api/model-archs"), models = response.ok ? readTrainables(await response.json().catch(() => null)).filter(fromPictures) : [];
      view = state(models.length ? "ready" : "old", models, account);
    } catch (error) { const code = error instanceof ComfyError ? error.code : ""; view = state(code === "trainer_away" ? "away" : code === "trainer_locked" ? "locked" : "other"); }
    this.listed = { at: Date.now(), port, view };
    return view;
  }

  /** Hands the pictures over and sets up the job, which does not start by itself. The answer is the job's id. */
  async send(wanted: Wanted, files: Iterable<{ name: string; bytes: Buffer; type: string }>, sent: (count: number) => void): Promise<string> {
    const { datasets, training } = await this.places();
    let count = 0, form = new FormData(), waiting = 0;
    const flush = async (): Promise<void> => {
      if (!waiting) return;
      form.append("datasetName", wanted.name);
      const raw = await this.json("/api/datasets/upload", { method: "POST", body: form }, SEND_MS);
      if (!isDict(raw) || !Array.isArray(raw.files) || raw.files.length !== waiting) throw strange();
      count += waiting; form = new FormData(); waiting = 0;
      sent(count);
    };
    for (const file of files) { form.append("files", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name); waiting += 1; if (waiting >= PER_CALL) await flush(); }
    await flush();
    const row = await this.post("/api/jobs", { name: wanted.name, gpu_ids: await this.card(), job_config: jobConfig(wanted, join(datasets, wanted.name), training) });
    if (!isDict(row) || !/^[\w-]{8,64}$/u.test(str(row.id))) throw strange();
    return str(row.id);
  }
  /** The first graphics card by its own count. */
  private async card(): Promise<string> { const raw = await this.json("/api/gpu").catch(() => null), first = isDict(raw) && Array.isArray(raw.gpus) ? raw.gpus.filter(isDict)[0] : null; return Number.isInteger(first?.index) ? String(first!.index) : "0"; }

  /** Its page does the same two calls: the job joins the queue of its card, and the queue is set going. */
  async start(id: string): Promise<void> {
    const row = await this.json(`/api/jobs/${id}/start`), card = isDict(row) ? str(row.gpu_ids) : "";
    await this.json(`/api/queue/${/^[\w,]{1,20}$/u.test(card) ? card : "0"}/start`);
  }
  /** One that waits is taken out of the queue; one that runs is asked to end, and saves what it has. */
  async stop(id: string): Promise<void> { const { state } = await this.job(id); if (state === "queued" || state === "running") await this.json(`/api/jobs/${id}/${state === "queued" ? "mark_stopped" : "stop"}`); }
  reviewUrl(id: string): string { return `${this.url}/jobs/new?id=${id}`; }
  jobUrl(id: string): string { return `${this.url}/jobs/${id}`; }

  async job(id: string): Promise<ToolkitJob> {
    const raw = await this.json(`/api/jobs?id=${id}`);
    if (raw === null) return { state: "gone", step: 0, info: "", speed: "" };
    if (!isDict(raw) || raw.id !== id) throw strange();
    return { state: STATES[str(raw.status)] ?? "running", step: Math.max(0, Number(raw.step) || 0), info: str(raw.info), speed: str(raw.speed_string, 40) };
  }
  /** The states of the LoRA it has saved, in order. The one without a number is the finished one. */
  async saves(id: string, name: string, steps: number): Promise<Save[]> {
    const raw = await this.json(`/api/jobs/${id}/files`), rows = isDict(raw) && Array.isArray(raw.files) ? raw.files.filter(isDict) : [];
    return rows.flatMap((row): Save[] => {
      const path = str(row.path, 2000), file = basename(path.replaceAll("\\", "/")), found = file.startsWith(name) ? /^(?:_(\d{1,9}))?\.safetensors$/u.exec(file.slice(name.length)) : null;
      // Only its own folder for this job; a path from elsewhere is no save.
      return found && isAbsolute(path) && basename(dirname(path)) === name ? [{ step: found[1] ? Number(found[1]) : steps, bytes: Number(row.size) || 0, path, file: null }] : [];
    }).sort((a, b) => a.step - b.step).filter((row, index, all) => all[index + 1]?.step !== row.step);
  }
}
