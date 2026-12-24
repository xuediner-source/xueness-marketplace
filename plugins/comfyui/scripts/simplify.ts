/**
 * Turns an official template into the smallest workflow that does its job: selectors, switches and arithmetic are
 * worked out, the bundled prompt-writing model is left out (the studio's text model writes the prompt, and the user
 * is spared a download of 5 to 18 GB), and every place a setting goes to is noted.
 */
import { prune } from "../backend/src/convert.ts";
import { isLink, linksOf, type Graph, type Link } from "../backend/src/graph.ts";
import { activeInputs, isWidget, type NodeTable } from "../backend/src/nodes.ts";
import { modelFolder } from "../backend/src/validate.ts";

export type Place = [node: string, input: string];
export interface Places { prompt: Place[]; negative: Place[]; seed: Place[]; width: Place[]; height: Place[]; /** Where the finished size goes, when the workflow draws at half of it first. */ fullWidth: Place[]; fullHeight: Place[]; scale: Place[]; steps: Place[]; cfg: Place[]; length: Place[]; fps: Place[]; batch: Place[]; pictures: string[]; optional: string[]; /** The picture a clip ends on. */ last: string[]; mask: string[]; grow: Place[]; video: string[] }
export interface Loader { folder: string; name: string; at: Place[] }

/** Python rounds halves to the even neighbour. */
const round = (value: number): number => { const low = Math.floor(value); return value - low === 0.5 ? low + low % 2 : Math.round(value); };
const HELPERS: Readonly<Record<string, (...values: number[]) => number>> = { round, floor: Math.floor, ceil: Math.ceil, int: Math.trunc, max: Math.max, min: Math.min, abs: Math.abs };
/** The arithmetic of ComfyMathExpression with Python's rules, for numbers that are all known; null for anything else. */
export function calculate(expression: string, values: Record<string, number>): number | null {
  const tokens = expression.match(/\d+(?:\.\d+)?|\.\d+|[A-Za-z_]\w*|\/\/|[-+*/%(),]|\S/gu) ?? [];
  let at = 0;
  const fail = (): never => { throw new Error("not plain arithmetic"); };
  const sum = (): number => { let left = product(); while (tokens[at] === "+" || tokens[at] === "-") left = tokens[at++] === "+" ? left + product() : left - product(); return left; };
  const product = (): number => {
    let left = one();
    while (["*", "/", "//", "%"].includes(tokens[at] ?? "")) { const sign = tokens[at++]!, right = one(); left = sign === "*" ? left * right : sign === "/" ? left / right : sign === "//" ? Math.floor(left / right) : left - right * Math.floor(left / right); }
    return left;
  };
  const one = (): number => {
    const token = tokens[at++];
    if (token === undefined) return fail();
    if (token === "-") return -one();
    if (token === "(") { const inside = sum(); return tokens[at++] === ")" ? inside : fail(); }
    if (/^[\d.]/u.test(token)) return Number(token);
    if (tokens[at] !== "(") return Object.hasOwn(values, token) ? values[token]! : fail();
    const helper = Object.hasOwn(HELPERS, token) ? HELPERS[token]! : fail(), given: number[] = [];
    at += 1;
    do given.push(sum()); while (tokens[at++] === ",");
    return tokens[at - 1] === ")" ? helper(...given) : fail();
  };
  try { const result = sum(); return at === tokens.length && Number.isFinite(result) ? result : null; } catch { return null; }
}

/** The value a link carries, when it does not depend on a picture or a model; undefined otherwise. */
function known(graph: Graph, link: Link, size: [number, number]): unknown {
  const node = graph[link[0]];
  if (!node) return undefined;
  const { inputs } = node, plain = (name: string): unknown => isLink(inputs[name]) ? undefined : inputs[name];
  if (/^Primitive(Int|Float|Boolean|String|StringMultiline)$/u.test(node.class_type)) return plain("value");
  if (node.class_type === "ComfySwitchNode") { const on = plain("switch"); return typeof on === "boolean" ? inputs[on ? "on_true" : "on_false"] : undefined; }
  if (node.class_type === "ComfyNumberConvert") { const value = Number(plain("value")); return Number.isFinite(value) ? link[1] === 1 ? Math.round(value) : value : undefined; }
  if (node.class_type === "ResolutionSelector") return size[link[1]];
  if (node.class_type === "ComfyMathExpression") {
    const values: Record<string, number> = {};
    for (const [name, value] of Object.entries(inputs)) if (name.startsWith("values.")) { if (typeof value !== "number") return undefined; values[name.slice(7)] = value; }
    const result = calculate(String(inputs.expression ?? ""), values);
    return result === null ? undefined : link[1] === 1 ? Math.trunc(result) : link[1] === 2 ? Boolean(result) : result;
  }
  return undefined;
}

