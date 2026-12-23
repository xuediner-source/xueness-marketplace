/**
 * Two spectra over one another: the model asked for above, the one reported below. Lines come from the names, so the
 * same name gives the same lines and they run through; where the names differ, the lines only one of them has are lit.
 */
import { useRef } from 'react';
import { Plate, useWidth } from '../../_shared/frontend/physics';
import { observationState, type ModelObservation } from './observations';

export function Spectra({ requested, returned, height = 24, busy = false }: { requested: string; returned: readonly string[]; height?: number; busy?: boolean }) {
  const answer = returned.length ? returned.join(' ') : null, same = answer !== null && returned.every(model => model === requested);
  return <span className="xn-mm-spectra" data-state={answer === null ? 'none' : same ? 'same' : 'different'} data-busy={busy || undefined} aria-hidden="true">
    <Plate name={requested || null} others={answer && !same ? answer : undefined} height={height} />
    <Plate name={answer} others={answer && !same ? requested : undefined} height={height} />
  </span>;
}

const TALL: Record<string, number> = { same: 0.56, different: 1, unreported: 0.3 };
/** One line per response, oldest first: how the last ones went, before any is read. */
export function Timeline({ rows, label, picked, onPick }: { rows: readonly ModelObservation[]; label: string; picked: ReadonlySet<string> | null; onPick(row: ModelObservation): void }) {
  const box = useRef<HTMLDivElement>(null), width = useWidth(box), height = 58;
  const step = rows.length ? Math.min(14, width / rows.length) : 0, line = Math.max(1, Math.min(2.5, step * 0.42));
  return <div ref={box} className="xn-mm-timeline" role="img" aria-label={label} style={{ height }}
    onClick={event => { const x = event.clientX - event.currentTarget.getBoundingClientRect().left, row = rows[Math.floor(x / Math.max(step, 0.01))]; if (row) onPick(row); }}>
    {width > 0 && <svg width={width} height={height} aria-hidden="true" focusable="false">
      <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="xn-mm-timeline__base" />
      {rows.map((row, index) => {
        const state = observationState(row), tall = (TALL[state] ?? 0.3) * (height - 10);
        return <rect key={row.id} data-state={row.outcome === 'error' && state === 'unreported' ? 'error' : state} data-dim={picked && !picked.has(row.id) ? '' : undefined}
          x={index * step + (step - line) / 2} y={height - 1 - tall} width={line} height={tall} />;
      })}
    </svg>}
  </div>;
}
