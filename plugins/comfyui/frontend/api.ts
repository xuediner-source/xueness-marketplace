/** What the backend answers, and the calls the panel makes. */
import { del, get, post } from "@xueness/host";
import type { Difference, FlowView } from "./flowApi";
import type { Text } from "./i18n";
import type { LoraUse } from "./loraApi";
import type { TrainNow } from "./trainApi";

export type Task = "t2i" | "edit" | "i2i" | "inpaint" | "upscale" | "t2v" | "i2v" | "vupscale" | "custom";
/** What a recipe can be for; an opened workflow is `custom`. */
export type Making = Exclude<Task, "custom">;
export type Fit = "good" | "slow" | "tight" | "unknown";
export type JobState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled" | "lost";
export interface Problem { code: string; text: Text; nodeId?: string; classType?: string; input?: string; value?: string; folder?: string; choices?: string[]; raw?: string; advice?: string[] }
export type Link = [string, number];
export interface GraphNode { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } }
export type Graph = Record<string, GraphNode>;
export interface Diff { added: string[]; removed: string[]; changed: { node: string; input: string }[] }
export interface Params {
  prompt: string; negative: string; width: number; height: number; steps: number; cfg: number; sampler: string; scheduler: string; seed: number; batch: number; denoise: number; shift: number;
  seconds: number; fps: number; scale: number; turbo: boolean; grow: number; checkpoint: string; loras: LoraUse[]; /** The first of `loras`. */ lora: string; loraStrength: number; images: string[]; mask: string; lastImage: string; video: string; encoderOnCpu: boolean;
}
export type ParamKey = keyof Params;
export type ParamSpec = { default: number; min: number; max: number; step: number } | { default: boolean } | { default: string; options?: string[] };
export const isNumberSpec = (spec: ParamSpec | undefined): spec is { default: number; min: number; max: number; step: number } => typeof spec?.default === "number";

export interface Output { filename: string; subfolder: string; type: string; media: "image" | "video" | "audio" | "other" }
export interface Progress { nodeId: string | null; classType: string | null; value: number; max: number; doneNodes: number; totalNodes: number; /** The stage it is at, by its most important node, and since when. */ stage: string | null; since: number }
export interface Pass { node: string; share: number; name: string | null }
/** One sampling and what it left to look at: a picture beside the result, or the result itself, and the steps there is a moment of. */
export interface Course extends Pass { look?: "result" | "picture"; frames: number[]; steps: number }
export interface Job {
  /** Its sampling stages, where there are several. `look`: jobs from before 1.3.0 kept what the first one drew. */
  passes?: Pass[]; look?: Output;
  course?: Course[]; /** Samplings taken over from an earlier run, because nothing about them had changed. */ cached?: string[]; /** Milliseconds of every stage. */ spent?: Record<string, number>;
  /** Drawn together with others from the same click. */ set?: string; /** One of several jobs that are one run. */ chain?: { id: string; at: number; of: number; freed?: number }; /** The text model that prepared it, and what it decided beside the words. */ wrote?: { thought: string; model: string; ms: number; did?: Difference[] };
  /** Another round for a picture that did not please: which one, what the person said, what was seen. */ round?: { number: number; wish: string; seen: string }; /** The person said that it pleases. */ pleased?: boolean;
  id: string; createdAt: number; startedAt: number | null; finishedAt: number | null; state: JobState; task: Task; recipe: string | null; title: string; request: string; params: Params | null; outputs: Output[];
  problem: Problem | null; from: string | null; source: "panel" | "chat"; favourite: boolean; engine: string | null; nodes: number; progress: Progress | null; /** How many of `passes` are behind it. */ passed?: number; previewAt: number | null; /** The sampling the preview comes from. */ previewOf?: string; position?: number;
}
export interface Part { job: Job; flow: FlowView | null }
/** A run drawn in parts with the memory cleared in between; there while it runs, or when it broke off between them. `rest`: the parts that are not queued yet. */
export interface Relay { id: string; state: "running" | "failed"; jobs: string[]; of: number; rest: FlowView[]; problem: Text | null }
export interface Download { id: string; name: string; folder: string; bytes: number; received: number; speed: number; state: "waiting" | "running" | "checking" | "done" | "failed" | "cancelled"; problem: { code: string; text: Text } | null; source: string; target: string }
export interface TextModel { providerId: string; model: string | null }
export interface Machine { gpu: string | null; vram: number | null; ram: number | null; shared: boolean; source: string; cpuOnly: boolean }
export interface Installation { root: string; kind: "managed" | "portable" | "desktop" | "folder"; name: string; version: string | null; startable: boolean; data: string }
export type Vendor = "nvidia" | "nvidia_legacy" | "amd" | "intel";
export interface Status {
  rev: number;
  engine: {
    state: "stopped" | "starting" | "running" | "stopping" | "failed"; own: boolean; url: string; connected: boolean; version: string | null; torch: string | null; python: string | null;
    device: { name: string; type: string; vramTotal: number; vramFree: number } | null; ramFree: number | null; problem: { code: string; text: Text; advice: string[] } | null; log: string[]; nodes: number | null; /** When its nodes and files were last read. */ read: number | null;
  };
  machine: Machine; installation: Installation | null; /** Still being looked for; some drives take long to answer. */ searching?: boolean; vendor: Vendor | null; canInstall: boolean; official: { desktop: string; guide: string; portable: string };
  settings: { installation: string | null; port: number; stopOnExit: boolean; extraArgs: string[]; textModel: TextModel | null; reviewPlan: boolean; welcomed: boolean; commercialOnly: boolean };
  textModels: (TextModel & { name: string; source?: string })[]; canThink: boolean; jobs: Job[]; total: number; /** A LoRA of the user's own that is being trained. */ training: TrainNow | null; relays: Relay[]; /** What everybody waits for on the graphics card, and local text models that would not make room. */ room: { doing: Text | null; stayed: string[] };
  downloads: Download[]; unpacking: { state: "idle" | "unpacking" | "done" | "failed"; problem: Text | null };
  /** What the text model was asked lately, the newest first; it belongs to the service, whichever page is open. */
  thoughts: Thought[]; /** This Xueness passes the text model's words on while they come. */ streams: boolean;
  pack: { id: string; state: "installing" | "done" | "failed"; log: string[]; error: { error: string; errorEn: string } | null } | null;
}

