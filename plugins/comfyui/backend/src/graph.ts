/**
 * Workflows in ComfyUI's API format (`{ "<id>": { class_type, inputs } }`), a small builder, and the edit operations
 * a text model or the panel may apply. An operation either applies completely or the whole edit is refused, so a
 * half-changed workflow never exists.
 */
import { ComfyError, isDict, type Dict } from "./types.ts";

export type Link = [string, number];
export interface GraphNode { class_type: string; inputs: Dict; _meta?: { title?: string } }
export type Graph = Record<string, GraphNode>;

export const MAX_NODES = 400;
const NODE_ID = /^[A-Za-z0-9_:.-]{1,64}$/u;

export const isLink = (value: unknown): value is Link =>
  Array.isArray(value) && value.length === 2 && (typeof value[0] === "string" || typeof value[0] === "number") && Number.isInteger(value[1]) && (value[1] as number) >= 0;

/** The form ComfyUI takes: a value that is itself a list is wrapped, or it would be read as a connection. */
export const forComfy = (graph: Graph): Graph => Object.fromEntries(Object.entries(graph).map(([id, node]) => [id, { ...node, inputs: Object.fromEntries(Object.entries(node.inputs).map(([name, value]) => [name, Array.isArray(value) && !isLink(value) ? { __value__: value } : value])) }]));

export const cloneGraph = (graph: Graph): Graph => structuredClone(graph);

/** Accept only a plain API-format workflow. Ids are normalised to strings, as ComfyUI does. */
export function readGraph(value: unknown): Graph {
  const refuse = (zh: string, en: string): never => { throw new ComfyError(400, "bad_workflow", zh, en); };
  if (!isDict(value)) return refuse("工作流必须是 JSON 对象", "The workflow must be a JSON object");
  const entries = Object.entries(value);
  if (entries.length === 0) return refuse("工作流里没有节点", "The workflow has no nodes");
  if (entries.length > MAX_NODES) return refuse(`工作流超过 ${MAX_NODES} 个节点`, `The workflow has more than ${MAX_NODES} nodes`);
  const graph: Graph = {};
  for (const [id, node] of entries) {
    if (!NODE_ID.test(id)) return refuse(`节点编号无效：${id.slice(0, 40)}`, `Invalid node id: ${id.slice(0, 40)}`);
    if (!isDict(node) || typeof node.class_type !== "string" || !node.class_type) return refuse(`节点 ${id} 没有类型`, `Node ${id} has no type`);
    const inputs: Dict = {};
    for (const [name, input] of Object.entries(isDict(node.inputs) ? node.inputs : {})) inputs[name] = isLink(input) ? [String(input[0]), input[1]] : input;
    const title = isDict(node._meta) && typeof node._meta.title === "string" ? node._meta.title.slice(0, 120) : null;
    graph[id] = { class_type: node.class_type, inputs, ...(title ? { _meta: { title } } : {}) };
  }
  return graph;
}

/** Builds a workflow node by node; `add` returns a function that names one of the node's outputs. */
export class GraphBuilder {
  readonly graph: Graph = {};
  private next = 1;
  add(classType: string, inputs: Dict, title?: string): (slot?: number) => Link {
    const id = String(this.next);
    this.next += 1;
    const used: Dict = {};
    for (const [name, value] of Object.entries(inputs)) if (value !== undefined) used[name] = value;
    this.graph[id] = { class_type: classType, inputs: used, ...(title ? { _meta: { title } } : {}) };
    return (slot = 0) => [id, slot];
  }
}

export const linksOf = (node: GraphNode): { input: string; from: Link }[] =>
  Object.entries(node.inputs).flatMap(([input, value]) => isLink(value) ? [{ input, from: value }] : []);

/** Ids in execution order; `cycle` lists ids that wait for each other. */
export function order(graph: Graph): { sorted: string[]; cycle: string[] } {
  const waiting = new Map(Object.entries(graph).map(([id, node]) => [id, new Set(linksOf(node).map((link) => link.from[0]).filter((from) => from in graph))]));
  const sorted: string[] = [];
  while (waiting.size > 0) {
    const ready = [...waiting].filter(([, needs]) => needs.size === 0).map(([id]) => id);
    if (ready.length === 0) {
      // Nodes that only wait for the ring, without being part of it, are not the problem.
      for (let shrunk = true; shrunk;) {
        shrunk = false;
        for (const id of [...waiting.keys()]) if (![...waiting.values()].some((needs) => needs.has(id))) { waiting.delete(id); shrunk = true; }
      }
      return { sorted, cycle: [...waiting.keys()] };
    }
    for (const id of ready) { sorted.push(id); waiting.delete(id); }
    for (const needs of waiting.values()) for (const id of ready) needs.delete(id);
  }
  return { sorted, cycle: [] };
}

