/**
 * A workflow as the noise in it over time: it starts as nothing but noise and falls; a second sampling puts some back
 * and falls again. So one look tells how often something is drawn, how much of it anew, and where the time goes.
 */
import { useMemo } from "react";
import { grains } from "./diffusion";
import type { FlowView, StepView } from "./flowApi";
import { passName, growOf, RESTORERS, valueOf } from "./flowWords";
import { useTr } from "./i18n";

interface Segment { id: string; from: number; to: number; part: number; label: string; name: string; /** Enlarged by this much before. */ grow: number | null; restores: boolean }
const W = 480, LEFT = 14, RIGHT = 14, LEAST = 0.14;

/** Widths follow the time each stage takes, but none becomes too narrow to read. */
export function spread(parts: readonly number[]): number[] {
  const sum = parts.reduce((all, part) => all + part, 0), even = parts.length ? 1 / parts.length : 1, least = Math.min(LEAST, even), rows = parts.map((part) => Math.max(least, sum ? part / sum : even)), over = rows.reduce((all, part) => all + part, 0);
  return rows.map((part) => part / over);
}
/** Noise at a point of a segment, from 0 to 1 of its way. */
const noise = (segment: Segment, at: number): number => segment.to + (segment.from - segment.to) * (1 - at) ** 1.55;

function useSegments(flow: FlowView | null, steps: readonly StepView[] | null): Segment[] {
  const { l } = useTr();
  return useMemo(() => {
    if (flow) {
      const samples = flow.stages.filter((stage) => stage.kind === "sample"), parts = spread(samples.map((stage) => stage.cost?.share ?? 0));
      return samples.map((stage, index): Segment => {
        const before = flow.stages.slice(index ? flow.stages.indexOf(samples[index - 1]!) : 0, flow.stages.indexOf(stage)).filter((row) => row.kind === "resize").map(growOf).filter((grow): grow is number => grow !== null).reduce((all, grow) => all * grow, 1), restores = !!stage.family && RESTORERS.has(stage.family);
        return { id: stage.id, from: restores ? 0.28 : stage.noise?.from ?? 1, to: stage.noise?.to ?? 0, part: parts[index]!, label: restores ? l("修复", "Restore") : samples.length > 1 ? passName(stage.pass ?? 1, l) : l("采样", "Sampling"), name: stage.name ?? String(valueOf(stage, "sampler") ?? ""), grow: before > 1.02 ? before : null, restores };
      });
    }
    const drawn = (steps ?? []).filter((step) => ["draw", "redraw", "through"].includes(step.do)), parts = spread(drawn.map(() => 1));
    return drawn.map((step, index) => { const restores = !!step.family && RESTORERS.has(step.family); return { id: String(index), from: restores ? 0.28 : step.denoise ?? 1, to: 0, part: parts[index]!, label: "", name: step.name ?? "", grow: step.grow && step.grow > 1.02 ? step.grow : null, restores }; });
  }, [flow, steps, l("", "")]); // eslint-disable-line react-hooks/exhaustive-deps -- the empty text stands for the language
}

/** `at`: the stage that runs now and how far it is. */
export function NoiseCurve({ flow = null, steps = null, height = 116, chosen = null, at = null, onChoose }: { flow?: FlowView | null; steps?: readonly StepView[] | null; height?: number; chosen?: string | null; at?: { id: string; part: number } | null; onChoose?(id: string): void }) {
  const { l } = useTr(), segments = useSegments(flow, steps), mini = !flow, top = mini ? 8 : 14, floor = height - (mini ? 8 : 30), span = W - LEFT - RIGHT;
  const drawn = useMemo(() => {
    let x = LEFT;
    return segments.map((segment) => {
      const width = segment.part * span, left = x, y = (value: number): number => floor - value * (floor - top), points = Array.from({ length: 25 }, (_, index) => { const way = index / 24; return `${(left + way * width).toFixed(1)} ${y(noise(segment, way)).toFixed(1)}`; });
      // Grains lie where there is still noise, the same ones for the same stage.
      const dots = grains(`${segment.name}${segment.id}`, Math.round(width * (mini ? 0.5 : 0.75))).map((grain) => { const way = (grain.x + 1) / 2, high = (grain.nx + 3) / 6 * noise(segment, way); return way >= 0 && way <= 1 && high > 0.02 ? `M${(left + way * width).toFixed(1)} ${y(Math.min(high, noise(segment, way))).toFixed(1)}h.01` : ""; }).join("");
      x += width;
      return { segment, left, width, line: `M${points.join("L")}`, dots, start: y(segment.from), y };
    });
  }, [segments, height]); // eslint-disable-line react-hooks/exhaustive-deps -- the rest follows from these
  if (!segments.length) return null;
  const past = at ? drawn.findIndex((row) => row.segment.id === at.id) : -1;
  return <svg className="xn-cu-curve" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={l(`${segments.length} 次采样：${segments.map((row) => `${row.name}，从 ${Math.round(row.from * 100)}% 的噪点开始`).join("；")}`, `${segments.length} sampling stages: ${segments.map((row) => `${row.name}, starting from ${Math.round(row.from * 100)}% noise`).join("; ")}`)}>
    <line x1={LEFT} x2={W - RIGHT} y1={floor} y2={floor} className="xn-cu-curve__floor" />
    {drawn.map(({ segment, left, width, line, dots, start, y }, index) => <g key={segment.id} data-chosen={chosen === segment.id || undefined} data-past={past > index || undefined} data-restores={segment.restores || undefined}>
      <path d={dots} className="xn-cu-curve__grains" />
      {index > 0 && <path d={`M${left.toFixed(1)} ${floor}V${start.toFixed(1)}`} className="xn-cu-curve__riser" />}
      <path d={line} className="xn-cu-curve__line" />
      {segment.grow && <text x={left + (index ? 5 : 4)} y={floor - 5} className="xn-cu-curve__grow">×{Math.round(segment.grow * 10) / 10}</text>}
      {!mini && <text x={left + width / 2} y={height - 9} textAnchor="middle" className="xn-cu-curve__label">{segment.label}{width > 110 && segment.name ? ` · ${segment.name.length > width / 9 ? `${segment.name.slice(0, Math.floor(width / 9))}…` : segment.name}` : ""}</text>}
      {at?.id === segment.id && <circle cx={left + at.part * width} cy={y(noise(segment, at.part))} r="4.2" className="xn-cu-curve__now" />}
      {onChoose && <rect x={left} y="0" width={width} height={height} className="xn-cu-curve__hit" onClick={() => onChoose(segment.id)} />}
    </g>)}
  </svg>;
}
