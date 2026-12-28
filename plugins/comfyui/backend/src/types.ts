/** Shared shapes of the ComfyUI plugin. Nothing here talks to ComfyUI or the disk. */
import type { LoraUse } from "./lora-types.ts";

export type Dict = Record<string, unknown>;
/** Every text the plugin shows carries both interface languages; the panel picks one. */
export type Text = { readonly zh: string; readonly en: string };
export const text = (zh: string, en: string): Text => ({ zh, en });

export const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
export const GB = 1_000_000_000;

/** An error with a stable code, both languages, and optional facts the panel can act on. */
export class ComfyError extends Error {
  readonly status: number;
  readonly code: string;
  readonly text: Text;
  readonly extra: Dict;
  constructor(status: number, code: string, zh: string, en: string, extra: Dict = {}) {
    super(en);
    this.name = "ComfyError";
    this.status = status;
    this.code = code;
    this.text = { zh, en };
    this.extra = extra;
  }
  reply(): [number, Dict] { return [this.status, { ...this.extra, error: this.text.zh, errorEn: this.text.en, code: this.code }]; }
}
export const badRequest = (zh: string, en: string): ComfyError => new ComfyError(400, "bad_request", zh, en);

export const TASKS = ["t2i", "edit", "i2i", "inpaint", "upscale", "t2v", "i2v", "vupscale", "custom"] as const;
export type Task = typeof TASKS[number];
export const isTask = (value: unknown): value is Task => typeof value === "string" && (TASKS as readonly string[]).includes(value);

/** What a generation is made of, whatever the model. A recipe turns it into a workflow. */
export interface Params {
  prompt: string;
  negative: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  seed: number;
  batch: number;
  /** 0 keeps the source picture, 1 ignores it. */
  denoise: number;
  shift: number;
  seconds: number;
  fps: number;
  scale: number;
  /** Few-step acceleration LoRA, where the model has one. */
  turbo: boolean;
  /** Grow the painted area by this many pixels before repainting. */
  grow: number;
  /** A checkpoint of the user's own (SD 1.5 / SDXL recipes). */
  checkpoint: string;
  /** LoRAs switched on, in order. */
  loras: LoraUse[];
  /** The first of them, for saved jobs and callers from before there could be several. */
  lora: string;
  loraStrength: number;
  /** Names in ComfyUI's input folder. */
  images: string[];
  mask: string;
  lastImage: string;
  video: string;
  /** Run the text encoder on the CPU, to leave video memory to the image model. */
  encoderOnCpu: boolean;
}
export type ParamKey = keyof Params;

export type JobState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled" | "lost";
export const FINISHED: ReadonlySet<JobState> = new Set<JobState>(["done", "failed", "cancelled", "lost"]);

export interface OutputFile {
  filename: string;
  subfolder: string;
  /** ComfyUI's folder kind: output, temp or input. */
  type: string;
  media: "image" | "video" | "audio" | "other";
}

/** One thing that stops a workflow, said so a person and a model can both act on it. */
export interface Problem {
  code: string;
  text: Text;
  nodeId?: string;
  classType?: string;
  input?: string;
  value?: string;
  /** Model folder the missing file belongs to. */
  folder?: string;
  choices?: string[];
  /** The original words of ComfyUI, for the text model and for "details". */
  raw?: string;
  /** What helps, as advice codes the panel knows (see troubles.ts). */
  advice?: string[];
}

export interface JobProgress {
  /** Node being worked on. */
  nodeId: string | null;
  classType: string | null;
  /** Steps of that node. */
  value: number;
  max: number;
  /** Finished and total nodes, cached ones counted as finished. */
  doneNodes: number;
  totalNodes: number;
  /** The stage it is at, by its most important node, and since when. */
  stage: string | null;
  since: number;
}
