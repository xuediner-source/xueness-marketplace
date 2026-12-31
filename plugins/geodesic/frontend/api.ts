/** What the backend answers, and the calls the page makes. */
import { useCallback, useEffect, useRef, useState } from "react";
import { del, get, post } from "@xueness/host";

export type LineState = "running" | "done" | "failed" | "asking" | "refused" | "declined" | "skipped";
export type Phase = "trying" | "reading" | "thinking" | "acting" | "waiting" | "over";
export type Ending = "done" | "answered" | "asks" | "stopped" | "stuck" | "limit" | "failed";
export type Mode = "do" | "show";
export interface LogRow { id: number; at: number; kind: "line" | "say" | "answer" | "you" | "problem"; text: string; what?: string; state?: LineState; why?: string; detail?: string; turn: number }
export interface Question { id: number; line: string; why?: string; what: string; app: string; window: string; at: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Mark { verb: string; args: Record<string, unknown> & { onto?: Box } }
export interface Shot { window: { id: string; title: string; app: string }; dialog: boolean; /** The picture is of the whole screen. */ whole?: boolean; width: number; height: number; elements: number; picture: boolean; at: number }
export interface Run {
  request: string; mode: Mode; phase: Phase; turn: number; maxTurns: number; startedAt: number; log: LogRow[]; question: Question | null; outcome: { ending: Ending; text: string; line?: string; times?: number; refused?: boolean; missing?: boolean; circling?: boolean } | null; by: string | null; listening: boolean;
  marks: Mark[]; timing: { look: number; firstLine: number | null; reply: number | null; waited?: number; asked?: number }; screen: Shot | null;
}
export interface Model { providerId: string; model: string | null; name: string; source?: string; image: boolean | null }
export type Sight = "names" | "pixels" | "grid";
export interface Settings { model: { providerId: string; model: string | null } | null; pictures: "auto" | "on" | "off"; maxTurns: number; /** Everything on the screen, or only the window in front. */ scope?: "screen" | "window"; /** How long the model may think before each step. */ thinking?: "quick" | "model"; welcomed: boolean }
export interface Past { id: string; at: number; request: string; mode: Mode; ending: Ending; text: string; turns: number; seconds: number; by?: string }
export interface View { sight: { how: Sight; by: "person" | "test" | "known" | "blind" } | null; tested: { how: Sight; hits: number; at: number } | null; revision: number; settings: Settings; problem: { code: string; message: string } | null; platform: string; shortcut: string | null; canAsk: boolean; /** This app can show the whole screen. */ canSeeAll?: boolean; models: Model[]; model: Model | null; run: Run | null; past: Past[] }
export interface Win { id: string; title: string; app: string; focused: boolean }

const BASE = "/api/geodesic/";
export const api = {
  status: (signal?: AbortSignal) => get<View>(`${BASE}status`, signal),
  live: (revision: number, signal?: AbortSignal) => get<View>(`${BASE}live?rev=${revision}`, signal),
  windows: (signal?: AbortSignal) => get<{ windows: Win[] }>(`${BASE}windows`, signal),
  run: (text: string, mode: Mode, window: string | null) => post<View>(`${BASE}run`, { text, mode, ...(window ? { window } : {}) }),
  stop: () => post<View>(`${BASE}stop`, {}),
  answer: (id: number, yes: boolean) => post<View>(`${BASE}answer`, { id, yes }),
  listen: (on: boolean) => post<View>(`${BASE}listen`, { on }),
  /** Has the model in use point at five squares again. */
  sight: () => post<View>(`${BASE}sight`, {}),
  settings: (patch: Partial<Settings> & { sight?: Sight | null }) => post<View>(`${BASE}settings`, patch),
  dictate: () => post<View>(`${BASE}dictate`, {}),
  forget: () => del<View>(`${BASE}past`),
  picture: (shot: Shot) => `${BASE}picture?at=${shot.at}`,
};
/** What a refusal says, in the language of the page. */
export function said(error: unknown, english: boolean): string {
  const data = (error as { data?: { error?: unknown; errorEn?: unknown } } | null)?.data, text = english ? data?.errorEn ?? data?.error : data?.error;
  return typeof text === "string" && text ? text : error instanceof Error ? error.message : String(error);
}

/** The backend's state, kept current by a request that only answers when something changed. */
export function useView(english: boolean): { view: View | null; error: string | null; accept(view: View): void } {
  const [view, setView] = useState<View | null>(null), [error, setError] = useState<string | null>(null), revision = useRef(0), language = useRef(english);
  language.current = english;
  const accept = useCallback((next: View): void => { if (next.revision >= revision.current) { revision.current = next.revision; setView(next); } }, []);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      for (let quiet = 0, first = true; !abort.signal.aborted;) {
        try {
          const next = first ? await api.status(abort.signal) : await api.live(revision.current, abort.signal);
          if (abort.signal.aborted) return;
          // A restarted service counts from the beginning again.
          if (next.revision < revision.current) revision.current = 0;
          accept(next); setError(null); first = false; quiet = 0;
        } catch (cause) {
          if (abort.signal.aborted) return;
          setError(said(cause, language.current)); first = true; quiet += 1;
          await new Promise((done) => setTimeout(done, Math.min(8000, 800 * quiet)));
        }
      }
    })();
    return () => abort.abort();
  }, [accept]);
  return { view, error, accept };
}
