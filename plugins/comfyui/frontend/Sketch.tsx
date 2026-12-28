/** A workflow as its worldline in small: a wave of words, and a cloud on the line for every picture it draws, larger where it is enlarged. */
import { useMemo } from "react";
import { grains } from "./diffusion";
import type { StepView } from "./flowApi";
import { RESTORERS } from "./flowWords";
import { useTr } from "./i18n";
import { outline, wavePath } from "./terrain";

const W = 290, GROUND = 62, HIGH = 44, LEAD = 40, DRAWS: ReadonlySet<StepView["do"]> = new Set(["given", "draw", "redraw", "through"]);
export const cloud = (name: string, x: number, size: number, ground = GROUND): string => grains(name, Math.round(Math.min(560, size * size * 0.62))).map((grain) => `M${(x + grain.x * size / 1.45).toFixed(1)} ${(ground - 5 - size + grain.y * size / 1.25).toFixed(1)}h.01`).join("");

/** `bare`: without names, where it is too small to read them. */
export function Sketch({ steps, bare = false }: { steps: readonly StepView[]; bare?: boolean }) {
  const { l } = useTr(), told = JSON.stringify(steps);
  const { rows, line, wave } = useMemo(() => {
    const drawn = steps.filter((step) => DRAWS.has(step.do)).map((step, index) => { const restores = !!step.family && RESTORERS.has(step.family), grow = step.grow && step.grow > 1.02 ? step.grow : null; return { key: String(index), given: step.do === "given", restores, from: restores ? 0.28 : step.denoise ?? 1, name: step.name ?? "", grow, size: Math.min(22, 12 + index * 2 + (grow ? 2.5 + Math.log2(grow) * 3.5 : 0)) }; });
    return { rows: drawn, line: outline(drawn, W - 8, GROUND, HIGH, LEAD), wave: wavePath(1, LEAD, GROUND - HIGH, 4.5, 30) };
  }, [told]); // eslint-disable-line react-hooks/exhaustive-deps -- `told` is the steps
  if (!rows.length) return null;
  const end = line.floors.at(-1)!.to;
  return <svg className="xn-cu-sketch" viewBox={`0 0 ${W} ${bare ? GROUND + 6 : GROUND + 22}`} role="img" aria-label={rows.map((row) => row.given ? l("你的图", "your picture") : `${row.name}${row.from < 0.995 && !row.restores ? l(`，加回 ${Math.round(row.from * 100)}% 噪点`, `, ${Math.round(row.from * 100)}% noise put back`) : ""}`).join(" → ")}>
    <path d={wave} /><path d={line.path} /><circle cx={end + 4} cy={GROUND} r="1.9" />
    {rows.map((row, index) => { const floor = line.floors[index]!, top = line.tops[index], x = (floor.from + floor.to) / 2, most = Math.floor((floor.to - floor.from + 26) / 6.4), called = row.given ? l("你的图", "Your picture") : row.name; return <g key={row.key}>
      {row.given ? <rect x={x - 11} y={GROUND - 27} width="22" height="22" rx="1.5" /> : <path className="xn-cu-sketch__cloud" d={cloud(`${row.name}${row.key}`, x, row.size)} />}
      {top && !row.restores && !bare && row.from < 0.995 && <text className="xn-ph-formula" x={top.x} y={top.y - 6} textAnchor="middle">+{Math.round(row.from * 100)}%</text>}
      {row.grow && !bare && <text className="xn-ph-formula" x={x + row.size + 3} y={GROUND - 8}>×{Math.round(row.grow * 10) / 10}</text>}
      {!bare && called && <text x={x} y={GROUND + 17} textAnchor="middle"><title>{called}</title>{called.length > most ? `${called.slice(0, Math.max(3, most - 1))}…` : called}</text>}
    </g>; })}
  </svg>;
}
