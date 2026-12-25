/** Making a LoRA of one's own: the collection of pictures, where it is trained, and what comes out. */
import type { Text } from "./types.ts";

export const PURPOSES = ["subject", "style", "concept"] as const;
/** What the LoRA is to learn: somebody or something, a way of drawing, or a pose, garment or other idea. */
export type Purpose = typeof PURPOSES[number];
export const isPurpose = (value: unknown): value is Purpose => typeof value === "string" && (PURPOSES as readonly string[]).includes(value);

export interface TrainPicture {
  /** Its number, which is also the name of its two files. */
  id: string;
  /** The name it came with, for the user to recognise. */
  name: string;
  type: "jpg" | "png" | "webp";
  width: number;
  height: number;
  /** Without the trigger word; that is put in front when the file is written. */
  caption: string;
  by: "none" | "model" | "user";
  /** Difference hash of 64 bits in hex: near copies have near hashes. */
  hash: string;
  /** How much fine detail it has; low values look blurred. Null: not measured. */
  sharp: number | null;
  /** A watermark, a signature or a logo was seen. */
  marked: boolean;
  /** The model that looked at it would not describe it. */
  refused: boolean;
}

export type Way = "toolkit" | "comfyui";
export type RunState = "sending" | "queued" | "running" | "done" | "stopped" | "failed";
export const RESTING: ReadonlySet<RunState> = new Set<RunState>(["done", "stopped", "failed"]);

/** A state of the LoRA that was saved on the way, or the finished one. */
export interface Save { step: number; bytes: number; /** Where it lies; stays in the backend. */ path: string; /** The name ComfyUI lists it under, once it is in use. */ file: string | null }
/** One picture per save, all with the same prompt and seed; `step` null is the one without the LoRA. */
export interface Trial { prompt: string; jobs: { step: number | null; job: string }[] }

export interface TrainRun {
  way: Way;
  state: RunState;
  /** Set up at ai-toolkit, where the user looks at it first and starts it. */
  held: boolean;
  /** Its name at the trainer; also the beginning of its files. */
  name: string;
  /** The job at ai-toolkit, or in ComfyUI's queue. */
  job: string;
  step: number;
  steps: number;
  /** The trainer's own words on what it is doing, and how fast. */
  info: string;
  speed: string;
  /** What it is trained on, in the trainer's words. */
  base: string;
  /** The trainer has not answered lately; it may well go on by itself. */
  silent: boolean;
  startedAt: number;
  finishedAt: number | null;
  problem: Text | null;
  saves: Save[];
  trial: Trial | null;
}

export interface TrainSet {
  id: string;
  name: string;
  purpose: Purpose;
  /** A family of the studio, or `arch:` and the name at ai-toolkit for one it does not draw with. */
  target: string;
  /** A base model of the user's own, where the family takes one. */
  checkpoint: string;
  trigger: string;
  /** Steps the user set; null follows the number of pictures. */
  steps: number | null;
  pictures: TrainPicture[];
  /** When the user said that the pictures may be used, and to which wording. */
  consent: { at: number; version: string } | null;
  createdAt: number;
  updatedAt: number;
  /** How many times it was trained. */
  count: number;
  /** The number of the next picture: none is given twice, so a picture is never taken for one that was there before. */
  next: number;
  run: TrainRun | null;
}
export const ARCH = "arch:";

export interface TrainFinding { code: string; level: "stop" | "care" | "fine"; text: Text; pictures?: string[] }

/** One way to train the wanted model. */
export interface WayFacts {
  way: Way;
  /** Which entry of ai-toolkit's list; empty for ComfyUI. */
  arch: string;
  name: string;
  base: string;
  /** Terms to accept first. */
  gate: string | null;
  /** Files ComfyUI still needs for it. */
  needs: { name: string; folder: string; url: string }[];
  /** Why it can not be used here. */
  not: Text | null;
  /** People have reported good results with this model this way. */
  proven: boolean;
  /** Only its shortened version can be had, which learns badly. */
  short: boolean;
  /** The graphics card can not hold it as a whole. */
  tight: boolean;
}
export interface TrainTarget { id: string; name: string; /** The studio can draw with it, and its files are here. */ ready: boolean; drawn: boolean; checkpoint: boolean; ways: WayFacts[] }
