/**
 * Turn a workflow saved by ComfyUI's editor into the API format it runs. Editor files keep values by position and
 * group nodes into subgraphs; the running installation's node definitions say which value belongs to which input.
 * Written from the published file format, not from ComfyUI's own (GPL) converter.
 */
import { linksOf, MAX_NODES, readGraph, type Graph, type Link } from "./graph.ts";
import { activeInputs, isValueType, isWidget, type NodeTable } from "./nodes.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

export interface ModelHint { name: string; folder: string; url: string }
export interface Converted { graph: Graph; models: ModelHint[]; notes: string[] }

interface EdNode { id: string; type: string; mode: number; inputs: Dict[]; outputs: Dict[]; values: unknown; title: string | null; raw: Dict }
interface EdLink { from: string; slot: number; to: string; toSlot: number }
interface EdGraph { nodes: Map<string, EdNode>; links: Map<string, EdLink>; inputs: Dict[]; outputs: Dict[] }
/** A graph in use: the root, or a subgraph inside one of its parent's nodes. */
interface Scope { graph: EdGraph; prefix: string; parent: { scope: Scope; node: EdNode } | null; depth: number }

const MUTED = 2, BYPASSED = 4, INPUT_NODE = "-10", OUTPUT_NODE = "-20", MAX_DEPTH = 12;
const DECORATION = new Set(["Note", "MarkdownNote", "PrimitiveNode", "Reroute"]);
/** They show something in the editor and save nothing. */
const VIEWERS = new Set(["ImageCompare", "PreviewAny"]);
/** The companion value editors store after a seed. */
const CONTROL = new Set(["fixed", "increment", "decrement", "randomize"]);

const rows = (value: unknown): Dict[] => Array.isArray(value) ? value.filter(isDict) : [];
const str = (value: unknown): string | null => typeof value === "string" ? value : null;

function readEditorGraph(raw: Dict): EdGraph {
  const nodes = new Map<string, EdNode>(), links = new Map<string, EdLink>();
  for (const node of rows(raw.nodes)) {
    const id = String(node.id);
    nodes.set(id, { id, type: str(node.type) ?? "", mode: Number(node.mode) || 0, inputs: rows(node.inputs), outputs: rows(node.outputs), values: node.widgets_values, title: str(node.title), raw: node });
  }
  if (Array.isArray(raw.links)) for (const link of raw.links as unknown[]) {
    if (Array.isArray(link)) links.set(String(link[0]), { from: String(link[1]), slot: Number(link[2]) || 0, to: String(link[3]), toSlot: Number(link[4]) || 0 });
    else if (isDict(link)) links.set(String(link.id), { from: String(link.origin_id), slot: Number(link.origin_slot) || 0, to: String(link.target_id), toSlot: Number(link.target_slot) || 0 });
  }
  return { nodes, links, inputs: rows(raw.inputs), outputs: rows(raw.outputs) };
}

export const isEditorFormat = (value: unknown): value is Dict => isDict(value) && Array.isArray(value.nodes) && (Array.isArray(value.links) || isDict(value.definitions));

/** A plain value travelling along a link (from a primitive or a promoted setting), as opposed to a connection. */
interface Carried { value: unknown }
type Source = Link | Carried | null;
const isCarried = (source: Source): source is Carried => source !== null && !Array.isArray(source);

