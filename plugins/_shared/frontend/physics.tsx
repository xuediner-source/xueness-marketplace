/**
 * Drawing parts the plugin interfaces share: emission lines on a dark plate, as the workbench's own run spectrum
 * uses them. Each plugin bundles what it imports, so nothing here is loaded at runtime from another plugin.
 *
 * Lines are single wavelengths in their real colour, never a blend from one colour to the next.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import "./physics.css";

/** FNV-1a, so a name always gives the same picture. */
export function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193); }
  return hash >>> 0;
}
/** A repeatable sequence of numbers in [0, 1). */
export function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const VIOLET = 405, RED = 690;
/** The colour the eye gives one wavelength (nm), light enough to read on a dark plate. */
export function lineColor(nm: number): string {
  const between = (from: number, to: number): number => Math.max(0, Math.min(1, (nm - from) / (to - from)));
  const [r, g, b] = nm < 440 ? [1 - between(380, 440) * 0.72, 0.42, 1] : nm < 490 ? [0.28, 0.42 + between(440, 490) * 0.5, 1]
    : nm < 520 ? [0.27, 0.92, 1 - between(490, 520) * 0.55] : nm < 580 ? [0.27 + between(520, 580) * 0.73, 0.92, 0.36]
    : nm < 640 ? [1, 0.9 - between(580, 640) * 0.5, 0.3] : [1, 0.38, 0.33];
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}

export type SpectralLine = { nm: number; strength: number };
/**
 * The lines of a model name. Each part of the name (`gpt`, `5.6`, `mini`) gives lines of its own, so two names of
 * one family share most of them and the part that differs is the part that shows.
 */
export function signature(name: string): SpectralLine[] {
  const lines = new Map<number, number>();
  const parts = [...new Set(name.toLowerCase().split(/[\s/_:-]+/u).filter(Boolean))].slice(0, 8);
  parts.forEach((part, order) => {
    const next = sequence(seedOf(part)), count = part.length > 4 ? 3 : 2;
    for (let index = 0; index < count; index += 1) {
      const nm = Math.round(VIOLET + 6 + next() * (RED - VIOLET - 12)), strength = Math.max(0.35, (1 - order * 0.11) * (0.6 + next() * 0.4));
      lines.set(nm, Math.max(lines.get(nm) ?? 0, strength));
    }
  });
  return [...lines].map(([nm, strength]) => ({ nm, strength })).sort((a, b) => a.nm - b.nm);
}

const at = (nm: number): number => ((nm - VIOLET) / (RED - VIOLET)) * 100;

/** A plate with a name's lines on it. `others` are the lines it is compared with: what only one of them has is marked. */
export function Plate({ name, others, height = 26, faint = false }: { name: string | null; others?: string | null; height?: number; faint?: boolean }) {
  const lines = name ? signature(name) : [], known = others ? new Set(signature(others).map((line) => line.nm)) : null;
  return (
    <svg className="xn-ph-plate" data-faint={faint || undefined} height={height} width="100%" aria-hidden="true" focusable="false">
      {lines.map(({ nm, strength }) => (
        <g key={nm} data-odd={known && !known.has(nm) ? "" : undefined}>
          <rect x={`${at(nm)}%`} width={strength > 0.75 ? 9 : 5} height="100%" fill={lineColor(nm)} opacity={strength * 0.14} transform={`translate(${strength > 0.75 ? -3.5 : -2} 0)`} />
          <rect x={`${at(nm)}%`} width={strength > 0.75 ? 2 : 1.25} height="100%" fill={lineColor(nm)} opacity={0.35 + strength * 0.65} />
        </g>
      ))}
    </svg>
  );
}

/** The width of an element, for drawings laid out in pixels. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** True while nothing should move: the system asks for it, or the workbench setting does. */
export function useStill(): boolean {
  const read = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.xnMotion === "reduced";
  const [still, setStill] = useState(read);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)"), update = (): void => setStill(read());
    query.addEventListener("change", update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-xn-motion"] });
    return () => { query.removeEventListener("change", update); observer.disconnect(); };
  }, []);
  return still;
}

/** Keeps the latest value without re-running effects that read it. */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
