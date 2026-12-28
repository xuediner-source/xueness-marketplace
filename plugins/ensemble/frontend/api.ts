/** What the backend answers, and the calls the page makes. */
import { useSyncExternalStore } from "react";
import { del, get, post } from "@xueness/host";

export type Area = "files" | "commands" | "web" | "browser" | "computer" | "connectors" | "helpers";
export type Right = "free" | "ask" | "never";
export type Rights = Record<Area, Right>;
export interface Look { field: number; line: number }
export interface Choice { providerId: string; model: string | null }
export interface Skill { slug: string; title: string; summary: string; instructions: string }
export interface Bot { id: string; name: string; summary: string; instructions: string; look: Look; model: Choice | null; folder: string | null; skills: Skill[]; rights: Rights; geodesic: boolean; servers: string[] | null; main: string | null; last: { text: string; at: number } | null; paused: boolean; createdAt: number; updatedAt: number; memories: number }
export type RunState = "running" | "done" | "quiet" | "waiting" | "failed" | "stopped" | "skipped" | "missed";
export interface RoutineRun { id: string; at: number; endedAt: number | null; talk: string | null; state: RunState; text: string; byHand: boolean }
export interface Routine { id: string; botId: string; title: string; instruction: string; cron: string; timeZone: string; enabled: boolean; keep: "same" | "new"; quiet: boolean; talk: string | null; nextAt: number | null; failures: number; runs: RoutineRun[]; createdBy: "person" | "bot"; createdAt: number; running: boolean }
export interface Talk { id: string; title: string; status: string; updatedAt: string; botId: string; routineId: string | null; from: string | null; running: boolean }
export interface Waiting { talk: string; kind: "approval" | "question" | "screen"; callId: string; tool: string; permission: string; subject: string; canRemember: boolean; live: boolean; botId: string; title: string }
export interface Memory { id: string; text: string; kind: "job" | "person" | "state"; pinned: boolean; createdAt: number; updatedAt: number; talk: string | null; by: "bot" | "person" }
export interface Happening { id: string; at: number; botId: string; kind: "made" | "answered" | "routine" | "routine-off" | "remembered" | "let-go" | "asked" | "screen" | "changed"; text: string; talk: string | null; state?: RunState }
export interface Model extends Choice { name: string; source?: string }
/** Something that could not be read when Xueness started, and where it is kept as it was. */
export interface Lost { id: string; kind: "file" | "bots" | "routines" | "talks" | "memories"; count: number; file: string; saved: boolean; at: number }
/** A conversation whose file is gone or damaged. */
export interface Broken { id: string; why: "gone" | "damaged"; botId: string; at: number }
export interface View { lost: Lost[]; broken: Broken[]; /** Geodesic is on, so a bot can be allowed to use it. */ geodesic: boolean; revision: number; canRun: boolean; bots: Bot[]; routines: Routine[]; talks: Talk[]; waiting: Waiting[]; events: Happening[]; models: Model[]; servers: { id: string; name: string }[]; folders: string[]; timeZone: string }
export interface TemplateSkill extends Skill { titleEn: string; summaryEn: string }
export interface Template { id: string; name: string; nameEn: string; summary: string; summaryEn: string; needs: string; needsEn: string; examples: string[]; examplesEn: string[]; instructions: string; skills: TemplateSkill[]; rights?: Partial<Rights>; look: Look }
export type BotPatch = Partial<Pick<Bot, "name" | "summary" | "instructions" | "look" | "model" | "folder" | "skills" | "rights" | "geodesic" | "servers" | "paused">>;
export type RoutinePatch = Partial<Pick<Routine, "id" | "botId" | "title" | "instruction" | "cron" | "timeZone" | "enabled" | "keep" | "quiet">>;

