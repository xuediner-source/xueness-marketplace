/** The same workflow as nodes, for those who know them: look at it, open a node, add and remove some. */
import { useEffect, useMemo, useState } from "react";
import { ListTree, Plus } from "lucide-react";
import { api, type Graph, type NodeSpec } from "./api";
import type { Bench } from "./bench";
import { GraphCanvas } from "./GraphCanvas";
import { useTr } from "./i18n";
import { NodeFinder } from "./NodeFinder";
import { NodeInspector } from "./NodeInspector";
import { nodeTitle } from "./nodeWords";
import { remember, useMemory, useStudio } from "./studio";
import type { Insets } from "./Space";
import { IconButton, useSize } from "./ui";

const known = new Map<string, NodeSpec>();
/** Definitions of the nodes in use, asked for once each. */
export function useSpecs(graph: Graph | null): ReadonlyMap<string, NodeSpec> {
  const names = useMemo(() => [...new Set(Object.values(graph ?? {}).map((node) => node.class_type))].sort(), [graph]), key = names.join(), [, redraw] = useState(0), { status } = useStudio(), size = status.engine.nodes;
  useEffect(() => {
    if (size === null) return;
    let live = true;
    void Promise.all(names.filter((name) => !known.has(name)).map(async (name) => { const { nodes } = await api.nodes(name); const found = nodes.find((row) => row.name === name); if (found) known.set(name, found); })).then(() => { if (live) redraw((now) => now + 1); }, () => undefined);
    return () => { live = false; };
  }, [key, size]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for `names`
  return known;
}

/** `over`: it has the whole canvas, and these are the pixels other panels cover of it. */
export function NodeBench({ bench, active, over = null }: { bench: Bench; active: string | null; over?: Insets | null }) {
  const { l, locale } = useTr(), { status } = useStudio(), { node: chosen } = useMemory(), specs = useSpecs(bench.graph), [list, setList] = useState(false), [adding, setAdding] = useState(false), [panel, setPanel] = useState<HTMLElement | null>(null), covered = useSize(panel).height, graph = bench.graph!, choose = (id: string | null): void => remember({ node: id }), on = status.engine.state === "running";
  const remove = (id: string): void => { const { [id]: _gone, ...rest } = graph; choose(null); bench.put(Object.fromEntries(Object.entries(rest).map(([key, node]) => [key, { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).filter(([, value]) => !(Array.isArray(value) && value[0] === id))) }]))); };
  const add = (spec: NodeSpec): void => { known.set(spec.name, spec); const id = String(Math.max(0, ...Object.keys(graph).map((key) => Number.parseInt(key, 10) || 0)) + 1); setAdding(false); bench.put({ ...graph, [id]: { class_type: spec.name, inputs: Object.fromEntries(spec.inputs.filter((input) => input.default !== undefined && input.default !== null && !input.dynamic).map((input) => [input.name, input.default])) } }, { added: [id], removed: [], changed: [] }); choose(id); };
  return <div className="xn-cu-nodes" data-over={over ? true : undefined}>
    <div className="xn-cu-nodes__bar" style={over ? { top: over.top, left: over.left, right: over.right } : undefined}><small>{l(`${Object.keys(graph).length} 个节点`, `${Object.keys(graph).length} nodes`)}</small>
      <IconButton label={l("加一个节点", "Add a node")} disabled={!on} onClick={() => setAdding(true)}><Plus size={15} aria-hidden="true" /></IconButton><IconButton label={l("用列表看", "Show as a list")} aria-pressed={list} onClick={() => setList(!list)}><ListTree size={15} aria-hidden="true" /></IconButton></div>
    {list ? <ol className="xn-cu-nodelist">{Object.entries(graph).map(([id, node]) => <li key={id}><button type="button" aria-pressed={chosen === id} onClick={() => choose(id)}><span>{nodeTitle(graph, id, specs, locale)}</span><code>{node.class_type}</code></button></li>)}</ol>
      : <GraphCanvas graph={graph} specs={specs} problems={bench.problems} diff={bench.diff} chosen={chosen} active={active} {...(over ? { own: true, insets: { ...over, top: over.top + 40, bottom: over.bottom + (chosen ? covered + 12 : 24) } } : {})} onChoose={choose} />}
    <div ref={setPanel} className="xn-cu-nodes__panel" style={over ? { left: over.left, right: over.right, bottom: over.bottom } : undefined}>{chosen && graph[chosen] ? <NodeInspector graph={graph} id={chosen} specs={specs} problems={bench.problems} onChange={(next) => bench.put(next)} onRemove={remove} />
      : <p className="xn-cu-hint">{on ? over ? l("点一个节点看它的设置。拖动移动，滚轮缩放。", "Click a node for its settings. Drag to move, scroll to zoom.") : l("点一个节点看它的设置。拖动移动，按住 Ctrl 滚动缩放。", "Click a node for its settings. Drag to move, hold Ctrl and scroll to zoom.") : l("ComfyUI 运行起来以后，可以在这里改节点。", "Nodes can be changed here once ComfyUI is running.")}</p>}</div>
    {adding && <NodeFinder onClose={() => setAdding(false)} onPick={add} />}
  </div>;
}
