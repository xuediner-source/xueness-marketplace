/**
 * The studio's figure: diffusion run backwards. Grains start as noise and, step by step, settle where an electron
 * cloud puts them; how far they still stray is the noise level σ of the step ComfyUI is working on.
 */
import { seedOf, sequence } from "../../_shared/frontend/physics";

export interface Grain { /** Where it belongs, in units of the figure's radius. */ x: number; y: number; /** Its own noise. */ nx: number; ny: number; size: number; light: number; phase: number }

/** Densities of a few hydrogen orbitals, seen as a slice; the prompt decides which one a picture gets. */
const SHAPES: readonly ((r: number, angle: number) => number)[] = [
  (r, a) => Math.exp(-r * 3.2) * (r * Math.cos(a)) ** 2 * 26,
  (r, a) => Math.exp(-r * 4.2) * (r * r * Math.sin(2 * a)) ** 2 * 260,
  (r, a) => Math.exp(-r * 4.2) * (r * r * (3 * Math.cos(a) ** 2 - 1)) ** 2 * 80,
  (r) => Math.exp(-r * 5) * (1 - 5 * r + 3.4 * r * r) ** 2 * 1.3,
  (r, a) => Math.exp(-r * 5.4) * (r ** 3 * Math.cos(3 * a)) ** 2 * 5200,
];

const gauss = (next: () => number): number => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());

export function grains(name: string, count: number): Grain[] {
  const next = sequence(seedOf(name)), density = SHAPES[seedOf(`${name}#`) % SHAPES.length]!, turn = next() * Math.PI, out: Grain[] = [];
  for (let tries = 0; out.length < count && tries < count * 60; tries += 1) {
    const r = Math.sqrt(next()) * 1.5, angle = next() * 2 * Math.PI;
    if (next() > density(r, angle)) continue;
    out.push({ x: Math.cos(angle + turn) * r, y: Math.sin(angle + turn) * r * 0.86, nx: gauss(next), ny: gauss(next), size: 0.55 + next() * 0.95, light: 0.35 + next() * 0.65, phase: next() * 6.283 });
  }
  return out;
}

/** Noise level of a variance-preserving schedule: 1 at the start, 0 at the end, slow at both ends. */
export const sigma = (progress: number): number => Math.cos((Math.min(1, Math.max(0, progress)) * Math.PI) / 2) ** 1.4;

/** The σ curve as an SVG path in a `width` × `height` box. */
export function sigmaPath(width: number, height: number, from = 0, to = 1): string {
  const points = 40;
  return Array.from({ length: points + 1 }, (_, index) => { const at = from + ((to - from) * index) / points; return `${index ? "L" : "M"}${(at * width).toFixed(1)} ${((1 - sigma(at)) * height).toFixed(1)}`; }).join(" ");
}

export function draw(context: CanvasRenderingContext2D, list: readonly Grain[], width: number, height: number, noise: number, time: number, still: boolean): void {
  const radius = Math.min(width * 0.36, height * 0.42), cx = width / 2, cy = height / 2, keep = Math.sqrt(1 - noise * noise), spreadX = width * 0.3, spreadY = height * 0.34;
  context.clearRect(0, 0, width, height);
  for (const grain of list) {
    // Langevin wandering: the noisier the step, the further a grain is kicked.
    const kick = still ? 0 : noise * 7 + 0.6, wander = time * (0.0007 + 0.0016 * noise);
    const x = cx + keep * grain.x * radius + noise * grain.nx * spreadX + Math.sin(wander * 3 + grain.phase) * kick, y = cy + keep * grain.y * radius + noise * grain.ny * spreadY + Math.cos(wander * 2.3 + grain.phase * 1.7) * kick;
    context.globalAlpha = grain.light * (0.42 + 0.58 * (1 - noise));
    context.fillRect(x - grain.size / 2, y - grain.size / 2, grain.size, grain.size);
  }
  context.globalAlpha = 1;
}
