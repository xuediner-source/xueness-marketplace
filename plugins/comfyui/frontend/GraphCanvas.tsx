/** The workflow as an optical bench: drag to move about, wheel or buttons to zoom, a click or Tab to choose a node. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import type { Diff, Graph, NodeSpec, Problem } from "./api";
import { beamColor, layout, NODE_WIDTH } from "./graphLayout";
import { useTr } from "./i18n";
import { inputName, nodeTitle } from "./nodeWords";
import { IconButton } from "./ui";

const MIN = 0.12, MAX = 1.8;

export function GraphCanvas({ graph, specs, problems, diff, chosen, active, onChoose }: { graph: Graph; specs: ReadonlyMap<string, NodeSpec>; problems: readonly Problem[]; diff: Diff | null; chosen: string | null; active: string | null; onChoose(id: string | null): void }) {
  const { l, locale } = useTr(), box = useRef<HTMLDivElement>(null), plan = useMemo(() => layout(graph), [graph]), [view, setView] = useState({ x: 0, y: 0, zoom: 1 }), drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const shape = `${Object.keys(graph).join()}|${plan.width}`, bad = useMemo(() => new Set(problems.flatMap((row) => row.nodeId ? [row.nodeId] : [])), [problems]), fresh = useMemo(() => new Set(diff ? [...diff.added, ...diff.changed.map((row) => row.node)] : []), [diff]);
  const fit = useCallback((): void => {
    const size = box.current?.getBoundingClientRect();
    if (!size?.width) return;
    const zoom = Math.min(1, Math.max(MIN, Math.min((size.width - 40) / plan.width, (size.height - 40) / plan.height)));
    setView({ zoom, x: (size.width - plan.width * zoom) / 2, y: (size.height - plan.height * zoom) / 2 });
  }, [plan]);
  useEffect(() => { fit(); }, [shape]); // eslint-disable-line react-hooks/exhaustive-deps -- a changed value alone must not move the view
  const zoomBy = useCallback((factor: number, at?: { x: number; y: number }): void => setView((now) => {
    const size = box.current!.getBoundingClientRect(), centre = at ?? { x: size.width / 2, y: size.height / 2 }, zoom = Math.min(MAX, Math.max(MIN, now.zoom * factor)), scale = zoom / now.zoom;
    return { zoom, x: centre.x - (centre.x - now.x) * scale, y: centre.y - (centre.y - now.y) * scale };
  }), []);
  useEffect(() => {
    const element = box.current!, observer = new ResizeObserver(() => fit());
    // The wheel scrolls the page unless Ctrl is held or the bench has the focus.
    const wheel = (event: WheelEvent): void => { if (!event.ctrlKey && !element.contains(document.activeElement)) return; event.preventDefault(); const size = element.getBoundingClientRect(); zoomBy(Math.exp(-event.deltaY * 0.0016), { x: event.clientX - size.left, y: event.clientY - size.top }); };
    element.addEventListener("wheel", wheel, { passive: false });
    observer.observe(element);
    return () => { element.removeEventListener("wheel", wheel); observer.disconnect(); };
  }, [fit, zoomBy]);
  const down = (event: PointerEvent<HTMLDivElement>): void => { if ((event.target as HTMLElement).closest("button")) return; drag.current = { x: event.clientX, y: event.clientY, left: view.x, top: view.y, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); };
  const move = (event: PointerEvent): void => { const start = drag.current; if (!start) return; const dx = event.clientX - start.x, dy = event.clientY - start.y; if (Math.hypot(dx, dy) > 3) start.moved = true; if (start.moved) setView((now) => ({ ...now, x: start.left + dx, y: start.top + dy })); };
  const up = (): void => { if (drag.current && !drag.current.moved) onChoose(null); drag.current = null; };
  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    const step: Readonly<Record<string, [number, number]>> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }, by = step[event.key];
    if (by) { event.preventDefault(); setView((now) => ({ ...now, x: now.x + by[0], y: now.y + by[1] })); } else if (event.key === "+" || event.key === "=") zoomBy(1.2); else if (event.key === "-") zoomBy(1 / 1.2); else if (event.key === "0") fit();
  };
  return <div className="xn-cu-bench xn-ph-dark" data-far={view.zoom < 0.5 || undefined} style={{ "--ratio": (plan.width / plan.height).toFixed(2) } as CSSProperties}>
    <div ref={box} className="xn-cu-bench__view" tabIndex={0} role="group" aria-label={l(`节点图，${plan.nodes.length} 个节点。方向键移动，加减号缩放，0 看全部`, `Node graph with ${plan.nodes.length} nodes. Arrow keys move, plus and minus zoom, 0 shows all`)} onPointerDown={down} onPointerMove={move} onPointerUp={up} onKeyDown={keys}>
      <div className="xn-cu-bench__plane" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, width: plan.width, height: plan.height }}>
        <svg width={plan.width} height={plan.height} aria-hidden="true">{plan.beams.map((beam) => {
          const type = specs.get(graph[beam.from]!.class_type)?.outputs[beam.slot]?.type ?? "", near = chosen === beam.from || chosen === beam.to, color = beamColor(type);
          return <g key={`${beam.to}-${beam.input}`} stroke={color} data-dim={(chosen !== null && !near) || undefined}><path d={beam.path} strokeWidth="6" opacity=".13" /><path d={beam.path} strokeWidth={near ? 2.2 : 1.4} /><circle cx={beam.x1} cy={beam.y1} r="2.6" fill={color} /><circle cx={beam.x2} cy={beam.y2} r="2.6" fill={color} /></g>;
        })}</svg>
        {plan.nodes.map((node) => <button key={node.id} type="button" className="xn-cu-node" style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: node.height }} aria-pressed={chosen === node.id} data-bad={bad.has(node.id) || undefined} data-new={fresh.has(node.id) || undefined} data-active={active === node.id || undefined} data-unknown={(specs.size > 0 && !specs.has(graph[node.id]!.class_type)) || undefined} onClick={() => onChoose(node.id)}>
          <strong>{nodeTitle(graph, node.id, specs, locale)}</strong>{node.inputs.map((input) => <small key={input.name}>{inputName(input.name, locale)}</small>)}
        </button>)}
      </div>
    </div>
    <div className="xn-cu-bench__tools"><IconButton label={l("缩小", "Zoom out")} onClick={() => zoomBy(1 / 1.25)}><Minus size={14} aria-hidden="true" /></IconButton><IconButton label={l("放大", "Zoom in")} onClick={() => zoomBy(1.25)}><Plus size={14} aria-hidden="true" /></IconButton><IconButton label={l("看全部", "Show all")} onClick={fit}><Maximize size={14} aria-hidden="true" /></IconButton></div>
  </div>;
}
