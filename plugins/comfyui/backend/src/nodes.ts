/**
 * Node definitions as the running ComfyUI reports them (`GET /object_info`), read into one shape.
 *
 * Definitions come from the installation in use, so what the plugin offers, checks and tells a text model always
 * matches the user's version and custom nodes. Three newer input kinds need care, because a workflow writes them as
 * `parent.child` keys: dynamic combos (a choice that brings its own inputs), growing lists of inputs, and inputs
 * that take whatever type is connected.
 */
import { isDict, type Dict } from "./types.ts";

export type Scalar = string | number | boolean;
export interface InputSpec {
  name: string;
  /** Comma-separated accepted types; `*` accepts any. A choice list is `COMBO`. */
  type: string;
  required: boolean;
  options?: Scalar[];
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  multiline?: boolean;
  tooltip?: string;
  /** A picture the editor draws on the node; it holds no setting. */
  viewOnly?: boolean;
  /** A value that only a connection can give. */
  connectOnly?: boolean;
  /** This text field names a file the user uploads. */
  upload?: "image" | "video" | "audio";
  /** Has a seed-style "after generate" companion value in editor-format workflows. */
  control?: boolean;
  dynamic?: { key: string; inputs: InputSpec[] }[];
  grows?: { names: string[] | null; prefix: string; min: number; max: number; type: string };
}
export interface NodeSpec {
  name: string;
  title: string;
  description: string;
  category: string;
  inputs: InputSpec[];
  outputs: { type: string; name: string }[];
  output: boolean;
  module: string;
  /** Calls a paid online service. */
  paid: boolean;
  deprecated: boolean;
}
export type NodeTable = ReadonlyMap<string, NodeSpec>;

const WIDGETS = new Set(["INT", "FLOAT", "STRING", "BOOLEAN", "COMBO", "COLOR"]);
export const isValueType = (type: string): boolean => type.split(",").every((item) => WIDGETS.has(item.trim()));
/** Whether this input is a value the user sets, rather than something to connect. An extension's own editor counts: it brings a default. */
export const isWidget = (spec: InputSpec): boolean => !spec.connectOnly && (spec.viewOnly === true || spec.dynamic !== undefined || spec.options !== undefined || spec.default !== undefined || isValueType(spec.type));

const num = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const clip = (value: unknown, max: number): string => typeof value === "string" ? value.slice(0, max) : "";

function readGroup(group: unknown, required: boolean, prefix = ""): InputSpec[] {
  if (!isDict(group)) return [];
  return Object.entries(group).flatMap(([name, raw]): InputSpec[] => {
    if (!Array.isArray(raw)) return [];
    const [kind, settings] = raw as [unknown, unknown];
    const options = isDict(settings) ? settings : {};
    const spec: InputSpec = { name: prefix + name, type: typeof kind === "string" ? kind : "COMBO", required };
    if (Array.isArray(kind)) spec.options = kind.filter((item): item is Scalar => ["string", "number", "boolean"].includes(typeof item));
    else if (kind === "COMBO") spec.options = Array.isArray(options.options) ? options.options as Scalar[] : [];
    else if (kind === "COMFY_MATCHTYPE_V3") {
      const allowed = isDict(options.template) ? options.template.allowed_types : null;
      spec.type = typeof allowed === "string" && allowed ? allowed : "*";
    } else if (kind === "COMFY_DYNAMICCOMBO_V3") {
      spec.type = "COMBO";
      const choices = Array.isArray(options.options) ? options.options.filter(isDict) : [];
      spec.dynamic = choices.map((choice) => {
        const inner = isDict(choice.inputs) ? choice.inputs : {};
        return { key: String(choice.key), inputs: [...readGroup(inner.required, true, `${prefix}${name}.`), ...readGroup(inner.optional, false, `${prefix}${name}.`)] };
      });
      spec.options = spec.dynamic.map((choice) => choice.key);
      if (options.hidden === true) return [];
    } else if (kind === "COMFY_AUTOGROW_V3") {
      const template = isDict(options.template) ? options.template : {};
      const inner = isDict(template.input) ? template.input : {};
      const first = [...readGroup(inner.required, true), ...readGroup(inner.optional, false)][0];
      const names = Array.isArray(template.names) ? template.names.map(String) : null;
      spec.type = first?.type ?? "*";
      spec.grows = { names, prefix: clip(template.prefix, 60), min: num(template.min) ?? 0, max: names ? names.length : num(template.max) ?? 50, type: first?.type ?? "*" };
      spec.required = spec.grows.min > 0;
    } else if (kind === "COMFY_DYNAMICGROUP_V3") spec.required = false;
    if (options.default !== undefined) spec.default = options.default;
    const min = num(options.min), max = num(options.max), step = num(options.step);
    if (min !== undefined) spec.min = min;
    if (max !== undefined) spec.max = max;
    if (step !== undefined) spec.step = step;
    if (options.multiline === true) spec.multiline = true;
    if (options.forceInput === true && options.socketless !== true) spec.connectOnly = true;
    if (options.socketless === true && spec.default === undefined && !spec.options) spec.viewOnly = true;
    if (options.control_after_generate) spec.control = true;
    const tooltip = clip(options.tooltip, 400);
    if (tooltip) spec.tooltip = tooltip;
    if (options.image_upload === true) spec.upload = "image";
    if (options.video_upload === true) spec.upload = "video";
    if (options.audio_upload === true) spec.upload = "audio";
    return [spec];
  });
}