export interface Recipe {
  id: string; task: Making; family: string; title: Text; params: Partial<Record<ParamKey, ParamSpec>>; defaults: Params; multiple: number; pictures?: { min: number; max: number };
  takes: { mask: boolean; lastImage: boolean; video: boolean; checkpoint: boolean; lora: boolean }; fit: Fit; files: string[]; missing: string[]; bytes: number; missingBytes: number; ready: boolean;
  parts: Record<string, string[]>; /** The files in use, or that would be. */ uses: string[]; gated: boolean; /** GB. */ needs: { whole: number; least: number; ram: number; main: number; text: number; work: number };
  /** Only good for comparing. */ effort: number; /** What a run took here. */ seconds: number | null; quality: { elo: number; basis: "board" | "derived"; from: Text } | null; lacks: string[]; minComfy: string; template: string | null;
  /** Families that draw with the same model file; a LoRA for one of them works here too. */ kin: string[]; /** It can go on from a picture, as a second sampling. */ redraws: boolean;
}
export interface Advice { task: Making; best: string | null; fast: string | null; strong: string | null; more: string[]; beyond: string[] }
export interface Family { id: string; name: string; maker: string; kind: "image" | "video"; summary: Text; licence: { name: string; url: string; commercial: "yes" | "conditional" | "no"; note: Text; excluded?: Text }; released: string; /** The day the studio took it in by itself. */ learned?: string }
export interface ModelFile { id: string; folder: string; name: string; repo: string; url: string; bytes: number; sha256: string; there: boolean; gated?: boolean; /** The family whose licence has to be read first. */ limited: string | null }
export interface Models { machine: Machine; best: Partial<Record<Task, string>>; advice: Record<Making, Advice>; catalogue: { generatedAt: string; comfyui: string; boards: Record<"t2i" | "edit" | "t2v" | "i2v" | "readOn", string>; models: number; files: number }; families: Family[]; recipes: Recipe[]; free: number | null; place: string | null; files: Record<string, ModelFile>; checkpoints: string[]; loras: string[]; /** The vision model in ComfyUI's folder, and the file to get where there is none. */ eyes: { here: string | null; get: string } }
export interface Field { node: string; input: string; kind: string; title: string; value: unknown; min?: number; max?: number; step?: number; multiline?: boolean }
/** `recipe` is null when the workflow was the user's own; `workflow` names one of several stages. */
export interface Plan { flow: FlowView; workflow: { id: string; title: Text } | null; recipe: string | null; task: Task; params: Params; title: string; camera: string; motion: string; note: string; graph: Graph; problems: Problem[]; missing: string[]; changes: { summary: string; diff: Diff } | null; /** What the text model chose beside the words. */ decided: Difference[]; /** What it saw in the last picture, for another round. */ seen?: string }
export interface ModelHint { name: string; folder: string; url: string }
/** A graph together with everything read from it. `checked`: ComfyUI was there to check it. */
export interface Seen { graph: Graph; flow: FlowView; problems: Problem[]; fields: Field[]; checked: boolean; download: ModelHint[] }
export interface Opened extends Seen { title: string; notes: string[]; models: ModelHint[] }
export interface Edited extends Seen { summary: string; diff: Diff }
export type ThoughtKind = "plan" | "edit" | "repair" | "reverse" | "review" | "caption";
export interface Thought { id: string; kind: ThoughtKind; /** The place that asked. */ slot: string; title: string; state: "running" | "done" | "failed" | "stopped"; startedAt: number; endedAt: number | null; model: string; /** Its result was not used or put away yet. */ open: boolean; turns: number; about: Text | null; picture: boolean; error: { error?: string; errorEn?: string; code?: string; problems?: Problem[] } | null }
export interface LookedUp { name: string; folder: string; url: string; bytes: number; licence: string; repo: string; gated: boolean; there: boolean; /** Its repository does not have it any more. */ gone: boolean; limited: string | null }
/** A model or workflow that came out lately; `recipe` once it is one of the studio's. */
export interface Arrival { name: string; title: string; description: string; task: Making; models: string[]; date: string; size: number; minComfy: string; recipe: string | null; old: boolean }
export interface Template { name: string; title: string; description: string; task: Task; group: string; models: string[]; tags: string[]; size: number; minComfy: string; date: string; usage: number; customNodes: string[]; takesPicture: boolean; /** Only in the library online. */ online?: boolean; /** Wants a newer ComfyUI than the one here. */ old?: boolean }
export interface Pack { id: string; name: string; author: string; description: string; repository: string; licence: string; version: string; downloads: number; stars: number; packages: string[]; flagged: boolean; nodes: string[]; there: boolean }
export interface InputSpec { name: string; type: string; required: boolean; options?: (string | number | boolean)[]; default?: unknown; min?: number; max?: number; step?: number; multiline?: boolean; tooltip?: string; upload?: string; connectOnly?: boolean; viewOnly?: boolean; dynamic?: { key: string; inputs: InputSpec[] }[]; grows?: { names: string[] | null; prefix: string; min: number; max: number; type: string } }
export interface NodeSpec { name: string; title: string; description: string; category: string; inputs: InputSpec[]; outputs: { type: string; name: string }[]; output: boolean; module: string; paid: boolean }
export interface Offer { vendor: Vendor; version: string; name: string; url: string; bytes: number; need: number; free: number | null; folder: string }

