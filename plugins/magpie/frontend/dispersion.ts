/**
 * What the prism at the top of the panel shows: magpie takes one connection from Xueness and spreads it over the
 * providers behind it, one line each. The lines keep the order of a real spectrum, red first, and are as strong as
 * the share of today's requests that went to that provider. Routing groups mix several, so they stay white.
 */
import type { Model, UsageReport } from "./api";

export type Branch = {
  /** The provider as magpie names it; `GROUPS` for the routing groups, `REST` for what did not fit. */
  key: string;
  label: string;
  models: number;
  /** Today's requests through this branch; null when magpie has not counted any. */
  requests: number | null;
  /** 0 to 1 of today's requests, or null when nothing is known. */
  share: number | null;
  /** The line's wavelength in nm; null for mixed light. */
  nm: number | null;
};
export const GROUPS = "\u0000groups", REST = "\u0000rest", UNNAMED = "\u0000unnamed";
const LONGEST = 645, SHORTEST = 415;

export const branchKey = (model: Pick<Model, "group" | "provider">): string => model.group ? GROUPS : model.provider?.trim() || UNNAMED;

export function branchesOf(models: readonly Model[], usage: UsageReport | null, limit = 8): Branch[] {
  const count = new Map<string, number>(), owner = new Map<string, string>(), asked = new Map<string, number>();
  for (const model of models) {
    const key = branchKey(model);
    count.set(key, (count.get(key) ?? 0) + 1);
    owner.set(model.id.toLowerCase(), key);
  }
  let total = 0;
  for (const row of usage?.byModel ?? []) {
    const id = row.model.toLowerCase(), prefix = id.split("/")[0]!;
    const key = owner.get(id) ?? [...count.keys()].find((name) => name.toLowerCase() === prefix);
    if (!key || !(row.requests > 0)) continue;
    asked.set(key, (asked.get(key) ?? 0) + row.requests); total += row.requests;
  }
  const make = (key: string, label: string, amount: number): Branch => ({
    key, label, models: amount, requests: usage ? asked.get(key) ?? 0 : null, share: total ? (asked.get(key) ?? 0) / total : null, nm: null,
  });
  const groups = count.get(GROUPS), providers = [...count].filter(([key]) => key !== GROUPS)
    .sort((a, b) => Number(a[0] === UNNAMED) - Number(b[0] === UNNAMED) || b[1] - a[1] || a[0].localeCompare(b[0]));
  const room = Math.max(1, limit - (groups ? 1 : 0)), shown = providers.length > room ? providers.slice(0, room - 1) : providers, hidden = providers.slice(shown.length);
  const lines = shown.map(([key, amount]) => make(key, key === UNNAMED ? "" : key, amount));
  if (hidden.length) {
    const rest = make(REST, "", hidden.reduce((sum, [, amount]) => sum + amount, 0));
    const requests = hidden.reduce((sum, [key]) => sum + (asked.get(key) ?? 0), 0);
    lines.push({ ...rest, requests: usage ? requests : null, share: total ? requests / total : null });
  }
  const step = lines.length > 1 ? (LONGEST - SHORTEST) / (lines.length - 1) : 0;
  lines.forEach((line, index) => { line.nm = lines.length === 1 ? 540 : Math.round(LONGEST - index * step); });
  return groups ? [make(GROUPS, "", groups), ...lines] : lines;
}

/** "1.2M", "36K": token counts in the space a caption has. */
export const compact = (value: number): string => value >= 1_000_000 ? `${+(value / 1_000_000).toFixed(1)}M` : value >= 1000 ? `${+(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K` : String(value);
