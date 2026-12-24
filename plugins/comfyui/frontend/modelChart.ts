/**
 * The models for a task as a star chart, read like a Hertzsprung–Russell diagram: a better score sits higher, a faster
 * model further right, and a model that asks for more memory is a larger star. No drawing here, only places.
 */
import type { Machine, Recipe } from "./api";

export const CHART = { width: 640, height: 340, left: 46, right: 20, top: 26, bottom: 34, band: 58 } as const;

/** How much of the drawing model stays in video memory: 1 all of it, 0 none. */
export function shareOnCard(recipe: Pick<Recipe, "needs" | "fit">, machine: Machine): number {
  if (recipe.fit === "good") return 1;
  if (machine.cpuOnly || machine.vram === null) return 0;
  return Math.min(1, Math.max(0, 1 - (recipe.needs.whole - machine.vram) / Math.max(0.1, recipe.needs.main)));
}

export interface Star { id: string; x: number; y: number; r: number; share: number; scored: boolean; label: { x: number; y: number; anchor: "start" | "end" } }
export interface Chart { stars: Star[]; ticks: { value: number; y: number }[]; /** Below this line are the models no board has judged. */ band: number | null; front: string }

const overlap = (a: { x: number; y: number }, b: { x: number; y: number }, wide: number, high: number): boolean => Math.abs(a.x - b.x) < wide && Math.abs(a.y - b.y) < high;

export function chartOf(rows: readonly Recipe[], machine: Machine): Chart {
  if (!rows.length) return { stars: [], ticks: [], band: null, front: "" };
  const { width, height, left, right, top, bottom, band } = CHART, scored = rows.filter((row) => row.quality), unscored = rows.filter((row) => !row.quality);
  const floor = height - bottom - (unscored.length ? band : 0), times = rows.map((row) => Math.log2(Math.max(0.1, row.effort))), slow = Math.max(...times) + 0.35, fast = Math.min(...times) - 0.35, largest = Math.max(...rows.map((row) => row.needs.whole));
  const scores = scored.map((row) => row.quality!.elo), step = Math.max(...scores, 0) - Math.min(...scores, Infinity) > 220 ? 100 : 50, low = scores.length ? Math.floor((Math.min(...scores) - 12) / step) * step : 0, high = scores.length ? Math.ceil((Math.max(...scores) + 12) / step) * step : 1;
  const x = (row: Recipe): number => left + 16 + (slow - Math.log2(Math.max(0.1, row.effort))) / Math.max(0.01, slow - fast) * (width - left - right - 32), y = (elo: number): number => floor - 10 - (elo - low) / Math.max(1, high - low) * (floor - top - 20);
  const taken: { x: number; y: number }[] = [];
  const stars = rows.map((row): Star => {
    const at = { x: x(row), y: row.quality ? y(row.quality.elo) : floor + 17 };
    // Models without a score have no height of their own, so they make room for each other.
    if (!row.quality) { for (let turn = 0; turn < 3 && taken.some((other) => overlap(at, other, 17, 14)); turn += 1) at.y += 16; taken.push(at); }
    const end = at.x > width - 190;
    return { id: row.id, ...at, r: 4.5 + 8 * Math.sqrt(row.needs.whole / largest), share: shareOnCard(row, machine), scored: row.quality !== null, label: { x: at.x + (end ? -1 : 1) * 18, y: at.y + 4, anchor: end ? "end" : "start" } };
  });
  // The front: whoever is faster than one of these has a lower score.
  const edge: Star[] = [];
  for (const star of stars.filter((row) => row.scored).sort((a, b) => b.x - a.x)) if (!edge.length || star.y < edge.at(-1)!.y) edge.push(star);
  return {
    stars, ticks: scores.length ? Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => ({ value: low + index * step, y: y(low + index * step) })) : [], band: unscored.length ? floor : null,
    front: edge.length > 1 ? `M${edge.map((star) => `${star.x.toFixed(1)} ${star.y.toFixed(1)}`).join("L")}` : "",
  };
}

/** Labels that would lie on each other move apart; the first ones keep their place. */
export function spreadLabels(stars: readonly Star[]): Map<string, Star["label"]> {
  const placed: Star["label"][] = [], out = new Map<string, Star["label"]>();
  for (const star of stars) {
    const at = { ...star.label };
    for (let turn = 0; turn < 6 && placed.some((other) => overlap(at, other, 150, 14)); turn += 1) at.y += turn % 2 ? -14 * (turn + 1) : 14 * (turn + 1);
    placed.push(at); out.set(star.id, at);
  }
  return out;
}

/** A disc filled from the bottom up to `share`. */
export function filled(x: number, y: number, r: number, share: number): string {
  if (share <= 0) return "";
  if (share >= 1) return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  const line = r - 2 * r * share, half = Math.sqrt(r * r - line * line);
  return `M${(x - half).toFixed(2)} ${(y + line).toFixed(2)}A${r} ${r} 0 ${share > 0.5 ? 1 : 0} 0 ${(x + half).toFixed(2)} ${(y + line).toFixed(2)}Z`;
}