const ROOT = "/api/comfyui";
/** Every refusal has both languages and a code; the host's error object keeps the whole answer in `payload`. */
export interface Refusal extends Error { code?: string; payload?: { error?: string; errorEn?: string; problems?: Problem[]; family?: string; site?: "civitai" | "huggingface" } }
export const refusalText = (cause: unknown, locale: "zh" | "en"): string => {
  const error = cause as Refusal;
  return locale === "en" && error.payload?.errorEn ? error.payload.errorEn : error instanceof Error ? error.message : String(cause);
};

type Signal = AbortSignal | undefined;
const query = (values: Record<string, string | number | undefined>): string => { const text = new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value === undefined || value === "" ? [] : [[key, String(value)]])).toString(); return text ? `?${text}` : ""; };
export const api = {
  status: (signal?: Signal) => get<Status>(`${ROOT}/status`, signal),
  live: (rev: number, signal?: Signal) => get<Status>(`${ROOT}/live?rev=${rev}`, signal),
  settings: (patch: Partial<Status["settings"]>) => post<Status>(`${ROOT}/settings`, patch),
  installations: () => get<{ installations: Installation[]; chosen: string | null }>(`${ROOT}/installations`),
  engine: (action: "start" | "stop" | "look" | "refresh" | "free") => post<Status>(`${ROOT}/engine/${action}`, {}),
  choose: (folder: string) => post<{ installation: Installation }>(`${ROOT}/engine/choose`, { folder }),
  offer: (vendor: Vendor) => get<{ offer: Offer }>(`${ROOT}/engine/offer?vendor=${vendor}`),
  install: (vendor: Vendor) => post<{ started: number }>(`${ROOT}/engine/install`, { vendor, confirmed: true }),
  models: (fresh = false, signal?: Signal) => get<Models>(`${ROOT}/models${fresh ? "?fresh=1" : ""}`, signal),
  lookup: (hints: ModelHint[]) => post<{ files: LookedUp[] }>(`${ROOT}/models/lookup`, { hints }),
  download: (body: { files?: string[]; hints?: ModelHint[]; accepted?: boolean }) => post<{ started: number }>(`${ROOT}/downloads`, { ...body, confirmed: true }),
  stopDownload: (id: string) => post<unknown>(`${ROOT}/downloads/${id}/cancel`, {}),
  clearDownload: (id: string) => del<unknown>(`${ROOT}/downloads/${id}`),
  templates: (q: string, task: string, language: string, signal?: Signal) => get<{ total: number; at: number | null; live: boolean; templates: Template[] }>(`${ROOT}/templates${query({ q, task, language })}`, signal),
  arrivals: (language: string, fresh = false, signal?: Signal) => get<{ arrivals: Arrival[]; at: number | null; live: boolean }>(`${ROOT}/community${query({ language, fresh: fresh ? 1 : undefined })}`, signal),
  adopt: (name: string) => post<{ recipe: string; family: string; task: Making }>(`${ROOT}/community/adopt`, { name }),
  forget: (recipe: string) => post<unknown>(`${ROOT}/community/forget`, { recipe }),
  openTemplate: (name: string) => post<Opened>(`${ROOT}/templates/open`, { name }),
  open: (workflow: unknown, title: string) => post<Opened>(`${ROOT}/open`, { workflow, title }),
  packs: (nodes: string[]) => post<{ packs: Pack[]; unknown: string[]; installable: boolean }>(`${ROOT}/packs/find`, { nodes }),
  installPack: (id: string, version: string) => post<unknown>(`${ROOT}/packs/install`, { id, version, confirmed: true }),
  /** `draft`: only to look at, with whatever is still missing left open. */
  preview: (body: { recipe?: string; params?: Partial<Params>; graph?: Graph; draft?: boolean }, signal?: Signal) => post<Seen & { missing: string[] }>(`${ROOT}/preview`, body, signal),
  nodes: (q: string, signal?: Signal) => get<{ nodes: NodeSpec[] }>(`${ROOT}/nodes${query({ q })}`, signal),
  submit: (body: { words?: { prompt?: string; negative?: string; images?: string[]; video?: string; fresh?: boolean }; recipe?: string | null; params?: Partial<Params>; graph?: Graph; task?: Task; title?: string; request?: string; from?: string | null; runs?: number; /** The plan it was made from. */ thought?: string; /** Clears the memory between two samplings. */ clear?: boolean }) => post<{ jobs: Job[] }>(`${ROOT}/jobs`, body),
  jobs: (filter: { q?: string; task?: string; favourite?: string; offset?: number }, signal?: Signal) => get<{ total: number; jobs: Job[] }>(`${ROOT}/jobs${query(filter)}`, signal),
  /** `run`: every job that belongs to the same run, with the stages of each. */
  job: (id: string, signal?: Signal) => get<{ job: Job & { graph: Graph }; run: Part[] }>(`${ROOT}/jobs/${id}`, signal),
  cancel: (id: string) => post<unknown>(`${ROOT}/jobs/${id}/cancel`, {}),
  cancelAll: () => post<unknown>(`${ROOT}/jobs/cancel-all`, {}),
  again: (id: string, how: { newSeed?: boolean; lighter?: boolean }) => post<{ jobs: Job[] }>(`${ROOT}/jobs/${id}/again`, how),
  keep: (id: string, patch: { favourite?: boolean; title?: string; pleased?: boolean }) => post<{ job: Job }>(`${ROOT}/jobs/${id}/keep`, patch),
  remove: (id: string) => del<unknown>(`${ROOT}/jobs/${id}`),
  use: (id: string, index: number) => post<{ name: string; media: string }>(`${ROOT}/jobs/${id}/outputs/${index}/use`, {}),
  /** The picture an earlier sampling left, as a source. */
  useLook: (id: string, pass: number) => post<{ name: string; media: string }>(`${ROOT}/jobs/${id}/looks/${pass}/use`, {}),
};
/** What a sampling left, or how it looked at one of its steps. */
export const lookUrl = (job: string, pass: number, step?: number): string => `${ROOT}/jobs/${job}/looks/${pass}${step === undefined ? "" : `/${step}`}`;
export const outputUrl = (job: string, index: number): string => `${ROOT}/jobs/${job}/outputs/${index}`;
export const previewUrl = (job: Job): string => `${ROOT}/jobs/${job.id}/preview?at=${job.previewAt ?? 0}`;
export const inputUrl = (name: string): string => `${ROOT}/input?name=${encodeURIComponent(name)}`;

const PIECE = 675_000;
export const upload = (file: Blob, signal?: AbortSignal): Promise<{ name: string; media: "image" | "video" }> => inPieces(`${ROOT}/uploads`, file, {}, signal);
/** Send a file in pieces, because one request may carry a megabyte. The answer is the one to the last piece. */
export async function inPieces<T>(path: string, file: Blob, more: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const bytes = new Uint8Array(await file.arrayBuffer()), total = Math.max(1, Math.ceil(bytes.length / PIECE)), id = crypto.randomUUID();
  let last: T | null = null;
  for (let index = 0; index < total; index += 1) {
    const piece = bytes.subarray(index * PIECE, (index + 1) * PIECE);
    let text = "";
    for (let at = 0; at < piece.length; at += 32_768) text += String.fromCharCode(...piece.subarray(at, at + 32_768));
    last = await post<T>(path, { id, index, total, data: btoa(text), ...more }, signal);
  }
  return last!;
}
