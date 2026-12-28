/** What a LoRA file really is, from its header: which layers it changes, how strongly, and what its maker noted in it. */
import { readLocal, readRemote, type Contents, type Tensor } from "./safetensors.ts";
import type { LoraFacts, LoraFile } from "./lora-types.ts";
import { isDict } from "./types.ts";
import type { HeadersFor } from "./web.ts";

const MAX_BLOCKS = 64;
const PART = /^(.+?)[._](lora_down|lora_up|lora_A|lora_B|lora\d*[._](?:down|up)|lokr_w[12](?:_[ab])?|lokr_t2|hada_w[12]_[ab]|hada_t[12]|dora_scale|alpha)(?:\.default)?(?:\.weight)?$/u;
interface Module { name: string; parts: Map<string, number[]> }
/** One layer the file changes. `width` and `out` are the sizes of the model's own layer, which tell its versions apart. */
export interface Layer { name: string; kind: "lora" | "lokr" | "loha"; rank: number; width: number; out: number }

export function layersOf(tensors: readonly Tensor[]): Layer[] {
  const modules = new Map<string, Module>();
  for (const { name, shape } of tensors) {
    const found = PART.exec(name);
    if (!found) continue;
    const base = found[1]!, part = found[2]!.replace(/^lora_A$|^lora\d*[._]down$/u, "lora_down").replace(/^lora_B$|^lora\d*[._]up$/u, "lora_up");
    let module = modules.get(base);
    if (!module) modules.set(base, module = { name: base, parts: new Map() });
    module.parts.set(part, shape);
  }
  return [...modules.values()].flatMap(({ name, parts }): Layer[] => {
    const size = (part: string, at: number): number => parts.get(part)?.[at] ?? 0;
    if (parts.has("lora_down") && parts.has("lora_up")) return [{ name, kind: "lora", rank: size("lora_down", 0), width: size("lora_down", 1), out: size("lora_up", 0) }];
    if (["hada_w1_a", "hada_w1_b", "hada_w2_a", "hada_w2_b"].every((part) => parts.has(part))) return [{ name, kind: "loha", rank: size("hada_w1_b", 0), width: size("hada_w1_b", 1), out: size("hada_w1_a", 0) }];
    const has = (part: string): boolean => parts.has(part) || (parts.has(`${part}_a`) && parts.has(`${part}_b`));
    if (!has("lokr_w1") || !has("lokr_w2")) return [];
    const side = (part: string, at: 0 | 1): number => parts.has(part) ? size(part, at) : size(`${part}_${at ? "b" : "a"}`, at);
    return [{ name, kind: "lokr", rank: size("lokr_w2_b", 0) || size("lokr_w1_b", 0), width: side("lokr_w1", 1) * side("lokr_w2", 1), out: side("lokr_w1", 0) * side("lokr_w2", 0) }];
  });
}

export const TEXT_ENCODER = /^(?:lora_te\d?_|lora_te\d?\.|te\d?[._]|text_encoders?|text_model|cond_stage_model|conditioner[._]embedders|clip_[lgh][._]|t5xxl)/u;
const BLOCK = /(double_blocks|single_blocks|single_transformer_blocks|transformer_blocks|input_blocks|middle_block|output_blocks|down_blocks|mid_block|up_blocks|noise_refiner|context_refiner|layers|blocks)(?:[._](\d+))?/u;
const ORDER = ["text", "other", "noise_refiner", "context_refiner", "input_blocks", "down_blocks", "middle_block", "mid_block", "output_blocks", "up_blocks", "double_blocks", "transformer_blocks", "single_blocks", "single_transformer_blocks", "layers", "blocks"];

function blocksOf(layers: readonly Layer[]): LoraFacts["blocks"] {
  const groups = new Map<string, { name: string; order: number; index: number; sum: number }>();
  for (const { name, rank } of layers) {
    const found = TEXT_ENCODER.test(name) ? null : BLOCK.exec(name), kind = found?.[1] ?? (TEXT_ENCODER.test(name) ? "text" : "other"), index = Number(found?.[2] ?? 0);
    const key = found?.[2] === undefined ? kind : `${kind}.${index}`, group = groups.get(key) ?? { name: key, order: ORDER.indexOf(kind), index, sum: 0 };
    group.sum += rank || 1;
    groups.set(key, group);
  }
  const rows = [...groups.values()].sort((a, b) => a.order - b.order || a.index - b.index).slice(0, MAX_BLOCKS), top = Math.max(1, ...rows.map((row) => row.sum));
  return rows.map(({ name, sum }) => ({ name, weight: Math.round(sum / top * 1000) / 1000 }));
}

const clean = (value: unknown, max: number): string => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max) : "";
function metaOf(meta: Contents["meta"]): LoraFacts["meta"] {
  const counts = new Map<string, number>();
  try {
    const folders: unknown = JSON.parse(typeof meta.ss_tag_frequency === "string" ? meta.ss_tag_frequency : "{}");
    for (const folder of isDict(folders) ? Object.values(folders) : []) for (const [tag, count] of isDict(folder) ? Object.entries(folder) : []) {
      const name = clean(tag, 80);
      if (name && typeof count === "number" && count > 0) counts.set(name, (counts.get(name) ?? 0) + count);
    }
  } catch { /* the notes are a courtesy; the file is fine without them */ }
  const first = (...keys: string[]): string => keys.map((key) => clean(meta[key], 200)).find(Boolean) ?? "";
  return {
    title: first("modelspec.title", "ss_output_name", "name"), author: first("modelspec.author"), base: first("modelspec.architecture", "ss_base_model_version", "ss_sd_model_name"),
    triggers: first("modelspec.trigger_phrase", "trigger_word", "ss_trigger_word").split(",").map((word) => word.trim()).filter(Boolean).slice(0, 10),
    tags: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag]) => tag),
  };
}

/** `layers` stay in the backend: a file can have thousands. */
export interface LoraRead { facts: LoraFacts; layers: Layer[] }
function describe(file: Contents): LoraRead {
  const layers = layersOf(file.tensors), ranks = layers.map((layer) => layer.rank).filter((rank) => rank > 0);
  const most = (values: readonly string[]): string => { const seen = new Map<string, number>(); for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1); return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ""; };
  return { layers, facts: {
    kind: (most(layers.map((layer) => layer.kind)) || "other") as LoraFacts["kind"], tensors: file.tensors.length, modules: layers.length,
    rank: ranks.length ? { min: ranks.reduce((a, b) => Math.min(a, b)), max: ranks.reduce((a, b) => Math.max(a, b)) } : null,
    dtype: most(file.tensors.filter((row) => !row.name.endsWith("alpha")).map((row) => row.dtype)), blocks: blocksOf(layers), textEncoder: layers.some((layer) => TEXT_ENCODER.test(layer.name)),
    meta: metaOf(file.meta), rawMeta: file.meta, digest: file.digest, bytes: file.bytes,
  } };
}

export const remoteLora = async (file: LoraFile, fetcher: typeof fetch, signal: AbortSignal, headers?: HeadersFor): Promise<LoraRead> => describe(await readRemote(file.url, fetcher, signal, headers));
export const localLora = async (path: string): Promise<LoraRead> => describe(await readLocal(path));