export function convertWorkflow(value: unknown, table: NodeTable): Converted {
  if (!isEditorFormat(value)) {
    // Files exported for the API, or the `prompt` block a picture carries.
    const plain = isDict(value) && isDict(value.prompt) ? value.prompt : value;
    return { graph: prune(readGraph(plain), table), models: [], notes: [] };
  }
  const subgraphs = new Map<string, EdGraph>(), models = new Map<string, ModelHint>(), notes: string[] = [];
  const definitions = isDict(value.definitions) ? rows(value.definitions.subgraphs) : [];
  for (const row of definitions) if (typeof row.id === "string") subgraphs.set(row.id, readEditorGraph(row));
  const graph: Graph = {}, scopes = new Map<string, Scope>();
  const inner = (scope: Scope, node: EdNode): Scope | null => {
    const found = subgraphs.get(node.type);
    if (!found) return null;
    const key = `${scope.prefix}${node.id}:`;
    if (scope.depth >= MAX_DEPTH) throw new ComfyError(422, "bad_workflow", "工作流的子图套得太深", "The workflow nests subgraphs too deeply");
    if (!scopes.has(key)) scopes.set(key, { graph: found, prefix: key, parent: { scope, node }, depth: scope.depth + 1 });
    return scopes.get(key)!;
  };

  /** Values set on a subgraph's own node, by input name. */
  const promoted = (node: EdNode): Map<string, unknown> => {
    const named = new Map<string, unknown>();
    const proxies = isDict(node.raw.properties) && Array.isArray(node.raw.properties.proxyWidgets) ? node.raw.properties.proxyWidgets as unknown[] : null;
    if (!Array.isArray(node.values)) return named;
    const values = [...node.values as unknown[]];
    // Values follow the order of the subgraph's own inputs; the node may show only some of them.
    const names = proxies ? proxies.map((pair) => Array.isArray(pair) && String(pair[0]) === "-1" ? String(pair[1]) : null) : (subgraphs.get(node.type)?.inputs ?? []).filter((input) => isValueType(String(input.type)) || String(input.type).startsWith("COMFY_DYNAMICCOMBO")).map((input) => String(input.name));
    for (const name of names) { const item = values.shift(); if (name !== null && item !== undefined) named.set(name, item); }
    return named;
  };

  const follow = (scope: Scope, linkId: unknown, hops = 0): Source => {
    const link = linkId === null || linkId === undefined ? undefined : scope.graph.links.get(String(linkId));
    if (!link || hops > 200) return null;
    if (link.from === INPUT_NODE) {
      const name = str(scope.graph.inputs[link.slot]?.name), parent = scope.parent;
      if (name === null || !parent) return null;
      const outer = parent.node.inputs.find((input) => input.name === name);
      if (outer && outer.link !== null && outer.link !== undefined) return follow(parent.scope, outer.link, hops + 1);
      const set = promoted(parent.node);
      return set.has(name) ? { value: set.get(name) } : null;
    }
    const node = scope.graph.nodes.get(link.from);
    if (!node || node.mode === MUTED) return null;
    if (node.type === "Reroute") return follow(scope, node.inputs[0]?.link, hops + 1);
    if (node.type === "PrimitiveNode") return Array.isArray(node.values) && node.values.length ? { value: node.values[0] } : null;
    if (node.mode === BYPASSED) {
      // A bypassed node hands on its first input of the same type; an input may take several, as in "IMAGE,MASK".
      const type = str(node.outputs[link.slot]?.type) ?? "", fits = (taken: unknown): boolean => taken === "*" || typeof taken === "string" && taken.split(",").some((one) => type.split(",").includes(one)), same = [node.inputs[link.slot], ...node.inputs].find((input) => input && !isDict(input.widget) && fits(input.type));
      return same ? follow(scope, same.link, hops + 1) : null;
    }
    const child = inner(scope, node);
    if (!child) return [scope.prefix + node.id, link.slot];
    const out = [...child.graph.links.values()].find((row) => row.to === OUTPUT_NODE && row.toSlot === link.slot), key = out ? [...child.graph.links].find(([, row]) => row === out)?.[0] : undefined;
    return key === undefined ? null : follow(child, key, hops + 1);
  };

  const visit = (scope: Scope): void => {
    for (const node of scope.graph.nodes.values()) {
      if (DECORATION.has(node.type) || node.mode === MUTED || node.mode === BYPASSED) continue;
      const properties = isDict(node.raw.properties) ? node.raw.properties : {};
      for (const model of rows(properties.models)) if (typeof model.name === "string" && typeof model.url === "string" && typeof model.directory === "string") models.set(`${model.directory}/${model.name}`, { name: model.name, folder: model.directory, url: model.url.replace(/\?download=true$/u, "") });
      const child = inner(scope, node);
      if (child) { visit(child); continue; }
      if (Object.keys(graph).length >= MAX_NODES) throw new ComfyError(422, "bad_workflow", `工作流超过 ${MAX_NODES} 个节点`, `The workflow has more than ${MAX_NODES} nodes`);
      const id = scope.prefix + node.id, inputs: Dict = placeValues(node, table);
      if (!table.has(node.type)) notes.push(node.type);
      for (const input of node.inputs) {
        const name = str(input.name);
        if (name === null || input.link === null || input.link === undefined) continue;
        const source = follow(scope, input.link);
        if (isCarried(source)) inputs[name] = source.value;
        else if (source) inputs[name] = source;
        // An unconnected end inside a subgraph keeps the value the node itself shows.
        else if (!isDict(input.widget)) delete inputs[name];
      }
      graph[id] = { class_type: node.type, inputs, ...(node.title ? { _meta: { title: node.title.slice(0, 120) } } : {}) };
    }
  };
  visit({ graph: readEditorGraph(value), prefix: "", parent: null, depth: 0 });
  // Values may still name nodes that were muted away.
  for (const node of Object.values(graph)) for (const link of linksOf(node)) if (!graph[link.from[0]]) delete node.inputs[link.input];
  if (Object.keys(graph).length === 0) throw new ComfyError(422, "bad_workflow", "工作流里没有可以运行的节点", "The workflow has no node that can run");
  const pruned = prune(graph, table), used = new Set(Object.values(pruned).flatMap((node) => Object.values(node.inputs).filter((item): item is string => typeof item === "string")));
  return { graph: pruned, notes: [...new Set(notes)], models: [...models.values()].filter((model) => [...used].some((name) => name === model.name || name.endsWith(`/${model.name}`) || name.endsWith(`\\${model.name}`))) };
}

