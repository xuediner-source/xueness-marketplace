/**
 * The text model at work, as the page sees it. The service runs it and keeps what it says; here is only asking for it,
 * looking on, and putting a finished result where it belongs. Nothing in this file ends when a view goes away.
 */
import { useEffect, useReducer, useState } from "react";
import { del, get, post } from "@xueness/host";
import type { Edited, Plan, Status, Thought, ThoughtKind } from "./api";
import { refusalText } from "./api";
import { useTr, type Text } from "./i18n";

const ROOT = "/api/comfyui/thoughts";
export interface Turn { about: Text; startedAt: number; endedAt: number | null; thinking: string; answer: string }
interface Piece { at: number; about: Text; startedAt: number; endedAt: number | null; thinkingFrom: number; thinking: string; answerFrom: number; answer: string }
interface Followed { thought: Thought; turns: Piece[]; seen: string; ask: Record<string, unknown>; result?: unknown }
export interface Words { turns: Turn[]; seen: string; ask: Record<string, unknown>; result: unknown; ended: boolean }

/** What was read so far, so that opening it again shows it at once. */
const read = new Map<string, Words>();
const blank = (): Words => ({ turns: [], seen: "", ask: {}, result: null, ended: false });
/** Adds what is new. A piece that starts later than what is there would leave a hole, so it is left for the next look. */
export function join(words: Words, next: Followed): Words {
  const turns = words.turns.map((turn) => ({ ...turn }));
  for (const piece of next.turns) {
    const turn = turns[piece.at] ?? { about: piece.about, startedAt: piece.startedAt, endedAt: null, thinking: "", answer: "" };
    if (piece.thinkingFrom <= turn.thinking.length) turn.thinking = turn.thinking.slice(0, piece.thinkingFrom) + piece.thinking;
    if (piece.answerFrom <= turn.answer.length) turn.answer = turn.answer.slice(0, piece.answerFrom) + piece.answer;
    turn.endedAt = piece.endedAt; turns[piece.at] = turn;
  }
  return { turns, seen: next.seen, ask: next.ask, result: next.result ?? null, ended: next.thought.state !== "running" };
}
export const thoughtApi = {
  begin: (kind: ThoughtKind, slot: string, title: string, ask: Record<string, unknown>) => post<{ thought: { id: string; slot: string } }>(ROOT, { kind, slot, title, ask }),
  follow: (id: string, seen: string, wait: boolean, signal?: AbortSignal) => get<Followed>(`${ROOT}/${id}?seen=${seen}${wait ? "&wait=1" : ""}`, signal),
  stop: (id: string) => post<unknown>(`${ROOT}/${id}/stop`, {}),
  settle: (id: string) => post<unknown>(`${ROOT}/${id}/settle`, {}),
  forget: (id: string) => del<unknown>(`${ROOT}/${id}`),
};
export const thoughtPicture = (id: string): string => `${ROOT}/${id}/picture`;

/** The whole record of one that has ended. */
export async function wordsOf(id: string, signal?: AbortSignal): Promise<Words> {
  const known = read.get(id);
  if (known?.ended) return known;
  const words = join(known ?? blank(), await thoughtApi.follow(id, known?.seen ?? "", false, signal));
  read.set(id, words);
  return words;
}

/** What a place asked last; it may still run, and it may have been asked before this page was opened. */
export const thoughtIn = (status: Pick<Status, "thoughts">, slot: string): Thought | null => status.thoughts?.find((row) => row.slot === slot) ?? null;

/** The words of one of them while somebody looks; one request waits for the next piece as long as it runs. */
export function useWords(thought: Thought | null, looking: boolean): Words {
  const [, redraw] = useReducer((tick: number) => tick + 1, 0), id = thought?.id ?? null, state = thought?.state ?? null;
  useEffect(() => {
    if (!id || !looking || read.get(id)?.ended) return;
    const abort = new AbortController();
    void (async () => {
      for (let failures = 0; !abort.signal.aborted && failures < 5;) try {
        const known = read.get(id) ?? blank(), next = join(known, await thoughtApi.follow(id, known.seen, known.seen !== "", abort.signal));
        if (abort.signal.aborted) return;
        read.set(id, next); redraw(); failures = 0;
        if (next.ended) return;
      } catch { failures += 1; await new Promise((done) => setTimeout(done, 700 * failures)); }
    })();
    return () => abort.abort();
  }, [id, looking, state]);
  return (id && read.get(id)) || blank();
}

