/**
 * The official template library, read from the running ComfyUI (it ships with every installation), and the settings
 * worth showing for a workflow that no recipe describes.
 */
import { linksOf, order, type Graph } from "./graph.ts";
import { activeInputs, isWidget, type NodeTable } from "./nodes.ts";
import { isDict, type Dict, type Task } from "./types.ts";

export interface Template {
  name: string;
  title: string;
  description: string;
  task: Task;
  group: string;
  models: string[];
  tags: string[];
  /** Bytes of the model files it downloads. */
  size: number;
  minComfy: string;
  date: string;
  usage: number;
  customNodes: string[];
  takesPicture: boolean;
  /** Only in the library online: the ComfyUI here did not bring it along. */
  online?: boolean;
  /** It asks for a newer ComfyUI than the one that runs. */
  old?: boolean;
}

/** The library's tags, in both languages it is read in. */
const TASK_BY_TAG: readonly [RegExp, Task][] = [
  [/inpaint|outpaint|图像修复|外绘|局部重绘/iu, "inpaint"], [/video upscale|enhance video|视频超分|视频放大/iu, "vupscale"], [/image upscale|upscale|图像放大|放大/iu, "upscale"],
  [/image to video|flf2v|reference to video|audio to video|lip sync|图生视频|首尾帧|参考生视频|音频生视频|口型同步/iu, "i2v"], [/text to video|文生视频/iu, "t2v"],
  [/image edit|relight|style transfer|style reference|图片编辑|图像编辑|重打光|风格迁移|风格参考/iu, "edit"], [/text to image|文生图|文本生图/iu, "t2i"],
];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Templates that run on this computer: no paid services, nothing outside pictures and video. */
export function readTemplates(raw: unknown): Template[] {
  const out: Template[] = [];
  for (const group of Array.isArray(raw) ? raw.filter(isDict) : []) for (const row of Array.isArray(group.templates) ? group.templates.filter(isDict) : []) {
    const name = typeof row.name === "string" && /^[\w.\- ]{1,120}$/u.test(row.name) ? row.name : null, tags = strings(row.tags);
    if (!name || row.openSource === false || /^api_/u.test(name) || tags.some((tag) => /^api$/iu.test(tag)) || !["image", "video"].includes(String(group.type))) continue;
    const label = `${tags.join(" ")} ${String(row.title ?? "")}`, io = isDict(row.io) && Array.isArray(row.io.inputs) ? row.io.inputs.filter(isDict) : [];
    out.push({
      name, title: String(row.title ?? name).slice(0, 160), description: String(row.description ?? "").slice(0, 500), group: String(group.title ?? "").slice(0, 60),
      task: TASK_BY_TAG.find(([test]) => test.test(label))?.[1] ?? "custom", models: strings(row.models).slice(0, 6), tags: tags.slice(0, 6), size: Number(row.size) || 0,
      minComfy: String(row.minComfyUIVersion ?? ""), date: String(row.date ?? ""), usage: Number(row.usage) || 0, customNodes: strings(row.requiresCustomNodes), takesPicture: io.some((input) => input.mediaType === "image"),
    });
  }
  return out;
}

export function searchTemplates(templates: readonly Template[], query: string, task: string | null, limit = 60): Template[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return templates.filter((row) => (!task || row.task === task) && words.every((word) => `${row.title} ${row.description} ${row.models.join(" ")} ${row.tags.join(" ")} ${row.name}`.toLowerCase().includes(word)))
    .sort((a, b) => b.usage - a.usage || b.date.localeCompare(a.date)).slice(0, limit);
}

/** "0.9.2" is older than "0.10.0". */
export function olderThan(version: string, wanted: string): boolean {
  const [a, b] = [version, wanted].map((row) => (row.match(/\d+/gu) ?? []).slice(0, 3).map(Number));
  if (!a!.length || !b!.length) return false;
  for (let at = 0; at < 3; at += 1) if ((a![at] ?? 0) !== (b![at] ?? 0)) return (a![at] ?? 0) < (b![at] ?? 0);
  return false;
}

export type FieldKind = "prompt" | "negative" | "seed" | "size" | "steps" | "strength" | "picture" | "video" | "seconds" | "model" | "other";
export interface Field { node: string; input: string; kind: FieldKind; title: string; value: unknown; min?: number; max?: number; step?: number; options?: (string | number | boolean)[]; multiline?: boolean }

const NAMED: Readonly<Record<string, FieldKind>> = {
  seed: "seed", noise_seed: "seed", width: "size", height: "size", steps: "steps", cfg: "strength", denoise: "strength", length: "seconds", duration: "seconds",
};

/** Whether text here ends in a sampler's "negative" input: follow it downstream through the conditioning. */
function feedsNegative(graph: Graph, id: string): boolean {
  const queue = [id], seen = new Set<string>();
  while (queue.length) {
    const at = queue.shift()!;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const [next, node] of Object.entries(graph)) for (const link of linksOf(node)) if (link.from[0] === at) {
      if (link.input === "negative") return true;
      if (link.input === "positive") return false;
      queue.push(next);
    }
  }
  return false;
}

/** The handful of settings a person changes in any workflow, found by what the inputs are, in running order. */
export function fieldsOf(graph: Graph, table: NodeTable, limit = 24): Field[] {
  const fields: Field[] = [];
  for (const id of order(graph).sorted) {
    const node = graph[id]!, spec = table.get(node.class_type);
    if (!spec) continue;
    for (const input of activeInputs(spec, node.inputs)) {
      const value = node.inputs[input.name];
      if (value === undefined || Array.isArray(value) || !isWidget(input)) continue;
      const kind: FieldKind | null = input.upload === "image" ? "picture" : input.upload === "video" ? "video"
        : input.type === "STRING" && input.multiline && String(value).length < 8000 && !/system|expression/iu.test(input.name) ? (/negative/iu.test(input.name) || feedsNegative(graph, id) ? "negative" : "prompt")
        : input.type === "INT" || input.type === "FLOAT" ? NAMED[input.name.split(".").at(-1)!] ?? null : null;
      if (!kind) continue;
      const range: Dict = { ...(input.min !== undefined ? { min: input.min } : {}), ...(input.max !== undefined ? { max: input.max } : {}), ...(input.step !== undefined ? { step: input.step } : {}) };
      fields.push({ node: id, input: input.name, kind, title: node._meta?.title ?? spec.title, value, ...range, ...(input.multiline ? { multiline: true } : {}) });
    }
  }
  const rank: Readonly<Record<FieldKind, number>> = { prompt: 0, picture: 1, video: 1, negative: 2, size: 3, seconds: 4, steps: 5, strength: 6, seed: 7, model: 8, other: 9 };
  return fields.sort((a, b) => rank[a.kind] - rank[b.kind]).slice(0, limit);
}