/** Values by position → values by name. Named values (some extensions) are taken as they are. */
function placeValues(node: EdNode, table: NodeTable): Dict {
  if (isDict(node.values)) return Object.fromEntries(Object.entries(node.values).filter(([key]) => key !== "videopreview"));
  const values = Array.isArray(node.values) ? [...node.values as unknown[]] : [], inputs: Dict = {}, spec = table.get(node.type);
  if (!spec) {
    for (const input of node.inputs) if (isDict(input.widget) && typeof input.name === "string") { inputs[input.name] = values.shift(); if (CONTROL.has(String(values[0]))) values.shift(); }
    return inputs;
  }
  const seen = new Set<string>();
  // Choosing a dynamic option brings new inputs right after it, so the list is worked out again after each value.
  for (let guard = 0; guard < 400 && values.length; guard += 1) {
    const next = activeInputs(spec, inputs).find((input) => !seen.has(input.name) && isWidget(input));
    if (!next) break;
    seen.add(next.name);
    const item = values.shift();
    if (item !== undefined && item !== null) inputs[next.name] = item;
    if ((next.control || next.type === "INT") && CONTROL.has(String(values[0]))) values.shift();
  }
  return inputs;
}

/** Only what leads to a saved result; leftovers on an editor canvas would be checked for nothing. */
export function prune(graph: Graph, table: NodeTable): Graph {
  const saves = (node: Graph[string]): boolean => table.get(node.class_type)?.output === true && !VIEWERS.has(node.class_type);
  if (!Object.values(graph).some(saves)) return graph;
  const wanted = new Set<string>(), queue = Object.entries(graph).filter(([, node]) => saves(node) || !table.has(node.class_type)).map(([id]) => id);
  while (queue.length) {
    const id = queue.pop()!;
    if (wanted.has(id) || !graph[id]) continue;
    wanted.add(id);
    for (const link of linksOf(graph[id])) queue.push(link.from[0]);
  }
  return Object.fromEntries(Object.entries(graph).filter(([id]) => wanted.has(id)));
}
