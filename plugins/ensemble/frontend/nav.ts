/** Where Ensemble's page is. The sidebar and a conversation lead there too, so it lives outside the page. */
import { useSyncExternalStore } from "react";
import type { Template } from "./api";

export type Tab = "talks" | "routines" | "memory" | "skills" | "rights" | "self";
export type Place = { at: "all" } | { at: "bot"; id: string; tab: Tab } | { at: "choose" } | { at: "new"; template: Template | null };
let place: Place = { at: "all" };
const listeners = new Set<() => void>();
export function goTo(next: Place): void { place = next; for (const tell of listeners) tell(); }
const subscribe = (tell: () => void): (() => void) => { listeners.add(tell); return () => listeners.delete(tell); };
export const usePlace = (): Place => useSyncExternalStore(subscribe, () => place, () => place);
