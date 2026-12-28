/** Captions for a whole collection, one picture after the other. It goes on while another page of the studio is open. */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { EyesChoice } from "./Eyes";
import { shrink } from "./pictureFacts";
import { thoughtApi } from "./thoughts";
import { trainPictureUrl, type TrainPicture } from "./trainApi";

export interface Round { set: string; at: number; of: number; running: boolean; cause: unknown }
const rounds = new Map<string, Round>(), stops = new Map<string, AbortController>(), listeners = new Set<() => void>();
const tell = (round: Round): void => { rounds.set(round.set, round); for (const listener of listeners) listener(); };
/** Where the text model works for a collection. */
export const captionSlot = (set: string): string => `caption:${set}`;

/** One picture: asked for, then waited for. What went wrong is thrown with the words of the service. */
async function one(set: string, picture: TrainPicture, over: boolean, choice: EyesChoice, signal: AbortSignal): Promise<void> {
  const response = await fetch(trainPictureUrl(set, picture.id), { signal, credentials: "same-origin" }), small = await shrink(await response.blob());
  signal.throwIfAborted();
  const { thought: { id } } = await thoughtApi.begin("caption", captionSlot(set), picture.name || picture.id, { set, item: picture.id, picture: { mime: small.mime, data: small.data }, over, ...choice });
  const stop = (): void => { void thoughtApi.stop(id).catch(() => undefined); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    for (let seen = "";;) {
      const now = await thoughtApi.follow(id, seen, true, signal);
      seen = now.seen;
      if (now.thought.state === "running") continue;
      void thoughtApi.settle(id).catch(() => undefined);
      if (now.thought.state === "failed") throw Object.assign(new Error(now.thought.error?.error ?? ""), { payload: now.thought.error, code: now.thought.error?.code });
      return;
    }
  } finally { signal.removeEventListener("abort", stop); }
}

export async function writeCaptions(set: string, pictures: readonly TrainPicture[], over: boolean, choice: EyesChoice): Promise<void> {
  if (rounds.get(set)?.running || !pictures.length) return;
  const abort = new AbortController(), round = (patch: Partial<Round>): void => tell({ ...rounds.get(set)!, ...patch });
  stops.set(set, abort); tell({ set, at: 0, of: pictures.length, running: true, cause: null });
  try {
    for (const [index, picture] of pictures.entries()) { await one(set, picture, over, choice, abort.signal); round({ at: index + 1 }); }
    round({ running: false });
  } catch (cause) { round({ running: false, cause: abort.signal.aborted ? null : cause }); }
}
export const stopCaptions = (set: string): void => stops.get(set)?.abort();
export const clearCaptions = (set: string): void => { const round = rounds.get(set); if (round) tell({ ...round, cause: null }); };

/** The round of a collection. `onEach` runs whenever another picture has its words. */
export function useCaptions(set: string, onEach: () => void): Round | null {
  const round = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => rounds.get(set) ?? null), each = useRef(onEach);
  each.current = onEach;
  useEffect(() => { if (round && round.at > 0) each.current(); }, [round?.at, round?.running]); // eslint-disable-line react-hooks/exhaustive-deps -- only its steps count
  return round;
}