/** What came out of one, once it is done, together with what was asked. */
export function useOutcome<T>(thought: Thought | null): { id: string; result: T; ask: Record<string, unknown> } | null {
  const id = thought?.state === "done" ? thought.id : null, [found, setFound] = useState<{ id: string; result: T; ask: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    wordsOf(id, abort.signal).then((words) => { if (!abort.signal.aborted) setFound({ id, result: words.result as T, ask: words.ask }); }, () => undefined);
    return () => abort.abort();
  }, [id]);
  return id && found?.id === id ? found : null;
}

/** Asking from a button: what is on its way, what went wrong, and the way to stop it, whichever page is open meanwhile. */
export function useThinking(status: Pick<Status, "thoughts">, slot: string) {
  const { locale } = useTr(), [sending, setSending] = useState(false), [refused, setRefused] = useState<string | null>(null), thought = thoughtIn(status, slot), [quiet, setQuiet] = useState<string | null>(null);
  const failed = thought?.state === "failed" && thought.open && quiet !== thought.id ? thought.error : null;
  return {
    thought, busy: sending || thought?.state === "running", error: refused ?? (failed ? (locale === "en" ? failed.errorEn : failed.error) ?? failed.error ?? null : null), problems: failed?.problems ?? null,
    async start(kind: ThoughtKind, title: string, ask: Record<string, unknown>): Promise<string | null> {
      setSending(true); setRefused(null);
      try { return (await thoughtApi.begin(kind, slot, title, ask)).thought.id; }
      catch (cause) { setRefused(refusalText(cause, locale)); return null; }
      // The state that says it runs is a moment behind the answer.
      finally { setTimeout(() => setSending(false), 400); }
    },
    stop(): void { if (thought?.state === "running") void thoughtApi.stop(thought.id).catch(() => undefined); },
    clear(): void { setRefused(null); if (thought?.open) { setQuiet(thought.id); void thoughtApi.settle(thought.id).catch(() => undefined); } },
  };
}

export type PlanResult = { plan: Plan; jobs: string[] };
export type EditResult = Edited & { title?: string };

/**
 * The fields of an answer that is still being written: what stands in quotes after a name, as far as it goes. Shown
 * instead of raw JSON, so that a person sees a prompt grow and not brackets.
 */
export function fieldsIn(answer: string): { name: string; value: string; open: boolean }[] {
  const start = answer.indexOf("{"), out: { name: string; value: string; open: boolean }[] = [];
  if (start < 0) return out;
  const text = answer.slice(start + 1), quoted = (at: number): { value: string; next: number; open: boolean } => {
    let value = "";
    for (let index = at; index < text.length; index += 1) {
      const char = text[index]!;
      if (char === '"') return { value, next: index + 1, open: false };
      if (char !== "\\") { value += char; continue; }
      const after = text[index += 1];
      if (after === undefined) break;
      if (after === "u") { const code = text.slice(index + 1, index + 5); if (code.length < 4) break; value += String.fromCharCode(Number.parseInt(code, 16) || 0xfffd); index += 4; } else value += after === "n" ? "\n" : after === "t" ? " " : after === "r" ? "" : after;
    }
    return { value, next: text.length, open: true };
  };
  for (let at = 0, depth = 0; at < text.length;) {
    const char = text[at]!;
    if ("{[".includes(char)) { depth += 1; at += 1; continue; }
    if ("}]".includes(char)) { depth -= 1; at += 1; if (depth < 0) break; continue; }
    if (char !== '"') { at += 1; continue; }
    const name = quoted(at + 1);
    at = name.next;
    if (name.open || depth > 0) continue;
    const colon = /^\s*:\s*/u.exec(text.slice(at));
    if (!colon) continue;
    at += colon[0].length;
    if (text[at] === '"') { const value = quoted(at + 1); at = value.next; if (value.value.trim()) out.push({ name: name.value, value: value.value, open: value.open }); }
  }
  return out;
}