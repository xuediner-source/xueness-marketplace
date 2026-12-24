/**
 * Lays a workflow out like an optical bench: light enters on the left and every instrument stands behind the ones it
 * takes light from. Each kind of signal is one wavelength, so a beam's colour says what it carries.
 */
import { lineColor } from "../../_shared/frontend/physics";
import type { Graph, Link } from "./api";

export const NODE_WIDTH = 196, ROW = 18, HEAD = 34, GAP_X = 74, GAP_Y = 22;
export const isLink = (value: unknown): value is Link => Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number";

const WAVELENGTH: Readonly<Record<string, number>> = { MODEL: 410, CLIP: 589, VAE: 645, CONDITIONING: 610, LATENT: 470, IMAGE: 500, MASK: 540, VIDEO: 490, AUDIO: 570, SIGMAS: 430, NOISE: 445, GUIDER: 625, SAMPLER: 455 };
export const beamColor = (type: string): string => { const nm = WAVELENGTH[type.split(",")[0]!]; return nm ? lineColor(nm) : "rgb(152 161 179)"; };

export interface Placed { id: string; x: number; y: number; height: number; inputs: { name: string; from: Link }[] }
export interface Beam { from: string; slot: number; to: string; input: string; path: string; x1: number; y1: number; x2: number; y2: number }
export interface Layout { nodes: Placed[]; beams: Beam[]; width: number; height: number }

export function layout(graph: Graph): Layout {
  const ids = Object.keys(graph), depth = new Map<string, number>(), visiting = new Set<string>();
  const links = new Map(ids.map((id) => [id, Object.entries(graph[id]!.inputs).flatMap(([name, value]) => isLink(value) && graph[value[0]] ? [{ name, from: value }] : [])]));
  const deep = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const value = Math.max(-1, ...links.get(id)!.map((link) => deep(link.from[0]))) + 1;
    visiting.delete(id); depth.set(id, value);
    return value;
  };
  ids.forEach(deep);
  // A source stands right before the first instrument that uses it, not at the far left.
  const users = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const id of ids) for (const link of links.get(id)!) users.get(link.from[0])!.push(id);
  for (const id of [...ids].sort((a, b) => depth.get(b)! - depth.get(a)!)) { const next = users.get(id)!; if (next.length) depth.set(id, Math.max(depth.get(id)!, Math.min(...next.map((user) => depth.get(user)!)) - 1)); }
  const columns: string[][] = [];
  for (const id of ids) (columns[depth.get(id)!] ??= []).push(id);
  const height = (id: string): number => HEAD + Math.max(1, links.get(id)!.length) * ROW + 10, place = new Map<string, { x: number; y: number }>();
  const filled = Array.from(columns, (column) => column ?? []), total = (column: string[]): number => column.reduce((sum, id) => sum + height(id) + GAP_Y, -GAP_Y), tallest = Math.max(...filled.map(total), 0);
  const settle = (column: string[], x: number): void => { let y = (tallest - total(column)) / 2; for (const id of column) { place.set(id, { x, y }); y += height(id) + GAP_Y; } };
  filled.forEach((column, index) => settle(column, index * (NODE_WIDTH + GAP_X)));
  const middle = (id: string): number => place.get(id)!.y + height(id) / 2, mean = (list: number[], fallback: number): number => list.length ? list.reduce((a, b) => a + b, 0) / list.length : fallback;
  // A few sweeps back and forth bring connected instruments to the same height and untangle most beams.
  for (let sweep = 0; sweep < 6; sweep += 1) {
    const order = sweep % 2 ? [...filled.keys()].reverse() : [...filled.keys()];
    for (const index of order) {
      const column = filled[index]!, want = new Map(column.map((id) => [id, mean(sweep % 2 ? users.get(id)!.map(middle) : links.get(id)!.map((link) => middle(link.from[0])), middle(id))]));
      column.sort((a, b) => want.get(a)! - want.get(b)!);
      settle(column, index * (NODE_WIDTH + GAP_X));
    }
  }
  const nodes = ids.map((id): Placed => ({ id, ...place.get(id)!, height: height(id), inputs: links.get(id)! }));
  const beams = nodes.flatMap((node) => node.inputs.map((input, row): Beam => {
    const start = place.get(input.from[0])!, x1 = start.x + NODE_WIDTH, y1 = start.y + HEAD / 2 + 2, x2 = node.x, y2 = node.y + HEAD + row * ROW + ROW / 2, bend = Math.max(26, Math.abs(x2 - x1) * 0.45);
    return { from: input.from[0], slot: input.from[1], to: node.id, input: input.name, x1, y1, x2, y2, path: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` };
  }));
  return { nodes, beams, width: Math.max(1, filled.length) * (NODE_WIDTH + GAP_X) - GAP_X, height: Math.max(tallest, HEAD) };
}
