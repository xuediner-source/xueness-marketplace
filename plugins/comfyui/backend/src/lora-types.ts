/** What a community LoRA is, how it was checked and what was signed for. Shared by the sources, the review and the market. */
import type { Dict, Text } from "./types.ts";

export const SOURCES = ["civitai", "huggingface", "modelscope"] as const;
export type SourceId = typeof SOURCES[number];
export const isSource = (value: unknown): value is SourceId => typeof value === "string" && (SOURCES as readonly string[]).includes(value);

export interface LoraFile { name: string; url: string; bytes: number; sha256: string }
export interface LoraLicence { name: string; commercial: "yes" | "no" | "unknown" }

/** One LoRA file as its page describes it. All words in it were written by strangers. */
export interface LoraCard {
  /** `<source>:<id>`; only the source knows what the id means. */
  key: string;
  source: SourceId;
  name: string;
  author: string;
  /** Its page, to read in a browser. */
  page: string;
  /** Plain text, at most 1200 characters. */
  summary: string;
  /** The base model in the source's own words, and every name its page gives. */
  base: string;
  bases: string[];
  /** Families of the studio it was made for. */
  families: string[];
  triggers: string[];
  tags: string[];
  downloads: number;
  likes: number;
  updatedAt: string;
  licence: LoraLicence;
  /** Shown through the cover route; only pictures the source rates for everyone. */
  coverUrl: string | null;
  file: LoraFile | null;
  /** The files of its page when there are several, this one among them. Each is a LoRA of its own. */
  files: { key: string; name: string }[];
  /** Always false in this build: no content flags are used to hide or refuse anything. */
  flags: { adult: boolean; person: boolean; minor: boolean };
  /** How the site rates its sample pictures, where it does. Mature: its page has some for grown-ups; those of this version are not explicit. */
  rating?: "everyone" | "mature";
  /** The source's own malware scan. */
  scan: "clean" | "danger" | "unknown";
  /** The source only hands the file to signed-in accounts. */
  account: boolean;
  /** The strength its page recommends. */
  strength: number | null;
}

/** A base model as a site calls it, and how many of the LoRAs it showed lately are for it. */
export interface Base { name: string; count: number }

export type LoraSort = "downloads" | "likes" | "newest";
/** `bases`: the names of the wanted model on this site. */
export interface LoraQuery { bases: readonly string[]; text: string; sort: LoraSort; cursor: string }
/** `hidden`: always 0; entries are never left out for their content. */
export interface LoraPage { cards: LoraCard[]; next: string | null; hidden: number }
export interface LoraSource {
  id: SourceId;
  search(query: LoraQuery, signal: AbortSignal): Promise<LoraPage>;
  card(key: string, signal: AbortSignal): Promise<LoraCard>;
}

/** What LoRAs are looked for: a family of the studio, or a base model only the community knows. */
export interface Target {
  /** A family's id, or `base:` and the name on the site. */
  id: string;
  name: string;
  /** here: its model is on this computer. studio: the studio can draw with it. community: a site has LoRAs for it. */
  group: "here" | "studio" | "community";
  sources: SourceId[];
  /** A file on this computer that goes by this name, for a base model of the community. */
  file: string | null;
  /** How many of the LoRAs its site showed lately are for it. */
  busy: number;
}
export const BASE = "base:";
/** How new the list of base models of a site is. */
export interface SiteNews { at: number | null; live: boolean }

/** Read from the file itself, never from its page. */
export interface LoraFacts {
  /** `other`: a safetensors file without any LoRA in it. */
  kind: "lora" | "lokr" | "loha" | "other";
  tensors: number;
  modules: number;
  rank: { min: number; max: number } | null;
  dtype: string;
  /** Where in the model it acts, in order, and how strongly from 0 to 1. For the figure. */
  blocks: { name: string; weight: number }[];
  textEncoder: boolean;
  meta: { title: string; author: string; base: string; triggers: string[]; tags: string[] };
  /** Raw `__metadata__` from the safetensors header, scanned only for executable/script injection payloads. */
  rawMeta?: Dict;
  /** SHA-256 of the header: the file that arrives must have the same one as the file that was reviewed. */
  digest: string;
  bytes: number;
}

/** The LoRA's layers against a model file: with which one, whether it lies here, and what came out. */
export interface Measured {
  fit: "fits" | "likely" | "unclear" | "other"; model: string; here: boolean;
  /** Set when it is not the wanted model itself but the one it was made from: the family that can draw with it. */
  kind: string | null;
}

/** `stop` can never be signed away; `care` is shown and given to the text model. */
export interface Finding { code: string; level: "stop" | "care" | "fine"; text: Text }

export interface LoraReview {
  id: string;
  key: string;
  target: string;
  sha256: string;
  at: number;
  /** pass: may be installed. reject: may not. none: nobody judged it. */
  outcome: "pass" | "reject" | "none";
  /** Why nobody judged it. */
  cause: { code: "no_text_model" | "text_model_failed" | "text_model_unclear"; text: Text } | null;
  /** The name of the text model that judged it. */
  model: string | null;
  findings: Finding[];
  /** The text model's words, in the user's language. */
  summary: string;
  reasons: string[];
  /** The user may sign for it instead: nobody judged it, no rule stops it, and no earlier review rejected it. */
  signable: boolean;
  facts: LoraFacts | null;
}

export interface Agreement { version: string; title: Text; points: Text[] }
export interface Signature { version: string; name: string; accepted: boolean }

/** A LoRA in ComfyUI's folder. `file` is the name ComfyUI lists it under. */
export interface LoraRecord {
  file: string;
  key: string | null;
  /** local: the user put it there. own: the user trained it here. */
  source: SourceId | "local" | "own";
  name: string;
  author: string;
  page: string;
  /** The base model its page names. */
  base: string;
  /** Families it works with: what its page says, or measured against the models that are here. */
  families: string[];
  triggers: string[];
  strength: number;
  licence: LoraLicence;
  bytes: number;
  sha256: string;
  installedAt: number;
  /** unchecked: the user put it there without the studio. own: made here from the user's own pictures. */
  trust: "reviewed" | "signed" | "unchecked" | "own";
  review: { model: string; at: number; summary: string } | null;
  signed: { name: string; at: number; version: string } | null;
}

/** One LoRA switched on for a run. */
export interface LoraUse { name: string; strength: number }
export const MAX_LORAS = 5;
