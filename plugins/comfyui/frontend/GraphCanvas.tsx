/** The workflow as an optical bench, on the same plane as the worldline: drag to move, wheel to come closer, click a node to open it. */
import { useMemo, type CSSProperties } from "react";
import type { Diff, Graph, NodeSpec, Problem } from "./api";
import { beamColor, layout, NODE_WIDTH } from "./graphLayout";
import { useTr } from "./i18n";
import { inputName, nodeTitle } from "./nodeWords";
import { Space, type Insets } from "./Space";

const AROUND: Insets = { top: 20, right: 20, bottom: 20, left: 20 };
export function GraphCanvas({ graph, specs, problems, diff, chosen, active, insets = AROUND, own = false, onChoose }: { graph: Graph; specs: ReadonlyMap<string, NodeSpec>; problems: readonly Problem[]; diff: Diff | null; chosen: string | null; active: string | null; /** What other panels cover of it. */ insets?: Insets; /** It has the page for itself. */ own?: boolean; onChoose(id: string | null): void }) {
  const { l, locale } = useTr(), plan = useMemo(() => layout(graph), [graph]);
  // A changed value alone must not move the view, a changed workflow may.
  const shape = `${Object.keys(graph).join()}|${plan.width}`, bad = useMemo(() => new Set(problems.flatMap((row) => row.nodeId ? [row.nodeId] : [])), [problems]), fresh = useMemo(() => new Set(diff ? [...diff.added, ...diff.changed.map((row) => row.node)] : []), [diff]);
  return <div className="xn-cu-bench" style={{ "--ratio": (plan.width / plan.height).toFixed(2) } as CSSProperties}>
    <Space label={l(`节点图，${plan.nodes.length} 个节点`, `Node graph with ${plan.nodes.length} nodes`)} about={shape} focus={chosen} dark insets={insets} own={own} onEmpty={() => onChoose(null)}>
      <div className="xn-cu-bench__plane" style={{ width: plan.width, height: plan.height }}>
        <svg width={plan.width} height={plan.height} aria-hidden="true">{plan.beams.map((beam) => {
          const type = specs.get(graph[beam.from]!.class_type)?.outputs[beam.slot]?.type ?? "", near = chosen === beam.from || chosen === beam.to, color = beamColor(type);
          return <g key={`${beam.to}-${beam.input}`} stroke={color} data-dim={(chosen !== null && !near) || undefined}><path d={beam.path} strokeWidth="6" opacity=".13" /><path d={beam.path} strokeWidth={near ? 2.2 : 1.4} /><circle cx={beam.x1} cy={beam.y1} r="2.6" fill={color} /><circle cx={beam.x2} cy={beam.y2} r="2.6" fill={color} /></g>;
        })}</svg>
        {plan.nodes.map((node) => <button key={node.id} type="button" className="xn-cu-node" data-station={node.id} style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: node.height }} aria-pressed={chosen === node.id} data-bad={bad.has(node.id) || undefined} data-new={fresh.has(node.id) || undefined} data-active={active === node.id || undefined} data-unknown={(specs.size > 0 && !specs.has(graph[node.id]!.class_type)) || undefined} onClick={() => onChoose(node.id)}>
          <strong>{nodeTitle(graph, node.id, specs, locale)}</strong>{node.inputs.map((input) => <small key={input.name}>{inputName(input.name, locale)}</small>)}
        </button>)}
      </div>
    </Space>
  </div>;
}
