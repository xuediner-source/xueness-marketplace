/**
 * What a picture file says about itself. ComfyUI and A1111 write the prompt and the settings into what they save, so
 * the real prompt can often be read without asking any model. Also makes the small copy a model gets to see.
 */
import { isNumberSpec, type Recipe } from "./api";
import { sides } from "./words";
import { pngTexts, readWorkflowFile } from "./workflowFile";

export interface PictureFacts { from: "comfyui" | "a1111"; prompt: string; negative: string; width?: number; height?: number; steps?: number; cfg?: number; seed?: number; model?: string }

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const amount = (value: unknown): number | undefined => { const number = typeof value === "string" && value.trim() ? Number(value) : value; return typeof number === "number" && Number.isFinite(number) && number >= 0 ? number : undefined; };
const present = <T extends object>(values: T): T => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;
const baseName = (path: string): string => path.split(/[\\/]/u).at(-1) ?? path;

/** The text A1111, Forge and many websites write: prompt, "Negative prompt:", then one line of settings. */
export function readParameters(text: string): PictureFacts | null {
  const lines = text.replace(/\r\n?/gu, "\n").trim().split("\n"), last = lines.findLastIndex((line) => /^\s*Steps:\s*\d+/u.test(line)), words = (last < 0 ? lines : lines.slice(0, last)).join("\n");
  const cut = words.search(/^\s*Negative prompt:/mu), prompt = (cut < 0 ? words : words.slice(0, cut)).trim(), negative = cut < 0 ? "" : words.slice(cut).replace(/^\s*Negative prompt:/u, "").trim();
  // Without either mark it is some other comment, not a prompt.
  if (!prompt || (last < 0 && cut < 0)) return null;
  const settings = last < 0 ? "" : lines.slice(last).join(" "), field = (name: string): string | undefined => new RegExp(`(?:^|,)\\s*${name}:\\s*("(?:[^"\\\\]|\\\\.)*"|[^,]+)`, "u").exec(settings)?.[1]?.trim().replace(/^"|"$/gu, ""), size = /^(\d+)\s*[x×]\s*(\d+)$/u.exec(field("Size") ?? "");
  return present({ from: "a1111" as const, prompt, negative, width: amount(size?.[1]), height: amount(size?.[2]), steps: amount(field("Steps")), cfg: amount(field("CFG scale")), seed: amount(field("Seed")), model: field("Model") });
}

/** The editor's own format, brought near the form that runs: links by name, and the first text of a node as `text`. */
function fromEditor(value: Dict): Dict {
  const links = new Map((Array.isArray(value.links) ? value.links : []).flatMap((link) => Array.isArray(link) ? [[link[0], [String(link[1]), Number(link[2])]] as const] : isDict(link) ? [[link.id, [String(link.origin_id), Number(link.origin_slot)]] as const] : []));
  return Object.fromEntries((value.nodes as unknown[]).filter(isDict).map((node) => {
    const inputs: Dict = Object.fromEntries((Array.isArray(node.inputs) ? node.inputs : []).filter(isDict).flatMap((input) => links.has(input.link) ? [[String(input.name), links.get(input.link)]] : []));
    const words = Array.isArray(node.widgets_values) ? node.widgets_values.find((item) => typeof item === "string" && item.trim()) : undefined;
    if (words !== undefined && inputs.text === undefined && /text|prompt|string/iu.test(String(node.type))) inputs.text = words;
    return [String(node.id), { class_type: String(node.type), inputs }];
  }));
}