function fold(graph: Graph, size: [number, number]): void {
  for (let changed = true; changed;) {
    changed = false;
    for (const node of Object.values(graph)) for (const { input, from } of linksOf(node)) {
      const value = known(graph, from, size);
      if (value !== undefined) { node.inputs[input] = value; changed = true; }
    }
  }
}

/** Take a node out of a chain: what it gave comes from its own input of the same kind. */
function skip(graph: Graph, id: string, through: Readonly<Record<number, string>>): void {
  for (const node of Object.values(graph)) for (const { input, from } of linksOf(node)) if (from[0] === id) node.inputs[input] = graph[id]!.inputs[through[from[1]] ?? ""] ?? null;
  delete graph[id];
}

const WORDS = ["text", "prompt", "clip_l", "clip_g", "t5xxl", "llama", "user_prompt"], NEGATIVE = ["negative_prompt", "negative"];
/** Follow a conditioning link back to the text it was made from. */
function textEnds(graph: Graph, table: NodeTable, link: unknown, negative: boolean, out: Place[] = [], seen = new Set<string>()): Place[] {
  if (!isLink(link) || seen.has(link[0])) return out;
  const [id, slot] = link, node = graph[id];
  if (!node) return out;
  seen.add(id);
  if (node.class_type === "ConditioningZeroOut") return out;
  const texts = table.get(node.class_type)?.inputs.filter((input) => input.type === "STRING").map((input) => input.name) ?? [];
  const both = texts.some((name) => NEGATIVE.includes(name)) && texts.some((name) => WORDS.includes(name)), own = texts.filter((name) => (both && negative ? NEGATIVE : WORDS).includes(name));
  if (own.length) { for (const name of own) out.push([id, name]); return out; }
  // Nodes that pass both kinds through name their inputs after them; the slot says which one this is.
  const named = slot === 0 ? ["positive", "conditioning", "cond1", "conditioning_1"] : ["negative"];
  for (const { input, from } of linksOf(node)) if (named.includes(input) || (!("positive" in node.inputs) && /^(conditioning|cond)/u.test(input))) textEnds(graph, table, from, negative, out, seen);
  return out;
}

const upstream = (graph: Graph, starts: readonly string[]): Set<string> => { const seen = new Set<string>(), queue = [...starts]; while (queue.length) { const id = queue.pop()!; if (seen.has(id) || !graph[id]) continue; seen.add(id); for (const { from } of linksOf(graph[id]!)) queue.push(from[0]); } return seen; };
const unique = (places: Place[]): Place[] => [...new Map(places.map((place) => [place.join("\n"), place])).values()];

