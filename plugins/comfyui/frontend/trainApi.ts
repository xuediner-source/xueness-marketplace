/** Training a LoRA of one's own: what the backend answers and how the panel asks. */
import { del, get, post } from "@xueness/host";
import { inPieces, type JobState, type ModelHint } from "./api";
import type { EyesChoice } from "./Eyes";
import type { Text } from "./i18n";
import type { LoraRecord } from "./loraApi";

export type Purpose = "subject" | "style" | "concept";
export type Way = "toolkit" | "comfyui";
export type RunState = "sending" | "queued" | "running" | "done" | "stopped" | "failed";
export interface TrainPicture { id: string; name: string; width: number; height: number; caption: string; by: "none" | "model" | "user"; marked: boolean; refused: boolean }
export interface Save { step: number; bytes: number; /** Once it is on the rack. */ file: string | null }
export interface Trial { prompt: string; jobs: { step: number | null; job: string; state: JobState; drawn: boolean }[] }
export interface TrainRun {
  way: Way; state: RunState; /** Set up at ai-toolkit, waiting for the user to start it there. */ held: boolean; step: number; steps: number; info: string; speed: string; base: string; /** The trainer has not answered lately. */ silent: boolean;
  startedAt: number; finishedAt: number | null; problem: Text | null; saves: Save[]; trial: Trial | null; /** Its page at ai-toolkit, and the one to look it over first. */ url: string | null; page: string | null;
}
export interface TrainSet { id: string; name: string; purpose: Purpose; target: string; model: string; checkpoint: string; trigger: string; steps: number | null; pictures: TrainPicture[]; consent: { at: number; version: string } | null; count: number; run: TrainRun | null }
export interface TrainFinding { code: string; level: "stop" | "care" | "fine"; text: Text; pictures?: string[] }
export interface WayFacts { way: Way; arch: string; name: string; base: string; gate: string | null; needs: ModelHint[]; not: Text | null; proven: boolean; short: boolean; tight: boolean }
export interface Toolkit { state: "ready" | "away" | "other" | "locked" | "old"; url: string; port: number; page: string; models: number; account: boolean }
interface Numbers { steps: number; views: number; every: number }
export interface TrainDetail {
  set: TrainSet; findings: TrainFinding[]; ways: WayFacts[]; toolkit: Toolkit; /** The plain folder any trainer can read. */ folder: string; consent: { version: string; points: Text[] }; tagged: boolean;
  plan: { toolkit: Numbers; comfyui: Numbers & { size: { width: number; height: number } } };
}
export interface TrainCard { id: string; name: string; purpose: Purpose; target: string; model: string; pictures: number; cover: string | null; updatedAt: number; run: TrainRun | null }
export interface TrainTarget { id: string; name: string; /** Its files are here. */ ready: boolean; /** The studio can draw with it. */ drawn: boolean; checkpoint: boolean; ways: WayFacts[] }
/** What the header says while something is being trained. */
export interface TrainNow { id: string; name: string; state: RunState; way: Way; step: number; steps: number; held: boolean }

const ROOT = "/api/comfyui/training", at = (id: string, more = ""): string => `${ROOT}/${id}${more}`;
export const trainApi = {
  list: (signal?: AbortSignal) => get<{ sets: TrainCard[] }>(ROOT, signal),
  create: (input: { name: string; purpose: Purpose; target: string }) => post<{ id: string }>(ROOT, input),
  targets: (fresh = false, signal?: AbortSignal) => get<{ targets: TrainTarget[]; toolkit: Toolkit }>(`${ROOT}/targets${fresh ? "?fresh=1" : ""}`, signal),
  port: (port: number) => post<{ targets: TrainTarget[]; toolkit: Toolkit }>(`${ROOT}/trainer`, { port }),
  detail: (id: string, signal?: AbortSignal) => get<TrainDetail>(at(id), signal),
  change: (id: string, patch: Partial<Pick<TrainSet, "name" | "purpose" | "target" | "checkpoint" | "trigger" | "steps">> & { consent?: boolean }) => post<TrainDetail>(at(id), patch),
  remove: (id: string) => del<unknown>(at(id)),
  add: (id: string, file: Blob, facts: { name: string; width: number; height: number; hash: string; sharp: number; caption: string }, signal?: AbortSignal) => inPieces<{ picture: TrainPicture }>(at(id, "/pictures"), file, { facts }, signal),
  describe: (id: string, picture: string, caption: string) => post<{ picture: TrainPicture }>(at(id, `/pictures/${picture}`), { caption }),
  drop: (id: string, picture: string) => del<unknown>(at(id, `/pictures/${picture}`)),
  /** `over`: also where the user wrote something. */
  caption: (id: string, picture: string, ask: { picture: { mime: string; data: string }; over: boolean } & EyesChoice, signal?: AbortSignal) => post<{ picture: TrainPicture; model: string }>(at(id, `/pictures/${picture}/caption`), ask, signal),
  start: (id: string, ask: { way: Way; arch?: string; review?: boolean }) => post<TrainDetail>(at(id, "/start"), ask),
  stop: (id: string) => post<TrainDetail>(at(id, "/stop"), {}),
  compare: (id: string, prompt: string) => post<TrainDetail>(at(id, "/compare"), { prompt }),
  use: (id: string, step: number) => post<{ record: LoraRecord }>(at(id, "/use"), { step }),
};
export const trainPictureUrl = (id: string, picture: string): string => at(id, `/pictures/${picture}`);
export const resting = (run: TrainRun | null): boolean => run === null || ["done", "stopped", "failed"].includes(run.state);
