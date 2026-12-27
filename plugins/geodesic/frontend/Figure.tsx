/**
 * Light passing a mass. In curved space the straightest way bends, and that way is a geodesic. The rays are the real ones:
 * u'' + u = 3Mu² for light around a mass M, with u = 1/r, integrated step by step. Each round of a request is one stop on the way.
 */
import { useMemo } from "react";

const MASS = 1, STEP = 0.004;
/** The way of light that would miss the mass by `b`, in the plane, from far left to far right. */
export function ray(b: number, reach: number): [number, number][] {
  const points: [number, number][] = [];
  // Far away the ray is straight: at the angle phi its distance is b / sin(phi).
  let phi = Math.asin(Math.min(1, b / reach)), u = 1 / reach, v = Math.cos(phi) / b;
  const bend = (value: number): number => 3 * MASS * value * value - value;
  for (let i = 0; i < 4000 && u > 0.999 / (reach * 1.6) && u < 0.45; i += 1) {
    points.push([-Math.cos(phi) / u, Math.sin(phi) / u]);
    const k1 = bend(u), k2 = bend(u + v * STEP / 2), k3 = bend(u + v * STEP / 2 + k1 * STEP * STEP / 4), k4 = bend(u + v * STEP + k2 * STEP * STEP / 2);
    u += STEP * v + STEP * STEP / 6 * (k1 + k2 + k3); v += STEP / 6 * (k1 + 2 * k2 + 2 * k3 + k4); phi += STEP;
  }
  return points;
}
const WIDTH = 760, HEIGHT = 300, SCALE = 13.5, CX = WIDTH / 2, CY = 218;
const path = (points: readonly (readonly [number, number])[]): string => points.filter((_, i) => i % 6 === 0).map(([x, y], i) => `${i ? "L" : "M"}${(CX + x * SCALE).toFixed(1)} ${(CY - y * SCALE).toFixed(1)}`).join("");

export function Figure({ stops = 0, of = 6, moving = false }: { stops?: number; of?: number; moving?: boolean }) {
  const rays = useMemo(() => [6.4, 7.6, 9.2, 11, 13, 15.2].map((b) => path(ray(b, 34))), []), main = useMemo(() => ray(8.4, 34), []), line = useMemo(() => path(main), [main]);
  const beads = useMemo(() => Array.from({ length: Math.max(1, of) }, (_, i) => { const [x, y] = main[Math.min(main.length - 1, Math.round((0.14 + 0.72 * (i + 0.5) / Math.max(1, of)) * main.length))]!; return { x: CX + x * SCALE, y: CY - y * SCALE }; }), [main, of]);
  const rings = [2, 3, 4.6, 7, 10.4, 15];
  return <svg className="xn-geo-figure" data-moving={moving || undefined} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true" focusable="false">
    <defs><radialGradient id="xn-geo-mass"><stop offset="0" stopColor="#0b0d12" /><stop offset=".72" stopColor="#0b0d12" /><stop offset="1" stopColor="#0b0d12" stopOpacity="0" /></radialGradient></defs>
    {rings.map((r) => <circle key={r} cx={CX} cy={CY} r={r * SCALE} stroke="#eef1f7" strokeOpacity={0.05 + 0.2 / r} />)}
    {rays.map((d, i) => <path key={i} d={d} stroke="#8fb7ff" strokeOpacity={0.12 + i * 0.03} />)}
    <circle cx={CX} cy={CY} r={2.9 * SCALE} fill="url(#xn-geo-mass)" />
    <circle cx={CX} cy={CY} r={2 * SCALE} fill="#0b0d12" stroke="#ffb454" strokeWidth="1.2" strokeOpacity=".75" />
    <path d={line} stroke="#7cc0ff" strokeWidth="1.7" />
    {beads.map((bead, i) => <circle key={i} cx={bead.x.toFixed(1)} cy={bead.y.toFixed(1)} r={i < stops ? 4 : 2.6} fill={i < stops ? "#7cc0ff" : "#0f1218"} stroke="#7cc0ff" strokeWidth="1.3" />)}
    <circle className="xn-geo-figure__light" r="3.4" fill="#eaf4ff" style={{ offsetPath: `path("${line}")` }} />
  </svg>;
}
