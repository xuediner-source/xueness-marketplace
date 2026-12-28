/** Workflows in stages: what the backend reads from a graph, and the calls that suggest, build, change and keep them. */
import { del, get, post } from "@xueness/host";
import type { Diff, Fit, Graph, Making, ParamKey, Params, Seen, Task } from "./api";
import type { Text } from "./i18n";

export type StageKind = "source" | "load" | "text" | "control" | "sample" | "resize" | "decode" | "finish" | "look" | "save" | "other";
export type SettingKey = "prompt" | "negative" | "width" | "height" | "steps" | "cfg" | "sampler" | "scheduler" | "denoise" | "seed" | "start" | "end" | "batch" | "length" | "fps" | "grow" | "method" | "strength" | "file" | "amount";
export type Value = string | number | boolean;
export interface Setting { key: SettingKey; node: string; input: string; value: Value; min?: number; max?: number; step?: number; options?: Value[]; /** The setting of the form it stands for. */ param?: ParamKey }
export interface Size { width: number; height: number }
/** `share`: part of the whole wait. The rest is GB: what it needs to stay on the card, the least that works, the model, the room to work in. */
export interface Cost { share: number; whole: number; least: number; main: number; work: number; fit: Fit }
export interface Stage {
  id: string; kind: StageKind; nodes: string[]; pass?: number; models: { node: string; input: string; file: string; folder: string }[]; settings: Setting[]; size: Size | null; before?: Size | null;
  noise?: { from: number; to: number }; runs?: number; tiles?: number; family: string | null; name: string | null; cost: Cost | null; removable: boolean;
}
export interface Place { node: string; input: string }
export interface FlowView {
  stages: Stage[]; places: { prompt: Place[]; negative: Place[]; seed: Place[]; pictures: (Place & { video: boolean })[]; width: Place[]; height: Place[] };
  /** `times`: the work of the whole run against its first sampling alone. */
  total: { whole: number; least: number; ram: number; fit: Fit; times: number } | null;
  /** Into how many parts it can be cut to clear the memory in between, and whether its models are too much for the RAM together. */
  parts: number; crowded: boolean;
}
export interface Origin { kind: "idea" | "own" | "template" | "file" | "job" | "form"; id: string; title: Text }

export type Goal = "detail" | "large" | "text" | "people" | "fast" | "control" | "keep" | "video";
export type StepDo = "given" | "draw" | "redraw" | "through" | "enlarge" | "sharpen";
/** The first stage, which draws from the words. */
export interface Start { do: "draw"; recipe: string }
export type Step = { do: "redraw"; recipe: string; denoise: number; grow?: number; by?: "picture" | "latent"; with?: string; tiles?: boolean } | { do: "through"; recipe: string; set?: Partial<Params> } | { do: "enlarge"; grow: number; with?: string } | { do: "sharpen"; strength?: number };
export type Change = { op: "add"; after: string; step: Step } | { op: "remove"; stage: string } | { op: "swap"; stage: string; recipe: string } | { op: "lora"; stage: string; name: string; strength: number } | { op: "unlora"; node: string } | { op: "size"; width: number; height: number };
export interface StepView { do: StepDo; family: string | null; name: string | null; denoise: number | null; grow: number | null }
export interface Suggestion {
  id: string; kind: "flow" | "template"; task: Task; goals: Goal[]; title: Text; good: Text; why: Text; example: Text; note: Text | null; sources: { name: Text; url: string; date: string }[]; steps: StepView[];
  files: string[]; missing: string[]; missingBytes: number; ready: boolean; gated: boolean; lacks: string[]; total: FlowView["total"]; licences: { family: string; name: string; commercial: "conditional" | "no" }[]; fits: boolean; template: string | null;
}
export interface Suggestions { task: Making; said: Goal[]; readOn: string; suggestions: Suggestion[] }
export interface OwnFlow { id: string; title: string; note: string; task: Task; createdAt: number; updatedAt: number; base: { title: string } | null; /** In how many places it differs from what it was made from. */ changed: number; missing: string[]; total: FlowView["total"]; steps: StepView[] }
export interface Difference { what: "added" | "removed" | "model" | "value" | "nodes"; kind: StageKind; pass?: number; key?: SettingKey; from?: Value; to?: Value; name?: string }
export interface SharedFlow { id: number; name: string; author: string; page: string; base: string; summary: string; downloads: number; updatedAt: string; file: "json" | "zip" | "other" }
export interface Built extends Seen { title: string; origin: Origin | null; task: Task }

const ROOT = "/api/comfyui/workflows";
const query = (values: Record<string, string>): string => new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();
export const flowApi = {
  suggest: (ask: { task: Task; request: string; goal: Goal | ""; recipe: string }, signal?: AbortSignal) => get<Suggestions>(`${ROOT}?${query({ ...ask, request: ask.request.slice(0, 600) })}`, signal),
  build: (body: ({ idea: string } | { steps: readonly (Start | Step)[]; title: string; task: Task }) & { params: Partial<Params>; recipe: string | null; language: string }, signal?: AbortSignal) => post<Built>(`${ROOT}/build`, body, signal),
  change: (body: { graph: Graph; change: Change; params: Partial<Params>; task: Task }, signal?: AbortSignal) => post<Seen & { diff: Diff }>(`${ROOT}/change`, body, signal),
  compare: (body: { before: Graph | string; after: Graph | string }, signal?: AbortSignal) => post<{ differences: Difference[] }>(`${ROOT}/compare`, body, signal),
  own: (signal?: AbortSignal) => get<{ workflows: OwnFlow[] }>(`${ROOT}/own`, signal),
  openOwn: (id: string, signal?: AbortSignal) => get<Built & { base: { title: string; graph: Graph } | null }>(`${ROOT}/own/${id}`, signal),
  save: (body: { id?: string; title: string; note?: string; task?: Task; graph: Graph; base?: { title: string; graph: Graph } | null }) => post<{ workflow: OwnFlow }>(`${ROOT}/own`, body),
  remove: (id: string) => del<unknown>(`${ROOT}/own/${id}`),
  shared: (fresh: boolean, signal?: AbortSignal) => get<{ flows: SharedFlow[]; hidden: number; at: number; live: boolean }>(`${ROOT}/shared${fresh ? "?fresh=1" : ""}`, signal),
};