const BASE = "/api/ensemble/";
export const api = {
  status: (signal?: AbortSignal) => get<View>(`${BASE}status`, signal),
  live: (revision: number, signal?: AbortSignal) => get<View>(`${BASE}live?rev=${revision}`, signal),
  templates: () => get<{ templates: Template[] }>(`${BASE}templates`),
  add: (bot: BotPatch) => post<{ id: string }>(`${BASE}bots`, bot),
  change: (id: string, patch: BotPatch) => post<{ id: string }>(`${BASE}bots/${id}`, patch),
  remove: (id: string) => del<object>(`${BASE}bots/${id}`),
  talk: (id: string, text: string) => post<{ id: string; model: Choice | null }>(`${BASE}bots/${id}/talk`, { text }),
  memory: (id: string) => get<{ memories: Memory[] }>(`${BASE}bots/${id}/memory`),
  remember: (id: string, memory: Partial<Memory>) => post<{ memories: Memory[] }>(`${BASE}bots/${id}/memory`, memory),
  forget: (id: string, memory: string) => del<{ memories: Memory[] }>(`${BASE}bots/${id}/memory/${memory}`),
  routine: (patch: RoutinePatch) => post<{ id: string }>(`${BASE}routines`, patch),
  dropRoutine: (id: string) => del<object>(`${BASE}routines/${id}`),
  runNow: (id: string) => post<object>(`${BASE}routines/${id}/run`, {}),
  choose: (talk: string) => post<object>(`${BASE}talks/${talk}/main`, {}),
  stop: (talk: string) => post<object>(`${BASE}talks/${talk}/stop`, {}),
  dropTalk: (talk: string) => del<object>(`${BASE}talks/${talk}`),
  sawLost: () => del<object>(`${BASE}lost`),
  /** The conversation's own approval; when nothing waits for it any more, the conversation is picked up again from there. */
  async answer(row: Waiting, yes: boolean, always = false): Promise<void> {
    if (row.kind === "screen") { await post<object>(`${BASE}talks/${row.talk}/screen`, { question: Number(row.callId), yes }); return; }
    const reply = await post<{ resumed?: boolean }>(`/api/sessions/${row.talk}/approvals`, { tool_call_id: row.callId, kind: row.permission, decision: yes ? "approve" : "reject", ...(yes && always ? { scope: "project" } : {}) });
    if (!reply.resumed) await post<object>(`${BASE}talks/${row.talk}/resume`, {});
  },
};
/** What a refusal says, in the language of the page. */
export function said(error: unknown, english: boolean): string {
  const data = (error as { data?: { error?: unknown; errorEn?: unknown } } | null)?.data, text = english ? data?.errorEn ?? data?.error : data?.error;
  return typeof text === "string" && text ? text : error instanceof Error ? error.message : String(error);
}

/**
 * The backend's state, kept current by a request that only answers when something changed. The sidebar, a conversation and
 * the page all show it, so there is one such request for all of them, and none when nobody looks.
 */
interface Held { view: View | null; error: unknown }
let held: Held = { view: null, error: null }, reading: AbortController | null = null, linger: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const hold = (next: Partial<Held>): void => { held = { ...held, ...next }; for (const tell of listeners) tell(); };
const accept = (next: View): void => { if (!held.view || next.revision >= held.view.revision) hold({ view: next, error: null }); };
async function read(signal: AbortSignal): Promise<void> {
  for (let quiet = 0, first = true; !signal.aborted;) {
    try {
      const next = first || !held.view ? await api.status(signal) : await api.live(held.view.revision, signal);
      if (signal.aborted) return;
      // A restarted service counts from the beginning again.
      if (held.view && next.revision < held.view.revision) held = { ...held, view: null };
      accept(next); first = false; quiet = 0;
    } catch (error) {
      if (signal.aborted) return;
      hold({ error }); first = true; quiet += 1;
      await new Promise((done) => setTimeout(done, Math.min(8000, 800 * quiet)));
    }
  }
}
function subscribe(tell: () => void): () => void {
  listeners.add(tell); clearTimeout(linger);
  if (!reading) { reading = new AbortController(); void read(reading.signal); }
  // Going from one part of the page to another does not start over.
  return () => { listeners.delete(tell); if (!listeners.size) linger = setTimeout(() => { reading?.abort(); reading = null; }, 1500); };
}
const refresh = async (): Promise<void> => { accept(await api.status()); };
export function useView(english: boolean): { view: View | null; error: string | null; refresh(): Promise<void> } {
  const now = useSyncExternalStore(subscribe, () => held, () => held);
  return { view: now.view, error: now.error ? said(now.error, english) : null, refresh };
}