const WORDS = ["text", "prompt", "t5xxl", "text_g", "clip_l", "text_l", "value", "string", "string_a", "string_b"] as const;
/** The prompt in a ComfyUI workflow: from the sampler's conditioning back to the text that made it. */
export function readGraphFacts(value: unknown): PictureFacts | null {
  if (!isDict(value)) return null;
  const graph = Array.isArray(value.nodes) ? fromEditor(value) : value, nodes = Object.values(graph).filter((node): node is { class_type: string; inputs: Dict } => isDict(node) && typeof node.class_type === "string" && isDict(node.inputs));
  const at = (link: unknown): Dict | null => { const node = Array.isArray(link) ? graph[String(link[0])] : null; return isDict(node) && isDict(node.inputs) ? node.inputs : null; };
  const wordsOf = (link: unknown, side: "positive" | "negative", seen: Set<unknown>): string => {
    const inputs = at(link);
    if (!inputs || seen.has(inputs)) return "";
    seen.add(inputs);
    for (const key of WORDS) { const item = inputs[key], found = typeof item === "string" ? item.trim() : Array.isArray(item) ? wordsOf(item, side, seen) : ""; if (found) return found; }
    // Nodes that carry both sides (ControlNet and the like) go on with the side asked for.
    const order = side in inputs ? [side] : Object.keys(inputs).filter((key) => key !== (side === "positive" ? "negative" : "positive") && !/^(?:clip|vae|model|image|mask|latent)/u.test(key));
    for (const key of order) { const found = wordsOf(inputs[key], side, seen); if (found) return found; }
    return "";
  };
  const sampler = nodes.find((node) => Array.isArray(node.inputs.positive) && /sampler/iu.test(node.class_type)) ?? nodes.find((node) => Array.isArray(node.inputs.positive)) ?? nodes.find((node) => /guider/iu.test(node.class_type) && Array.isArray(node.inputs.conditioning));
  const longest = (): string => nodes.filter((node) => /TextEncode/u.test(node.class_type)).flatMap((node) => typeof node.inputs.text === "string" ? [node.inputs.text.trim()] : []).sort((a, b) => b.length - a.length)[0] ?? "";
  const prompt = (sampler ? wordsOf(sampler.inputs.positive ?? sampler.inputs.conditioning, "positive", new Set()) : "") || longest(), negative = sampler ? wordsOf(sampler.inputs.negative, "negative", new Set()) : "";
  if (!prompt) return null;
  const number = (...keys: string[]): number | undefined => { for (const key of keys) for (const node of nodes) if (typeof node.inputs[key] === "number") return amount(node.inputs[key]); return undefined; };
  const size = nodes.find((node) => /latent|size|resolution/iu.test(node.class_type) && typeof node.inputs.width === "number" && typeof node.inputs.height === "number")?.inputs, file = nodes.flatMap((node) => [node.inputs.ckpt_name, node.inputs.unet_name]).find((name): name is string => typeof name === "string" && name !== "");
  // A negative that was only blanked out leads back to the same text.
  return present({ from: "comfyui" as const, prompt, negative: negative === prompt ? "" : negative, width: amount(size?.width), height: amount(size?.height), steps: number("steps"), cfg: number("cfg"), seed: number("seed", "noise_seed"), model: file && baseName(file) });
}

/** The texts of an EXIF block (JPEG APP1, WebP `EXIF`): description, maker, model and the user comment. */
export function exifTexts(bytes: Uint8Array): string[] {
  const latin = new TextDecoder("latin1"), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = -1;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let at = 2; at + 10 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + view.getUint16(at + 2)) if (bytes[at + 1] === 0xe1 && latin.decode(bytes.subarray(at + 4, at + 8)) === "Exif") { start = at + 10; break; }
  } else if (latin.decode(bytes.subarray(0, 4)) === "RIFF") {
    for (let at = 12; at + 8 < bytes.length; at += 8 + view.getUint32(at + 4, true) + view.getUint32(at + 4, true) % 2) if (latin.decode(bytes.subarray(at, at + 4)) === "EXIF") { start = at + 8; if (latin.decode(bytes.subarray(start, start + 4)) === "Exif") start += 6; break; }
  }
  if (start < 0 || start + 8 > bytes.length) return [];
  const little = bytes[start] === 0x49, found: string[] = [], u16 = (at: number): number => view.getUint16(start + at, little), u32 = (at: number): number => view.getUint32(start + at, little);
  const read = (offset: number, depth: number): void => {
    for (let index = 0, count = u16(offset); index < Math.min(count, 200); index += 1) {
      const at = offset + 2 + index * 12, tag = u16(at), length = u32(at + 4);
      if (tag === 0x8769 && depth === 0) { read(u32(at + 8), 1); continue; }
      if (![0x010e, 0x010f, 0x0110, 0x9286].includes(tag)) continue;
      const from = start + (length > 4 ? u32(at + 8) : at + 8), data = bytes.subarray(from, from + length);
      found.push(tag === 0x9286 ? commentText(data) : new TextDecoder().decode(data).replace(/\0+$/u, ""));
    }
  };
  try { read(u32(4), 0); } catch { /* a damaged block: keep what was read */ }
  return found.filter((text) => text.trim());
}
/** A user comment names its alphabet in the first eight bytes; writers disagree about the byte order of UTF-16. */
function commentText(data: Uint8Array): string {
  const kind = new TextDecoder("latin1").decode(data.subarray(0, 8)), body = data.subarray(8);
  if (!kind.startsWith("UNICODE")) return new TextDecoder().decode(/^(?:ASCII|JIS|\0)/u.test(kind) ? body : data).replace(/\0+$/u, "");
  let even = 0, odd = 0;
  for (let at = 0; at + 1 < body.length; at += 2) { if (body[at] === 0) even += 1; if (body[at + 1] === 0) odd += 1; }
  return new TextDecoder(even >= odd ? "utf-16be" : "utf-16le").decode(body).replace(/\0+$/u, "");
}