export type EditOp =
  | { op: "set"; node: string; input: string; value: unknown }
  | { op: "add"; id: string; class_type: string; inputs?: Dict; title?: string }
  | { op: "remove"; node: string }
  | { op: "connect"; from: string; slot: number; to: string; input: string }
  | { op: "disconnect"; node: string; input: string };

export const MAX_OPS = 60;

/** Read operations as a model writes them. Unknown operations are an error, never ignored. */
export function readOps(value: unknown): EditOp[] {
  const refuse = (index: number, reason: string): never => { throw new ComfyError(422, "bad_edit", `第 ${index + 1} 步修改无效：${reason}`, `Edit ${index + 1} is invalid: ${reason}`); };
  if (!Array.isArray(value)) throw new ComfyError(422, "bad_edit", "修改必须是一个列表", "Edits must be a list");
  if (value.length > MAX_OPS) throw new ComfyError(422, "bad_edit", `一次最多 ${MAX_OPS} 步修改`, `At most ${MAX_OPS} edits at once`);
  return value.map((raw, index): EditOp => {
    if (!isDict(raw)) return refuse(index, "not an object");
    const id = (key: string): string => {
      const found = raw[key];
      const name = typeof found === "number" ? String(found) : found;
      return typeof name === "string" && NODE_ID.test(name) ? name : refuse(index, `"${key}" must be a node id`);
    };
    const name = (key: string): string => { const found = raw[key]; return typeof found === "string" && found ? found : refuse(index, `"${key}" is missing`); };
    switch (raw.op) {
      case "set": if (raw.value === undefined) return refuse(index, '"value" is missing'); return { op: "set", node: id("node"), input: name("input"), value: raw.value };
      case "add": return { op: "add", id: id("id"), class_type: name("class_type"), ...(isDict(raw.inputs) ? { inputs: raw.inputs } : {}), ...(typeof raw.title === "string" ? { title: raw.title.slice(0, 120) } : {}) };
      case "remove": return { op: "remove", node: id("node") };
      case "connect": { const slot = raw.slot ?? 0; return Number.isInteger(slot) && (slot as number) >= 0 ? { op: "connect", from: id("from"), slot: slot as number, to: id("to"), input: name("input") } : refuse(index, '"slot" must be 0 or more'); }
      case "disconnect": return { op: "disconnect", node: id("node"), input: name("input") };
      default: return refuse(index, `unknown op ${JSON.stringify(raw.op)}`);
    }
  });
}

/** Apply every operation to a copy, or refuse them all. */
export function applyOps(source: Graph, ops: readonly EditOp[]): Graph {
  const graph = cloneGraph(source);
  const need = (id: string, index: number): GraphNode => graph[id] ?? (() => { throw new ComfyError(422, "bad_edit", `第 ${index + 1} 步修改提到不存在的节点 ${id}`, `Edit ${index + 1} names node ${id}, which does not exist`); })();
  ops.forEach((op, index) => {
    switch (op.op) {
      case "set": need(op.node, index).inputs[op.input] = isLink(op.value) ? [String(op.value[0]), op.value[1]] : op.value; break;
      case "add":
        if (graph[op.id]) throw new ComfyError(422, "bad_edit", `第 ${index + 1} 步要新增的节点 ${op.id} 已经存在`, `Edit ${index + 1} adds node ${op.id}, which already exists`);
        graph[op.id] = { class_type: op.class_type, inputs: Object.fromEntries(Object.entries(op.inputs ?? {}).map(([key, value]) => [key, isLink(value) ? [String(value[0]), value[1]] : value])), ...(op.title ? { _meta: { title: op.title } } : {}) };
        break;
      case "remove":
        need(op.node, index);
        delete graph[op.node];
        // Links from the removed node go with it; validation then names every input left open.
        for (const node of Object.values(graph)) for (const link of linksOf(node)) if (link.from[0] === op.node) delete node.inputs[link.input];
        break;
      case "connect": need(op.from, index); need(op.to, index).inputs[op.input] = [op.from, op.slot]; break;
      case "disconnect": delete need(op.node, index).inputs[op.input]; break;
    }
  });
  if (Object.keys(graph).length === 0) throw new ComfyError(422, "bad_edit", "修改后工作流没有节点了", "The edits would leave no nodes");
  return graph;
}

/** What changed between two workflows, for the panel's highlights and the plan's summary. */
export function diffGraph(before: Graph, after: Graph): { added: string[]; removed: string[]; changed: { node: string; input: string }[] } {
  const added = Object.keys(after).filter((id) => !(id in before)), removed = Object.keys(before).filter((id) => !(id in after));
  const changed: { node: string; input: string }[] = [];
  for (const [id, node] of Object.entries(after)) {
    const old = before[id];
    if (!old) continue;
    for (const input of new Set([...Object.keys(old.inputs), ...Object.keys(node.inputs)])) {
      if (JSON.stringify(old.inputs[input]) !== JSON.stringify(node.inputs[input])) changed.push({ node: id, input });
    }
  }
  return { added, removed, changed };
}
