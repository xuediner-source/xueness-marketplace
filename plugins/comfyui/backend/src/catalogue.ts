/**
 * The generated part of the model list. scripts/build-catalog.ts writes catalog.json from the official templates,
 * Hugging Face and ComfyUI's own numbers, so new models arrive without new code.
 */
import { readFileSync } from "node:fs";
import type { Graph } from "./graph.ts";
import type { ParamKey, Task, Text } from "./types.ts";

export interface Licence { name: string; url: string; commercial: "yes" | "conditional" | "no"; note: Text; excluded?: Text }
/** What ComfyUI multiplies the picture's size with to guess the memory it needs while drawing. */
export interface Memory { factor: number; space: number; time: number; patch: number }
/** Elo from blind votes; `derived` says it was carried over, and `from` says what from. */
export interface Quality { elo: number; basis: "board" | "derived"; from: Text }
export type Qualities = Partial<Record<Task, Quality>>;
export type Place = readonly [node: string, input: string];

export interface CatalogueFamily {
  id: string; name: string; maker: string; kind: "image" | "video"; summary: Text; licence: Licence; promptGuide: string;
  upstream: string; released: string; checkedAt: string; memory: Memory; quality?: Qualities;
  /** The day the studio took it in by itself; missing for those that came with it. */
  learned?: string;
}
export interface CatalogueFile { id: string; folder: string; name: string; repo: string; url: string; bytes: number; sha256: string; gated: boolean }
type Spec = { default: number; min: number; max: number; step: number } | { default: boolean } | { default: string };
export interface CatalogueRecipe {
  id: string; task: Task; family: string; template: string; minComfy: string; graph: Graph; multiple: number;
  places: Partial<Record<"prompt" | "negative" | "seed" | "width" | "height" | "fullWidth" | "fullHeight" | "scale" | "steps" | "cfg" | "length" | "fps" | "batch" | "grow", Place[]>> & Partial<Record<"pictures" | "optional" | "last" | "mask" | "video", string[]>>;
  parts: Record<string, { files: string[]; at: Place[] }>;
  params: Partial<Record<ParamKey, Spec>>;
  /** It draws at half size first and doubles that. */
  half?: boolean;
  /** Denoising passes where the workflow fixes them. */
  passes?: number;
  /** It works on squares of a megapixel, one after another. */
  tiled?: boolean;
  /** What leaves the workflow when an optional picture is not given. */
  trims?: Record<string, { nodes: string[]; inputs: Place[] }>;
  pictures?: { min: number; max: number };
  clip?: { base: number; every: number; fps: number };
}
export interface Catalogue {
  schema: 1; generatedAt: string; comfyui: string; boards: Record<"t2i" | "edit" | "t2v" | "i2v" | "readOn", string>;
  families: CatalogueFamily[]; builtIn: Record<string, { memory: Memory; released: string; quality?: Qualities }>; files: CatalogueFile[]; recipes: CatalogueRecipe[];
}

export interface Learned { families: CatalogueFamily[]; files: CatalogueFile[]; recipes: CatalogueRecipe[] }

export const CATALOGUE = JSON.parse(readFileSync(new URL("../assets/catalog.json", import.meta.url), "utf8")) as Catalogue;