export function readNode(name: string, raw: unknown): NodeSpec | null {
  if (!isDict(raw) || !isDict(raw.input)) return null;
  const outputs = Array.isArray(raw.output) ? raw.output : [], names = Array.isArray(raw.output_name) ? raw.output_name : [];
  return {
    name, title: clip(raw.display_name, 120) || name, description: clip(raw.description, 600), category: clip(raw.category, 160),
    inputs: [...readGroup(raw.input.required, true), ...readGroup(raw.input.optional, false)],
    // An output may itself be a list of choices; that is a COMBO. A matched type is unknown until it is connected.
    outputs: outputs.map((type, index) => ({ type: typeof type === "string" ? (type === "COMFY_MATCHTYPE_V3" ? "*" : type) : "COMBO", name: typeof names[index] === "string" ? names[index] as string : `out ${index}` })),
    output: raw.output_node === true, module: clip(raw.python_module, 160), paid: raw.api_node === true, deprecated: raw.deprecated === true,
  };
}

export function readNodes(raw: unknown): NodeTable {
  const table = new Map<string, NodeSpec>();
  if (isDict(raw)) for (const [name, value] of Object.entries(raw)) { const spec = readNode(name, value); if (spec) table.set(name, spec); }
  return table;
}

/** The inputs a node has once its dynamic choices are made, including grown ones that are in use. */
export function activeInputs(spec: NodeSpec, values: Dict): InputSpec[] {
  const expand = (inputs: readonly InputSpec[]): InputSpec[] => inputs.flatMap((input) => {
    if (input.dynamic) {
      const chosen = values[input.name] ?? input.default ?? input.dynamic[0]?.key;
      return [input, ...expand(input.dynamic.find((choice) => choice.key === chosen)?.inputs ?? [])];
    }
    if (!input.grows) return [input];
    const grow = input.grows, stem = `${input.name}.`;
    const allowed = (key: string): boolean => {
      const tail = key.slice(stem.length);
      return grow.names ? grow.names.includes(tail) : tail.startsWith(grow.prefix) && /^\d+$/u.test(tail.slice(grow.prefix.length));
    };
    const used = Object.keys(values).filter((key) => key.startsWith(stem) && allowed(key));
    const base = Array.from({ length: grow.min }, (_, index) => stem + (grow.names?.[index] ?? `${grow.prefix}${index}`));
    return [...new Set([...base, ...used])].map((name, index): InputSpec => ({ name, type: grow.type, required: index < grow.min }));
  });
  return expand(spec.inputs);
}

export function typesFit(offered: string, wanted: string): boolean {
  if (offered === wanted || offered === "*" || wanted === "*") return true;
  const accepts = new Set(wanted.split(",").map((item) => item.trim()));
  if (accepts.has("*")) return true;
  return offered.split(",").some((item) => accepts.has(item.trim()));
}

const words = (value: string): string[] => value.toLowerCase().replace(/([a-z])([A-Z])/gu, "$1 $2").split(/[^a-z0-9\u4e00-\u9fff]+/u).filter(Boolean);

/** Rank nodes for a few words; paid and deprecated ones only when asked by name. */
export function searchNodes(table: NodeTable, query: string, limit = 30): NodeSpec[] {
  const terms = words(query);
  if (terms.length === 0) return [];
  const exact = query.trim().toLowerCase();
  const scored: { spec: NodeSpec; score: number }[] = [];
  for (const spec of table.values()) {
    const name = spec.name.toLowerCase(), title = spec.title.toLowerCase(), rest = `${spec.category} ${spec.description}`.toLowerCase();
    if ((spec.paid || spec.deprecated) && name !== exact) continue;
    let score = name === exact || title === exact ? 100 : 0;
    for (const term of terms) score += name.includes(term) ? 8 : title.includes(term) ? 7 : rest.includes(term) ? 2 : -3;
    if (score > 0) scored.push({ spec, score: score - Math.min(2, spec.name.length / 40) });
  }
  return scored.sort((a, b) => b.score - a.score || a.spec.name.localeCompare(b.spec.name, "en")).slice(0, limit).map((row) => row.spec);
}

/** One node on one line, for a text model: what goes in, what comes out, and the allowed values. */
export function signature(spec: NodeSpec): string {
  const show = (input: InputSpec): string => {
    if (input.dynamic) return `${input.name}: choice{${input.dynamic.map((choice) => `${choice.key}${choice.inputs.length ? `(${choice.inputs.map(show).join(", ")})` : ""}`).join(" | ")}}`;
    if (input.grows) return `${input.name}.${input.grows.names?.[0] ?? `${input.grows.prefix}0`}…: ${input.grows.type} (up to ${input.grows.max})`;
    const choices = input.options ? (input.options.length > 12 ? `one of ${input.options.length}, e.g. ${input.options.slice(0, 5).join("|")}` : input.options.join("|") || "no files installed") : "";
    const range = input.min !== undefined || input.max !== undefined ? ` ${input.min ?? ""}..${input.max !== undefined && input.max < 1e12 ? input.max : ""}` : "";
    const fallback = input.default !== undefined && typeof input.default !== "object" && String(input.default).length < 40 ? `=${String(input.default)}` : "";
    return `${input.name}${input.required ? "" : "?"}: ${choices ? `{${choices}}` : input.type}${range}${fallback}`;
  };
  return `${spec.name}(${spec.inputs.map(show).join(", ")}) -> ${spec.outputs.map((out, index) => `${index}:${out.type}`).join(", ") || (spec.output ? "saves" : "nothing")}`;
}
