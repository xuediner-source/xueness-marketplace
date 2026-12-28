/**
 * The one line of the canvas. Its height is the noise in the picture: it comes in high with the words, falls to where the
 * first picture stands, and goes over a hill for every sampling that puts some noise back. Only arithmetic.
 */
export interface Point { x: number; y: number }
/** A cubic Bézier: start, two handles, end. */
export type Curve = readonly [Point, Point, Point, Point];
export interface Plot { key: string; kind: "words" | "source" | "sample" | "end"; /** Noise it starts with and leaves, from 1 to 0. */ from: number; to: number; /** Width over height of its picture. */ ratio: number; /** The result; it is shown larger than what was on the way to it. */ last: boolean; /** The noise put back in front of it, where that is a number somebody set. */ back?: number | null }

/** How high pure noise lies above the ground, the sides of pictures, the room between a picture and the line, and what is under it for the captions. */
export const NOISE = 360, SIDE = 340, LAST = 520, FEET = 12, GROUND = LAST + FEET, FOOT = 74, HEIGHT = GROUND + FOOT, WORDS = 270;
export interface Spot {
  key: string; x: number; width: number; height: number;
  /** Up a hill, and down from it to where the picture stands. */
  rise: Curve | null; fall: Curve | null;
  /** The line under it. */
  floor: { from: number; to: number; y: number };
  /** What stands at the top of its hill. */
  back: number | null;
}
export const levelOf = (noise: number): number => GROUND - noise * NOISE;
const at = (x: number, y: number): Point => ({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
/** Level at both ends, so that one piece runs into the next without a corner. */
const ease = (x: number, y: number, run: number, to: number): Curve => [at(x, y), at(x + run * 0.46, y), at(x + run * 0.44, to), at(x + run, to)];

export function sizeOf(ratio: number, last: boolean): { width: number; height: number } {
  const side = last ? LAST : SIDE, shape = Math.min(2.6, Math.max(0.4, ratio || 1)), height = Math.min(side, side / Math.sqrt(shape));
  return { width: Math.round(height * shape), height: Math.round(height) };
}
export function lay(plots: readonly Plot[]): { spots: Spot[]; width: number } {
  const spots: Spot[] = [];
  let x = 0, noise = plots[0]?.kind === "words" || plots[0]?.kind === "sample" ? 1 : 0;
  for (const plot of plots) {
    if (plot.kind === "words") { spots.push({ key: plot.key, x: 0, width: WORDS, height: GROUND, rise: null, fall: null, floor: { from: 0, to: WORDS + 10, y: levelOf(1) }, back: null }); x = WORDS + 10; continue; }
    let rise: Curve | null = null, fall: Curve | null = null;
    if (plot.kind === "sample") {
      const up = plot.from - noise;
      if (!spots.length) x = 0;
      if (up > 0.02) { const run = 40 + 44 * up; rise = ease(x, levelOf(noise), run, levelOf(plot.from)); x += run; noise = plot.from; }
      if (noise - plot.to > 0.005) { const run = 72 + 100 * (noise - plot.to); fall = ease(x, levelOf(noise), run, levelOf(plot.to)); x += run; }
      noise = plot.to;
    } else if (plot.kind === "end") x += 34;
    else if (noise > 0) { const run = 72 + 100 * noise; fall = ease(x, levelOf(noise), run, GROUND); x += run; noise = 0; }
    const size = sizeOf(plot.ratio, plot.last), left = x + (fall ? 4 : spots.length ? 0 : 6), right = left + size.width + 16;
    spots.push({ key: plot.key, x: Math.round(left), ...size, rise, fall, floor: { from: x, to: right, y: levelOf(noise) }, back: rise ? plot.back ?? null : null });
    x = right;
  }
  return { spots, width: Math.round(x + 30) };
}

export const pointOn = ([a, b, c, d]: Curve, t: number): Point => { const u = 1 - t, mix = (k: "x" | "y"): number => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]; return at(mix("x"), mix("y")); };
/** The two parts of a curve on either side of a point (de Casteljau). */
export function split([a, b, c, d]: Curve, t: number): [Curve, Curve] {
  const mix = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }), ab = mix(a, b), bc = mix(b, c), cd = mix(c, d), abc = mix(ab, bc), bcd = mix(bc, cd), all = mix(abc, bcd);
  return [[a, ab, abc, all], [all, bcd, cd, d]];
}
const n = (value: number): string => String(Math.round(value * 10) / 10);
export const curvePath = ([a, b, c, d]: Curve): string => `M${n(a.x)} ${n(a.y)}C${n(b.x)} ${n(b.y)} ${n(c.x)} ${n(c.y)} ${n(d.x)} ${n(d.y)}`;
export const floorPath = ({ from, to, y }: Spot["floor"], until = 1): string => `M${n(from)} ${n(y)}H${n(from + (to - from) * until)}`;

/** Words are a wave: no picture yet, only a tendency. It comes in level and leaves level. */
export const wavePath = (from: number, to: number, y: number, height: number, turns = 52): string => Array.from({ length: 97 }, (_, index) => { const t = index / 96, swell = Math.exp(-(((t - 0.5) / 0.19) ** 2)); return `${index ? "L" : "M"}${n(from + (to - from) * t)} ${n(y - height * swell * Math.sin((t - 0.5) * turns))}`; }).join("");

/** The same line in small, for a card: as wide as it is told to be, with the same room for every picture. */
export function outline(rows: readonly { from: number; given: boolean }[], width: number, ground: number, high: number, lead: number): { path: string; pieces: string[]; floors: { from: number; to: number }[]; tops: (Point | null)[] } {
  const y = (noise: number): number => ground - noise * high, ways: { up: number; down: number; from: number }[] = [];
  let noise = 1;
  for (const row of rows) { const from = row.given ? noise : Math.max(noise, row.from); ways.push({ up: from - noise > 0.02 ? 9 + 11 * (from - noise) : 0, down: from > 0.005 ? 13 + 17 * from : 0, from }); noise = 0; }
  const floor = Math.max(18, (width - lead - ways.reduce((sum, row) => sum + row.up + row.down, 0)) / Math.max(1, rows.length)), floors: { from: number; to: number }[] = [], tops: (Point | null)[] = [], pieces: string[] = [];
  let x = lead; noise = 1;
  for (const { up, down, from } of ways) {
    let path = "";
    if (up) { path += curvePath(ease(x, y(noise), up, y(from))); x += up; }
    tops.push(up ? at(x, y(from)) : null);
    if (down) { path += curvePath(ease(x, y(from), down, ground)); x += down; }
    path += floorPath({ from: x, to: x + floor, y: ground }); floors.push({ from: x, to: x + floor }); x += floor; noise = 0; pieces.push(path);
  }
  return { path: pieces.join(""), pieces, floors, tops };
}
