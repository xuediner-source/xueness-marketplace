/**
 * The requests magpie is working on, as photons in the prism: magpie's own page lets a magpie carry each request out and
 * the answer home; here a photon goes in white, takes the colour of its provider's line, waits at the end of it while the
 * provider answers, and comes back. Nothing is made up: every photon is a request that `GET /flights` names.
 */
import { useEffect, useState } from "react";
import { getFlights, type Flight, type Model } from "./api";
import { branchKey, REST, type Branch } from "./dispersion";

export type Photon = {
  id: string;
  /** The line it takes; null while magpie has not chosen a provider: it then waits in the glass. */
  key: string | null;
  state: "out" | "there" | "back";
  /** Where its way begins: at Xueness, or in the glass when the provider was chosen later. */
  from: "start" | "glass";
  /** When this state began (ms). */
  at: number;
  /** Its place among those waiting on the same line. */
  slot: number;
};
/** One way, there or back. The style sheet runs it in the same time. */
export const FLY_MS = 1150;
const EVERY_MS = 1000, MOST = 24;

/** Which line a request takes. Models are named `provider/model`, the way magpie counts them. */
export function lineOf(flight: Pick<Flight, "model" | "provider">, models: readonly Model[], branches: readonly Branch[]): string | null {
  const model = flight.model?.toLowerCase() ?? "", provider = flight.provider?.toLowerCase() ?? "";
  if (!provider) return null;
  const owner = models.find((item) => { const id = item.id.toLowerCase(); return !item.group && (id === `${provider}/${model}` || id === model && id.startsWith(`${provider}/`)); })
    ?? models.find((item) => !item.group && (item.id.toLowerCase().startsWith(`${provider}/`) || item.provider?.trim().toLowerCase() === provider));
  const key = owner ? branchKey(owner) : null;
  return key && branches.some((branch) => branch.key === key) ? key : branches.some((branch) => branch.key === REST) ? REST : null;
}

/** The photons after one more look at what magpie is working on. */
export function nextPhotons(now: readonly Photon[], flights: readonly Flight[], line: (flight: Flight) => string | null, at: number): Photon[] {
  const open = new Map(flights.map((flight) => [flight.id, flight])), known = new Set(now.map((photon) => photon.id)), next: Photon[] = [];
  for (const photon of now) {
    const flight = open.get(photon.id), arrived = at - photon.at >= FLY_MS;
    if (photon.state === "back") { if (!arrived) next.push(photon); continue; }
    if (!flight) { next.push({ ...photon, state: "back", at }); continue; }
    const key = line(flight);
    if (photon.key === null && key !== null) next.push({ ...photon, key, state: "out", from: "glass", at });
    else next.push(photon.state === "out" && arrived ? { ...photon, state: "there" } : photon);
  }
  // One that has been under way for a while is not shown starting again.
  for (const flight of flights) if (!known.has(flight.id) && next.length < MOST) next.push({ id: flight.id, key: line(flight), state: flight.ms > 2 * FLY_MS + EVERY_MS ? "there" : "out", from: "start", at, slot: 0 });
  const taken = new Map<string | null, Set<number>>();
  for (const photon of next) if (known.has(photon.id)) { const slots = taken.get(photon.key) ?? new Set(); slots.add(photon.slot); taken.set(photon.key, slots); }
  return next.map((photon) => {
    if (known.has(photon.id)) return photon;
    const slots = taken.get(photon.key) ?? new Set<number>(); let slot = 0; while (slots.has(slot)) slot += 1;
    slots.add(slot); taken.set(photon.key, slots); return { ...photon, slot };
  });
}

/** Looks once a second while magpie runs and the panel is in sight. A magpie that cannot say it leaves the prism still. */
export function useFlights(run: string | null, models: readonly Model[] | null, branches: readonly Branch[]): { photons: readonly Photon[]; open: number } {
  const [photons, setPhotons] = useState<{ list: Photon[]; open: number }>({ list: [], open: 0 });
  useEffect(() => {
    if (run === null || !models) { setPhotons({ list: [], open: 0 }); return; }
    const request = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined, failed = 0;
    const look = async () => {
      if (!document.hidden) try {
        const answer = await getFlights(request.signal);
        if (request.signal.aborted) return;
        failed = 0;
        if (!answer.supported) return;
        setPhotons((now) => { const list = nextPhotons(now.list, answer.flights, (flight) => lineOf(flight, models, branches), Date.now()); return list.length || now.list.length || now.open !== answer.flights.length ? { list, open: answer.flights.length } : now; });
      } catch { if (request.signal.aborted) return; failed += 1; if (failed >= 5) { setPhotons({ list: [], open: 0 }); return; } }
      timer = setTimeout(() => void look(), EVERY_MS);
    };
    void look();
    return () => { request.abort(); clearTimeout(timer); };
  }, [run, models, branches]);
  return { photons: photons.list, open: photons.open };
}
