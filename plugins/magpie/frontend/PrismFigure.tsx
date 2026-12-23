/**
 * The gateway as a prism: one beam arrives from Xueness and leaves as one line per provider. The beam is the state
 * (it stops at the prism while magpie is off, runs while it starts, breaks when it failed) and every line is a
 * button that lists that provider's models.
 */
import { useRef } from "react";
import type { Status } from "./api";
import { GROUPS, REST, UNNAMED, type Branch } from "./dispersion";
import { lineColor, useWidth } from "../../_shared/frontend/physics";
import { useTr } from "./i18n";

const ROW = 28, WHITE = "#eef1f7";

export function PrismFigure({ state, branches, active, onPick }: { state: Status["state"]; branches: readonly Branch[]; active: string | null; onPick(key: string | null): void }) {
  const { t, tf } = useTr();
  const box = useRef<HTMLDivElement>(null), width = useWidth(box);
  const lit = state === "running", rows = lit && branches.length ? branches : [];
  const height = Math.max(156, rows.length * ROW + 24), middle = height / 2;
  const label = width < 460 ? 156 : width < 720 ? 230 : 290, side = Math.min(112, height * 0.62), tall = side * 0.866;
  const left = Math.max(44, (width - label) * 0.36), entry = { x: left + side * 0.25, y: middle + 4 }, end = Math.max(left + side + 24, width - label);
  const top = middle - tall / 2;
  // Where each line leaves the glass: on the right face, in the order of the spectrum.
  const leave = (index: number) => { const part = rows.length === 1 ? 0.52 : 0.4 + (index / (rows.length - 1)) * 0.28; return { x: left + side / 2 + part * side / 2, y: top + part * tall }; };
  const rowY = (index: number): number => middle + (index - (rows.length - 1) / 2) * ROW;
  const title = (branch: Branch): string => branch.key === GROUPS ? t("路由组") : branch.key === REST ? t("其余供应商") : branch.key === UNNAMED ? t("未注明供应商") : branch.label;
  const about = (branch: Branch): string => {
    const today = branch.requests ? tf("今天 {0} 次", [branch.requests.toLocaleString()]) : "", models = tf("{0} 个模型", [branch.models]);
    // A narrow plate has no room for the long names' unit; the full words stay in the list below.
    const short = [GROUPS, REST, UNNAMED].includes(branch.key) ? String(branch.models) : models;
    return width < 460 ? today || short : [models, today].filter(Boolean).join(" · ");
  };

  return <div ref={box} className="xn-mp-prism" data-state={state} style={{ height }}>
    {width > 0 && <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <line className="xn-mp-prism__in" x1={0} y1={middle + 14} x2={entry.x} y2={entry.y} />
      {(state === "starting" || state === "stopping") && <line className="xn-mp-prism__pulse" x1={0} y1={middle + 14} x2={entry.x} y2={entry.y} />}
      {rows.map((branch, index) => {
        const from = leave(index), y = rowY(index), color = branch.nm === null ? WHITE : lineColor(branch.nm);
        const strength = branch.share === null ? 0.8 : 0.5 + Math.sqrt(branch.share) * 0.5, dim = active !== null && active !== branch.key;
        return <g key={branch.key} className="xn-mp-prism__ray" data-dim={dim || undefined} stroke={color} style={{ ["--i" as string]: index }}>
          <path d={`M${entry.x} ${entry.y} L${from.x} ${from.y} L${end - 12} ${y}`} opacity={strength * 0.2} strokeWidth={branch.share ? 5 + branch.share * 9 : 5} />
          <path d={`M${entry.x} ${entry.y} L${from.x} ${from.y} L${end - 12} ${y}`} opacity={strength} strokeWidth={branch.share ? 1.2 + branch.share * 2.4 : 1.2} />
          <circle cx={end - 9} cy={y} r={2.6} fill={color} stroke="none" opacity={strength} />
        </g>;
      })}
      <path className="xn-mp-prism__glass" d={`M${left} ${top + tall} L${left + side / 2} ${top} L${left + side} ${top + tall} Z`} />
      <text className="xn-ph-formula xn-mp-prism__index" x={left + side / 2} y={top + tall - 9} textAnchor="middle">n(λ)</text>
      <text className="xn-mp-prism__caption" x={12} y={middle - 4}>Xueness</text>
    </svg>}
    {rows.length > 0 && <div className="xn-mp-prism__names" role="group" aria-label={t("按供应商筛选模型")} style={{ left: end, top: middle - (rows.length * ROW) / 2 }}>
      {rows.map(branch => {
        const words = <><strong>{title(branch)}</strong><small>{about(branch)}</small></>;
        return branch.key === REST ? <span key={branch.key} className="xn-mp-prism__name">{words}</span>
          : <button key={branch.key} type="button" className="xn-mp-prism__name" aria-pressed={active === branch.key} title={title(branch)}
            onClick={() => onPick(active === branch.key ? null : branch.key)}>{words}</button>;
      })}
    </div>}
    {lit && !rows.length && <p className="xn-mp-prism__empty" style={{ left: end - 12 }}>{t("还没有可用的供应商")}</p>}
  </div>;
}