export function simplify(source: Graph, table: NodeTable, options: { drop?: RegExp; size?: [number, number]; sizeAt?: readonly string[]; set?: Record<string, unknown>; plainPrompt: boolean }): { graph: Graph; places: Places; loaders: Loader[] } {
  let graph = structuredClone(source);
  for (const [path, value] of Object.entries(options.set ?? {})) { const at = path.lastIndexOf("."); graph[path.slice(0, at)]!.inputs[path.slice(at + 1)] = value; }
  if (options.drop) for (const [id, node] of Object.entries(graph)) if (/^LoraLoader/u.test(node.class_type) && options.drop.test(String(node.inputs.lora_name))) skip(graph, id, { 0: "model", 1: "clip" });
  const size = options.size ?? [1024, 1024];
  fold(graph, size);
  // Comparison sheets are for the sample; what is saved is the result.
  if (Object.values(graph).some((node) => /^Save/u.test(node.class_type))) for (const [id, node] of Object.entries(graph)) if (/^Preview/u.test(node.class_type) && table.get(node.class_type)?.output) delete graph[id];
  graph = prune(graph, table);

  const guides = Object.entries(graph).filter(([, node]) => "positive" in node.inputs && !/Conditioning|ToVideo|ControlNet|Latent/u.test(node.class_type) || node.class_type === "BasicGuider" || "cond1" in node.inputs);
  const prompt = unique(guides.flatMap(([, node]) => [...textEnds(graph, table, node.inputs.positive ?? node.inputs.conditioning ?? node.inputs.cond1, false)]));
  const negative = unique(guides.flatMap(([, node]) => textEnds(graph, table, node.inputs.negative, true))).filter((place) => !prompt.some((other) => other.join() === place.join()));
  if (options.plainPrompt) for (const [id, input] of [...prompt, ...negative]) { const value = graph[id]!.inputs[input]; if (isLink(value)) graph[id]!.inputs[input] = ""; }
  graph = prune(graph, table);
  fold(graph, size);
  graph = prune(graph, table);

  const places: Places = { prompt, negative, seed: [], width: [], height: [], fullWidth: [], fullHeight: [], scale: [], steps: [], cfg: [], length: [], fps: [], batch: [], pictures: [], optional: [], last: [], mask: [], grow: [], video: [] }, loaders = new Map<string, Loader>();
  const behindSampling = upstream(graph, guides.map(([id]) => id).concat(Object.entries(graph).filter(([, node]) => "latent_image" in node.inputs).map(([id]) => id)));
  for (const [id, node] of Object.entries(graph)) {
    const spec = table.get(node.class_type);
    if (!spec) continue;
    const numbers = (name: string): boolean => typeof node.inputs[name] === "number";
    if (numbers("width") && numbers("height") && Number(node.inputs.width) > 0 && (options.sizeAt ? options.sizeAt.includes(id) : behindSampling.has(id) && !/Resize|Scale|Crop|EmptyImage/u.test(node.class_type))) { places.width.push([id, "width"]); places.height.push([id, "height"]); }
    if (numbers("resize_type.width") && numbers("resize_type.height")) { const kind = options.sizeAt?.includes(id) ? ["width", "height"] as const : ["fullWidth", "fullHeight"] as const; places[kind[0]].push([id, "resize_type.width"]); places[kind[1]].push([id, "resize_type.height"]); }
    for (const input of activeInputs(spec, node.inputs)) {
      const value = node.inputs[input.name], name = input.name;
      if (value === undefined || isLink(value) || !isWidget(input)) continue;
      if ((name === "seed" || name === "noise_seed") && node.inputs.add_noise !== "disable") places.seed.push([id, name]);
      if (name === "steps" && behindSampling.has(id)) places.steps.push([id, name]);
      if (name === "cfg") places.cfg.push([id, name]);
      if (name === "scale_by" || (name === "scale" && /Scheduler$/u.test(node.class_type))) places.scale.push([id, name]);
      if ((name === "length" || name === "frames_number") && behindSampling.has(id)) places.length.push([id, name]);
      if ((name === "fps" || name === "frame_rate") && typeof value === "number") places.fps.push([id, name]);
      if (name === "batch_size" && behindSampling.has(id)) places.batch.push([id, name]);
      if (input.upload === "image") places.pictures.push(id);
      if (input.upload === "video") places.video.push(id);
      // A few loaders also offer built-in choices that are no files, such as "pixel_space".
      const folder = typeof value === "string" && /\.(?:safetensors|sft|ckpt|pth?|bin|gguf)$/iu.test(value) ? modelFolder(node.class_type, name, value) : null;
      if (folder) { const key = `${folder}/${value}`, row = loaders.get(key) ?? { folder, name: value as string, at: [] }; row.at.push([id, name]); loaders.set(key, row); }
    }
  }
  return { graph, places, loaders: [...loaders.values()] };
}

/** Whether the workflow still holds without one picture, and what is left of it then. */
export function without(graph: Graph, table: NodeTable, id: string): Graph | null {
  const next = structuredClone(graph), gone = [id];
  while (gone.length) {
    const at = gone.pop()!;
    if (table.get(next[at]?.class_type ?? "")?.output) return null;
    delete next[at];
    for (const [other, node] of Object.entries(next)) for (const { input, from } of linksOf(node)) if (from[0] === at) {
      const spec = table.get(node.class_type)?.inputs.find((row) => input === row.name || input.startsWith(`${row.name}.`));
      delete node.inputs[input];
      if (spec?.required && !spec.grows) gone.push(other);
    }
  }
  return next;
}
