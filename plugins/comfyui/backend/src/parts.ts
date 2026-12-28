/**
 * A workflow cut where one sampling hands its finished picture to the next, so that the memory can be cleared in
 * between: every part saves what the one behind it loads. Parts can be joined again, so nobody keeps the whole beside
 * them, and it does not matter which models or how many samplings there are.
 */
import { Bench, fuse, HANDED, pictureOf, sweep } from "./compose.ts";
import { isLink, type Graph } from "./graph.ts";
import type { NodeTable } from "./nodes.ts";
import { consumers, readStages, upstream } from "./passes.ts";

/** Tells the two ends of a cut from the user's own pictures and results. */
export const FROM = "From the stage before", SAVED = "xueness/relay";
const isLoader = (graph: Graph, id: string): boolean => graph[id]!.class_type === "LoadImage" && graph[id]!._meta?.title === FROM;

function cut(graph: Graph, table: NodeTable | null): [Graph, Graph] | null {
  const stages = readStages(graph, table), samples = stages.filter((stage) => stage.kind === "sample");
  // Several pictures go through one workflow side by side; only one of them could be handed on.
  if (samples.some((stage) => stage.settings.some((row) => row.key === "batch" && Number(row.value) > 1))) return null;
  for (const [at, next] of samples.slice(1).entries()) {
    const link = pictureOf(graph, stages, samples[at]!.id), before = link && upstream(graph, link[0]);
    if (!link || !before || before.has(next.id) || !upstream(graph, next.id).has(link[0])) continue;
    const behind = new Bench(graph), loaded = behind.add("LoadImage", { image: HANDED }, FROM), front = new Bench(Object.fromEntries(Object.entries(graph).filter(([id]) => before.has(id))));
    for (const { id, input } of consumers(graph, link)) { if (before.has(id)) continue; if (/^Preview/u.test(graph[id]!.class_type)) delete behind.graph[id]; else behind.graph[id]!.inputs[input] = [...loaded]; }
    const after = sweep(behind.graph, table);
    // Whatever is still drawn there needs more of the first part than its picture.
    if (samples.slice(0, at + 1).some((stage) => after[stage.id])) continue;
    front.add("SaveImage", { images: [...link], filename_prefix: SAVED }, "Save");
    return [front.graph, after];
  }
  return null;
}

/** One part where nothing can be cut. */
export function split(graph: Graph, table: NodeTable | null): Graph[] {
  const out: Graph[] = [];
  for (let rest = graph; ;) { const found = out.length < 8 ? cut(rest, table) : null; if (!found) return [...out, rest]; out.push(found[0]); rest = found[1]; }
}

/** A part that loads what the one before it left in ComfyUI's input folder. */
export const handTo = (part: Graph, name: string): Graph => Object.fromEntries(Object.entries(part).map(([id, node]) => [id, isLoader(part, id) ? { ...node, inputs: { ...node.inputs, image: name } } : node]));

export function join(parts: readonly Graph[]): Graph {
  const [first, ...rest] = parts;
  let bench = new Bench(first ?? {});
  for (const part of rest) {
    const save = Object.keys(bench.graph).find((id) => bench.graph[id]!.class_type === "SaveImage" && String(bench.graph[id]!.inputs.filename_prefix).startsWith(SAVED)), from = save && bench.graph[save]!.inputs.images, loader = Object.keys(part).find((id) => isLoader(part, id));
    if (!save || !isLink(from) || !loader) return part;
    const at = bench.graft(part), loaded = at([loader, 0]);
    delete bench.graph[save];
    bench.rewire(loaded, from);
    delete bench.graph[loaded[0]];
    bench = new Bench(fuse(bench.graph));
  }
  return bench.graph;
}