const fromText = (text: string): PictureFacts | null => {
  const json = text.indexOf("{");
  // ComfyUI's WebP says `prompt:{…}`; some sites put the workflow alone into the comment.
  if (json >= 0 && json < 12) { try { const found = readGraphFacts(JSON.parse(text.slice(json))); if (found) return found; } catch { /* not a workflow */ } }
  return readParameters(text);
};
/** The original prompt a picture carries, or null. A file that can not be read simply carries none. */
export async function factsOf(file: File): Promise<PictureFacts | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer()), written = pngTexts(bytes).get("parameters"), plain = written ? fromText(written) : null;
    if (plain) return plain;
    const workflow = await readWorkflowFile(file).then(readGraphFacts, () => null);
    if (workflow) return workflow;
    for (const text of exifTexts(bytes)) { const found = fromText(text); if (found) return found; }
  } catch { /* no facts */ }
  return null;
}

export interface SmallPicture { mime: string; data: string; width: number; height: number; url: string }
const LONGEST = 1280, ENOUGH = 600_000;
/** A copy small enough for one request; what a model sees gains nothing from more pixels. */
export async function shrink(file: Blob): Promise<SmallPicture> {
  const source = await createImageBitmap(file, { imageOrientation: "from-image" }), { width, height } = source;
  try {
    for (const longest of [LONGEST, 1024, 768, 512]) {
      const scale = Math.min(1, longest / Math.max(width, height)), canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      // JPEG knows no transparency; on black a cut-out figure would vanish.
      pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height); pen.imageSmoothingQuality = "high"; pen.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.8, 0.65]) {
        const blob = await new Promise<Blob | null>((done) => { canvas.toBlob(done, "image/jpeg", quality); });
        if (blob && blob.size <= ENOUGH) { const url = await new Promise<string>((done, fail) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(reader.error); reader.readAsDataURL(blob); }); return { mime: "image/jpeg", data: url.slice(url.indexOf(",") + 1), width, height, url }; }
      }
    }
  } finally { source.close(); }
  throw new Error("too large");
}

/** The picture's shape at the size the recipe draws best, inside its limits; the exact size when `exact` fits. */
export function sizeFor(recipe: Pick<Recipe, "params" | "defaults" | "multiple">, width: number, height: number, exact = false): { width: number; height: number } | null {
  const wide = recipe.params.width, high = recipe.params.height;
  if (!isNumberSpec(wide) || !isNumberSpec(high) || !(width > 0) || !(height > 0)) return null;
  if (exact && width % recipe.multiple === 0 && height % recipe.multiple === 0 && width >= wide.min && width <= wide.max && height >= high.min && height <= high.max) return { width, height };
  const size = sides(width / height, recipe.defaults.width * recipe.defaults.height, recipe.multiple);
  return { width: Math.min(wide.max, Math.max(wide.min, size.width)), height: Math.min(high.max, Math.max(high.min, size.height)) };
}
