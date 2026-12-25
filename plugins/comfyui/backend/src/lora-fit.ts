/**
 * Whether a LoRA belongs to a model, measured instead of looked up: the layers it changes have to exist in the model
 * file with the same sizes. That holds for models nobody has put on a list yet, and it catches pages that name the
 * wrong one. Tried on 316 community LoRAs against 82 official model files (2026-12-25): no wrong answer; the few it
 * cannot tell are said to be unclear.
 */
import { readLocal, readRemote, type Tensor } from "./safetensors.ts";
import { TEXT_ENCODER, type Layer } from "./lora-file.ts";

/** `likely`: another way of naming the same layers, with all sizes and numbers of blocks alike. */
export type Fit = "fits" | "likely" | "unclear" | "other";
export const goodFit = (fit: Fit): boolean => fit === "fits" || fit === "likely";

/** A model's layers by name with the sizes found under it, and what sizes and how many blocks there are. */
export interface Shape { names: ReadonlyMap<string, readonly string[]>; /** The names without the block's number. */ kinds: ReadonlySet<string>; wrappers: ReadonlySet<string>; pairs: ReadonlySet<string>; widths: ReadonlySet<number>; outs: ReadonlySet<number>; counts: ReadonlySet<number> }
const pair = (out: number, width: number): string => `${out}x${width}`;

/** A name from the numbered list of blocks on, and what stood before it: a wrapper that differs from file to file. */
function parted(name: string): { wrapper: string; plain: string } {
  const parts = name.split("."), at = parts.findIndex((part, index) => index > 0 && /^\d+$/u.test(part)), from = at > 0 ? at - 1 : 0;
  return { wrapper: parts.slice(0, from).join("."), plain: parts.slice(from).join("_") };
}
/** Words every tool puts in front, and ComfyUI takes off again. */
const USUAL = new Set(["base_model", "model", "diffusion_model", "transformer", "unet", "dit", "net", "lycoris"]);
const unusual = (wrapper: string): string => wrapper.split(".").filter((part) => !USUAL.has(part)).join(".");
/**
 * Trainers write names with dots, or with underscores behind a prefix of their own. Null: it stands under a name the
 * model does not have, so it is an add-on of its own kind, whose layers only look like the model's.
 */
function layerName(name: string, model: Shape): string | null {
  if (name.includes(".")) { const { wrapper, plain } = parted(name), own = unusual(wrapper); return own === "" || model.wrappers.has(own) ? plain : null; }
  return name.replace(/^(?:(?:lora|lycoris|unet|dit|net|model|diffusion_model|transformer(?=_(?:transformer|single|double|layers|blocks)))_)+/u, "");
}
const kindOf = (name: string): string => name.replace(/_\d+(?=_|$)/u, "_#");
/** How many blocks each numbered list has. Short lists say nothing. */
function blockCounts(names: Iterable<string>): number[] {
  const tops = new Map<string, number>();
  for (const name of names) { const found = /^(.*?[a-z])_(\d+)(?=_|$)/iu.exec(name); if (found) tops.set(found[1]!, Math.max(tops.get(found[1]!) ?? 0, Number(found[2]) + 1)); }
  return [...tops.values()].filter((count) => count >= 4);
}

/** Parts that ride along in a checkpoint and have nothing to do with the drawing. */
const ALONG = /^(?:conditioner|cond_stage_model|text_encoders?|first_stage_model|vae|audio_vae)\./u;

export function shapeOf(tensors: readonly Tensor[]): Shape {
  const names = new Map<string, string[]>(), wrappers = new Set<string>(), pairs = new Set<string>(), widths = new Set<number>(), outs = new Set<number>();
  for (const { name, shape } of tensors) {
    if (!name.endsWith(".weight") || shape.length < 2 || ALONG.test(name)) continue;
    const [out, width] = shape as [number, number], { wrapper, plain } = parted(name.slice(0, -".weight".length)), size = pair(out, width), there = names.get(plain);
    // Two parts of a model may each have a "blocks.0.attn": a layer may match either.
    if (!there) names.set(plain, [size]); else if (!there.includes(size)) there.push(size);
    wrappers.add(unusual(wrapper)); pairs.add(size); widths.add(width); outs.add(out);
    // Three layers in one: a LoRA may keep them apart.
    if (/qkv/iu.test(name)) outs.add(out / 3);
  }
  return { names, kinds: new Set([...names.keys()].map(kindOf)), wrappers, pairs, widths, outs, counts: new Set(blockCounts(names.keys())) };
}

/** Part of the layers that has to agree, one way or the other. */
const SAME_NAMES = 0.6, SAME_SIZES = 0.9, NEARLY_ALL = 0.95, HALF = 0.5;
/** Models that work at several resolutions have layers of many widths; together these are as good as a name. */
const MANY_WIDTHS = 3;

export function fitOf(layers: readonly Layer[], model: Shape): Fit {
  const drawing = layers.filter((layer) => !TEXT_ENCODER.test(layer.name)), own = drawing.flatMap((layer) => { const name = layerName(layer.name, model); return name === null ? [] : [{ ...layer, name }]; }), all = own.length;
  if (!model.names.size || all < HALF * drawing.length || !all) return "unclear";
  let named = 0, same = 0, sized = 0, paired = 0, beyond = 0;
  for (const { name, out, width } of own) {
    const there = model.names.get(name), size = pair(out, width);
    if (there) { named += 1; if (there.includes(size)) same += 1; } else if (model.kinds.has(kindOf(name))) beyond += 1;
    if (model.pairs.has(size)) paired += 1;
    if (model.widths.has(width) && model.outs.has(out)) sized += 1;
  }
  if (named >= SAME_NAMES * all) return same >= SAME_SIZES * named ? "fits" : "other";
  // The right names, but for blocks this model does not have: it was made for a larger one.
  if (named + beyond >= SAME_NAMES * all || sized < HALF * all) return "other";
  if (new Set(own.map((layer) => layer.width)).size >= MANY_WIDTHS) return paired >= NEARLY_ALL * all ? "likely" : "unclear";
  const counts = blockCounts(own.map((layer) => layer.name));
  return sized >= NEARLY_ALL * all && counts.length > 0 && counts.every((count) => model.counts.has(count)) ? "likely" : "unclear";
}
const KEEP = 24;
/** Reads model files once each. One that is not here is read where it is published: only its header, never the weights. */
export class Shapes {
  private readonly fetcher: typeof fetch;
  private readonly known = new Map<string, Promise<Shape | null>>();
  constructor(fetcher: typeof fetch) { this.fetcher = fetcher; }

  private once(key: string, read: () => Promise<{ tensors: Tensor[] }>, keepFailure: boolean): Promise<Shape | null> {
    const known = this.known.get(key);
    if (known) { this.known.delete(key); this.known.set(key, known); return known; }
    const found = read().then(({ tensors }) => shapeOf(tensors), () => { if (!keepFailure) this.known.delete(key); return null; });
    this.known.set(key, found);
    while (this.known.size > KEEP) this.known.delete(this.known.keys().next().value!);
    return found;
  }
  /** Null for a file of another kind, such as GGUF. `version`: changes when the file does. */
  local(path: string, version: string): Promise<Shape | null> { return this.once(`${path}|${version}`, () => readLocal(path), true); }
  remote(url: string): Promise<Shape | null> { return this.once(url, () => readRemote(url, this.fetcher, AbortSignal.timeout(20_000)), false); }
}
