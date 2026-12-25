/** The LoRA market and the picture-to-prompt call: what the backend answers and how the panel asks. */
import { get, post } from "@xueness/host";
import type { TextModel } from "./api";
import type { EyesChoice } from "./Eyes";
import type { Text } from "./i18n";

export type SourceId = "civitai" | "huggingface" | "modelscope";
export type LoraSort = "downloads" | "likes" | "newest";
export interface LoraLicence { name: string; commercial: "yes" | "no" | "unknown" }
export interface LoraCard {
  key: string; source: SourceId; name: string; author: string; page: string; summary: string; base: string; bases: string[]; families: string[]; triggers: string[]; tags: string[];
  downloads: number; likes: number; updatedAt: string; licence: LoraLicence; coverUrl: string | null; file: { name: string; url: string; bytes: number; sha256: string } | null;
  /** The files of its page when there are several; each is a LoRA of its own. */
  files: { key: string; name: string }[];
  flags: { adult: boolean; person: boolean; minor: boolean }; scan: "clean" | "danger" | "unknown"; account: boolean; strength: number | null;
}
export interface LoraFacts {
  kind: "lora" | "lokr" | "loha" | "other"; tensors: number; modules: number; rank: { min: number; max: number } | null; dtype: string; blocks: { name: string; weight: number }[]; textEncoder: boolean;
  meta: { title: string; author: string; base: string; triggers: string[]; tags: string[] }; digest: string; bytes: number;
}
export interface Finding { code: string; level: "stop" | "care" | "fine"; text: Text }
export interface LoraReview {
  id: string; key: string; target: string; sha256: string; at: number; outcome: "pass" | "reject" | "none"; cause: { code: "no_text_model" | "text_model_failed" | "text_model_unclear"; text: Text } | null;
  model: string | null; findings: Finding[]; summary: string; reasons: string[]; signable: boolean; facts: LoraFacts | null;
}
export interface Agreement { version: string; title: Text; points: Text[] }
export interface LoraRecord {
  file: string; key: string | null; /** own: trained here by the user. */ source: SourceId | "local" | "own"; name: string; author: string; page: string; /** The base model its page names. */ base: string; families: string[]; triggers: string[]; strength: number; licence: LoraLicence; bytes: number; sha256: string; installedAt: number;
  trust: "reviewed" | "signed" | "unchecked" | "own"; review: { model: string; at: number; summary: string } | null; signed: { name: string; at: number; version: string } | null;
}
/** One LoRA switched on for a run; `name` is the record's `file`. */
export interface LoraUse { name: string; strength: number }
/** What LoRAs can be looked for: a family of the studio, or a base model only the community knows. */
export interface Target { id: string; name: string; group: "here" | "studio" | "community"; sources: SourceId[]; /** The user's file that goes by this name. */ file: string | null; /** How many of the latest LoRAs are for it. */ busy: number }
/** When a site last told its base models; not live: it is away, and this is what it said then. */
export interface SiteNews { at: number | null; live: boolean }
export interface Targets { targets: Target[]; news: Record<SourceId, SiteNews> }
export interface Market { cards: LoraCard[]; next: string | null; hidden: number; target: string; source: SourceId }
/** The user's own key for a site; only its end is ever shown. */
export type AccountSite = "civitai" | "huggingface";
export interface Account { id: AccountSite; name: string; page: string; tail: string | null }

/** What to take from a picture: all of it, only its look, or only its arrangement. */
export type Want = "whole" | "style" | "layout";
export interface Reversed {
  title: string; prompt: string; negative: string;
  /** What was seen, part by part: subject, setting, composition, light, lens, medium, mood, lettering. */
  parts: { key: string; text: string }[];
  /** Up to six hex colours. */
  palette: string[]; note: string; model: string;
}

const ROOT = "/api/comfyui";
const query = (values: Record<string, string | undefined>): string => new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value ? [[key, value]] : [])).toString();
export const loraApi = {
  targets: (fresh = false, signal?: AbortSignal) => get<Targets>(`${ROOT}/loras/targets${fresh ? "?fresh=1" : ""}`, signal),
  card: (key: string, signal?: AbortSignal) => get<{ card: LoraCard }>(`${ROOT}/loras/card?${query({ key })}`, signal),
  accounts: (signal?: AbortSignal) => get<{ accounts: Account[] }>(`${ROOT}/accounts`, signal),
  /** Null forgets the key. `proven`: the site knew it. */
  saveKey: (site: AccountSite, key: string | null) => post<{ accounts: Account[]; proven: boolean }>(`${ROOT}/accounts`, { site, key }),
  market: (ask: { target: string; source: SourceId; q?: string; sort?: LoraSort; cursor?: string }, signal?: AbortSignal) => get<Market>(`${ROOT}/loras/market?${query(ask)}`, signal),
  installed: (signal?: AbortSignal) => get<{ loras: LoraRecord[]; place: string | null }>(`${ROOT}/loras/installed`, signal),
  agreement: (signal?: AbortSignal) => get<Agreement>(`${ROOT}/loras/agreement`, signal),
  /** `key` for one from the market, `file` for one that is already in the folder. */
  review: (ask: { key?: string; file?: string; target: string; textModel: TextModel | null; language: string }, signal?: AbortSignal) => post<{ review: LoraReview }>(`${ROOT}/loras/review`, ask, signal),
  install: (ask: { review: string; agreement?: { version: string; name: string; accepted: boolean } }) => post<{ started: number; file: string }>(`${ROOT}/loras/install`, ask),
  remove: (file: string) => post<unknown>(`${ROOT}/loras/remove`, { file }),
  /** `data` is base64 without a prefix; make the picture small first, one request carries less than a megabyte. */
  reverse: (ask: { picture: { mime: string; data: string }; want: Want; family: string | null; language: string; hint?: string } & EyesChoice, signal?: AbortSignal) => post<Reversed>(`${ROOT}/reverse`, ask, signal),
};
export const coverUrl = (key: string): string => `${ROOT}/loras/cover?${query({ key })}`;
