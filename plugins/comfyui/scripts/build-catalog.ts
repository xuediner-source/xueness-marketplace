/**
 * Writes backend/assets/catalog.json: the generation models the studio can recommend and run beside its hand-written
 * recipes. Everything comes from its source each time, because new models appear every week:
 *
 *   node plugins/comfyui/scripts/build-catalog.ts --templates <workflow_templates checkout>/templates \
 *        --nodes <object_info.json[.gz] of a current ComfyUI> --comfyui <ComfyUI checkout> [--only <family>] [--check]
 *
 * - workflows: the official templates (Comfy-Org/workflow_templates, MIT), simplified by simplify.ts
 * - files, sizes, digests, access and dates: Hugging Face's public API, no account
 * - memory factors and latent grids: ComfyUI's own source (numbers only)
 * - names, licences read by a person, quality scores with their source: catalog-seeds.ts
 *
 * Nothing is downloaded except lists and, for four model classes, the first bytes of a file that give its width.
 * `--check` reports without writing. A template that does not simplify cleanly is reported and left out.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { convertWorkflow, type ModelHint } from "../backend/src/convert.ts";
import { readNodes } from "../backend/src/nodes.ts";
import { BOARDS, BUILT_IN, FAMILY_SEEDS, READ_ON, type Memory, type Pick } from "./catalog-seeds.ts";
import { keepUsed, optionalPictures, ownSize, paintedArea, sound, workingSize } from "./pictures.ts";
import { simplify, type Place } from "./simplify.ts";

const args = process.argv.slice(2), option = (name: string): string | null => { const at = args.indexOf(`--${name}`); return at < 0 ? null : args[at + 1] ?? null; };
const need = (name: string): string => { const value = option(name); if (!value) { console.error(`--${name} is missing; see the head of this file`); process.exit(2); } return resolve(value); };
const templates = need("templates"), nodesPath = need("nodes"), comfy = need("comfyui"), only = option("only");
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../backend/assets/catalog.json");
const problems: string[] = [];

const nodesRaw = readFileSync(nodesPath), table = readNodes(JSON.parse((nodesPath.endsWith(".gz") ? gunzipSync(nodesRaw) : nodesRaw).toString("utf8")));
const comfyVersion = /__version__\s*=\s*"([^"]+)"/u.exec(readFileSync(join(comfy, "comfyui_version.py"), "utf8"))?.[1] ?? "?";

// ---- ComfyUI's numbers
const classes = new Map<string, { base: string; body: string }>();
for (const source of ["comfy/supported_models.py", "comfy/latent_formats.py"]) for (const [, name, base, body] of readFileSync(join(comfy, source), "utf8").replaceAll("\r\n", "\n").matchAll(/^class (\w+)(?:\(([\w.]*)\))?:\n([\s\S]*?)(?=^class |^\S|(?![\s\S]))/gmu)) classes.set(`${source.includes("latent") ? "L" : "M"}.${name}`, { base: (base ?? "").split(".").at(-1)!, body: body! });
function inherited(kind: "L" | "M", name: string, pattern: RegExp): string | null { for (let at: string | undefined = name; at; at = classes.get(`${kind}.${at}`)?.base) { const found = pattern.exec(classes.get(`${kind}.${at}`)?.body ?? ""); if (found) return found[1]!; } return null; }
/** Classes whose latents ComfyUI packs into one row before it counts them: every channel counts. */
const PACKED: Readonly<Record<string, number>> = { LTXAV: 128, MiniMaxH3: 24, MiniMaxH3Image: 24 };

/** The header of a safetensors file names every tensor with its shape. */
async function width(url: string, key: RegExp): Promise<number | null> {
  try {
    const first = await fetch(url, { headers: { range: "bytes=0-7" }, signal: AbortSignal.timeout(30_000) }), length = Number(Buffer.from(await first.arrayBuffer()).readBigUInt64LE(0));
    if (length > 40e6) return null;
    const header = JSON.parse(Buffer.from(await (await fetch(url, { headers: { range: `bytes=8-${7 + length}` }, signal: AbortSignal.timeout(60_000) })).arrayBuffer()).toString("utf8")) as Record<string, { shape: number[] }>;
    return Object.entries(header).find(([name]) => key.test(name))?.[1].shape[0] ?? null;
  } catch { return null; }
}
async function memoryOf(id: string, { cls, factor, patch, time: frames }: Memory, mainUrl: string | null): Promise<{ factor: number; space: number; time: number; patch: number }> {
  if (!classes.has(`M.${cls}`)) problems.push(`${id}: ComfyUI has no class ${cls}`);
  const latent = inherited("M", cls, /latent_format = (?:comfy\.)?latent_formats\.(\w+)/u) ?? "SD15", space = Number(inherited("L", latent, /spacial_downscale_ratio = (\d+)/u) ?? 8), time = frames ?? Number(inherited("L", latent, /temporal_downscale_ratio = (\d+)/u) ?? 1);
  let value = factor ?? Number(inherited("M", cls, /^ {4}memory_usage_factor = ([\d.]+)/mu) ?? 2);
  // ComfyUI scales these with the model's width; read it instead of trusting a number written by hand.
  const rule = /^Flux[23]$/u.test(cls) ? { key: /(?:^|\.)img_in\.weight$/u, of: (hidden: number) => 3.1 * 4 * hidden / 2604 } : /^WAN2[12]_/u.test(cls) ? { key: /(?:^|\.)patch_embedding\.weight$/u, of: (dim: number) => dim / 2222 } : null;
  if (rule && mainUrl) { const found = await width(mainUrl, rule.key); if (found) value = rule.of(found); else problems.push(`${id}: the width of ${mainUrl.split("/").at(-1)} could not be read; ${value} is used`); }
  return { factor: Math.round(value * (PACKED[cls] ?? 1) * 1000) / 1000, space, time, patch: patch ?? 16 };
}

// ---- Hugging Face
const cache = new Map<string, Promise<unknown>>(), unanswered = new Set<string>();
/** Null when the repository or folder is not there. No answer is something else: it is tried again, then reported as such. */
async function askHub(path: string): Promise<unknown> {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const reply = await fetch(`https://huggingface.co/api/models/${path}`, { signal: AbortSignal.timeout(40_000) }).catch(() => null);
    if (reply?.ok) return reply.json();
    if (reply && [401, 403, 404].includes(reply.status)) return null;
    await new Promise((done) => { setTimeout(done, Math.min(60_000, Number(reply?.headers.get("retry-after")) * 1000 || attempt * 3000)); });
  }
  unanswered.add(path.split("/").slice(0, 2).join("/"));
  return null;
}
const hub = <T,>(path: string): Promise<T | null> => { const known = cache.get(path) ?? askHub(path); cache.set(path, known); return known as Promise<T | null>; };
interface TreeRow { path: string; size: number; lfs?: { oid: string; size: number } }
const PRECISIONS = /(?:_|-)(bf16|fp16|fp32|fp8|fp8_scaled|fp8mixed|fp8_e4m3fn|fp8_e4m3fn_scaled|int8|int8_convrot|int8-convrot)(?=\.safetensors$)/iu;
/** Files for newer cards only, or that need an extension, are not offered as a substitute. */
const UNSUITED = /nvfp4|gguf|w4a8|nf4|awq|gptq/iu;

interface FileRow { id: string; folder: string; name: string; repo: string; url: string; bytes: number; sha256: string; gated: boolean }
const files = new Map<string, FileRow>();
const fileId = (folder: string, name: string): string => `${folder}/${name}`;
async function addFile(folder: string, name: string, hint: ModelHint): Promise<{ row: FileRow; others: FileRow[] } | null> {
  const place = /^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)\/(?:resolve|blob)\/([\w.-]+)\/(.+)$/u.exec(hint.url.split("?")[0]!);
  if (!place) return null;
  const [, repo, branch, path] = place as unknown as [string, string, string, string], dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const [info, tree] = await Promise.all([hub<{ gated?: unknown }>(repo), hub<TreeRow[]>(`${repo}/tree/${branch}/${dir}`)]), rows = Array.isArray(tree) ? tree : [];
  const make = (row: TreeRow): FileRow => { const base = row.path.split("/").at(-1)!, found = { id: fileId(folder, base), folder, name: base, repo, url: `https://huggingface.co/${repo}/resolve/${branch}/${row.path}`, bytes: row.lfs?.size ?? row.size, sha256: /^[0-9a-f]{64}$/u.test(row.lfs?.oid ?? "") ? row.lfs!.oid : "", gated: Boolean(info?.gated) }; if (!found.sha256 && !found.gated) problems.push(`${found.id}: no digest, so a download could not be verified`); const known = files.get(found.id); if (!known || (known.gated && !found.gated && known.sha256 === found.sha256)) files.set(found.id, found); return files.get(found.id)!; };
  const own = rows.find((row) => row.path === path);
  if (!own || !own.lfs) return null;
  const stem = name.replace(PRECISIONS, ""), others = folder === "diffusion_models" || folder === "text_encoders" ? rows.filter((row) => row !== own && row.lfs && !UNSUITED.test(row.path) && PRECISIONS.test(row.path) && row.path.split("/").at(-1)!.replace(PRECISIONS, "") === stem).map(make) : [];
  return { row: make(own), others };
}

// ---- one template
const oldest = new Map((JSON.parse(readFileSync(join(templates, "index.json"), "utf8")) as { templates: { name: string; minComfyUIVersion?: string }[] }[]).flatMap((group) => group.templates.map((row) => [row.name, row.minComfyUIVersion ?? ""] as const)));
const number = (value: unknown, fallback: number): number => typeof value === "number" ? value : fallback;
async function recipe(family: (typeof FAMILY_SEEDS)[number], pick: Pick): Promise<Record<string, unknown> | null> {
  const id = `${family.id}-${pick.task}`, fail = (why: string): null => { problems.push(`${id} (${pick.template}): ${why}`); return null; };
  let converted;
  try { converted = convertWorkflow(JSON.parse(readFileSync(join(templates, `${pick.template}.json`), "utf8")), table); } catch (error) { return fail(error instanceof Error ? error.message : String(error)); }
  const { graph: raw, places, loaders } = simplify(converted.graph, table, { ...(pick.drop ? { drop: pick.drop } : {}), ...(pick.size ? { size: pick.size } : {}), ...(pick.sizeAt ? { sizeAt: pick.sizeAt } : {}), ...(pick.set ? { set: pick.set } : {}), plainPrompt: true });
  let graph = raw;
  const speechless = ["upscale", "vupscale"].includes(pick.task), value = ([node, input]: Place): unknown => graph[node]!.inputs[input];
  if (!speechless && !places.prompt.length) return fail("no place for the prompt was found");
  if (["edit", "i2i", "inpaint", "i2v", "upscale"].includes(pick.task) && !places.pictures.length) return fail("no picture goes in");

  const multiple = pick.multiple ?? 16;
  if (pick.task === "inpaint") { const why = paintedArea(graph, places, multiple); if (why) return fail(why); }
  else if (pick.task === "edit") workingSize(graph, places, multiple);
  else if (pick.task === "i2v" && !places.width.length) graph = ownSize(graph, places, pick.size ?? [864, 480], table);
  graph = keepUsed(graph, table);
  for (const [index, node] of [...places.pictures, ...places.last].entries()) graph[node]!.inputs.image = `xueness/picture-${index + 1}.png`;
  const trims = optionalPictures(graph, table, places);
  for (const node of places.video) { const name = Object.keys(graph[node]!.inputs).find((key) => ["file", "video"].includes(key)) ?? "file"; graph[node]!.inputs[name] = "xueness/video.mp4"; }
  for (const [node, input] of [...places.prompt, ...places.negative]) if (places.prompt.some((place) => place[0] === node && place[1] === input)) graph[node]!.inputs[input] = "";

  const parts: Record<string, { files: string[]; at: Place[] }> = {}, names: Readonly<Record<string, string>> = { diffusion_models: "model", checkpoints: "checkpoint", text_encoders: "clip", vae: "vae", loras: "lora", latent_upscale_models: "enlarger", clip_vision: "vision", controlnet: "control", model_patches: "patch" };
  for (const loader of loaders) {
    const hint = converted.models.find((model) => model.name === loader.name && model.folder === loader.folder) ?? converted.models.find((model) => model.name === loader.name.split("/").at(-1));
    if (!hint) return fail(`no address for ${loader.folder}/${loader.name}`);
    const found = await addFile(loader.folder, loader.name, hint);
    if (!found) return fail([...unanswered].some((repo) => hint.url.includes(repo)) ? `Hugging Face did not answer about ${hint.url}` : `${hint.url} is not on Hugging Face any more`);
    let role = names[loader.folder] ?? loader.folder; for (let count = 2; role in parts; count += 1) role = `${names[loader.folder] ?? loader.folder}${count}`;
    // The template's own file is what gets downloaded, any other precision will do when it is there. A text encoder
    // loses next to nothing in a small precision, so the smallest one leads.
    const others = found.others.sort((a, b) => a.bytes - b.bytes).map((row) => row.id), smallest = [found.row, ...found.others].sort((a, b) => a.bytes - b.bytes)[0]!.id;
    parts[role] = { files: loader.folder === "text_encoders" ? [smallest, ...[found.row.id, ...others].filter((row) => row !== smallest)] : [found.row.id, ...others], at: loader.at };
  }

  const params: Record<string, unknown> = places.seed.length ? { seed: { default: -1, min: -1, max: Number.MAX_SAFE_INTEGER, step: 1 } } : {}, top = family.kind === "video" ? 1920 : 2048;
  if (places.width.length) for (const side of ["width", "height"] as const) { const size = number(value(places[side][0]!), 1024) * (pick.half ? 2 : 1); params[side] = { default: size, min: 256, max: Math.max(top, size), step: multiple }; } else { places.fullWidth = []; places.fullHeight = []; }
  const steps = [...new Set(places.steps.map(value))], cfg = [...new Set(places.cfg.map(value))];
  if (steps.length === 1 && number(steps[0], 1) > 1) params.steps = { default: steps[0], min: Math.max(1, Math.min(4, number(steps[0], 4))), max: Math.max(12, Math.min(100, number(steps[0], 20) * 2)), step: 1 }; else places.steps = [];
  if (cfg.length === 1 && number(cfg[0], 1) > 1) params.cfg = { default: cfg[0], min: 1, max: 12, step: 0.1 }; else places.cfg = [];
  if (places.negative.length && params.cfg) params.negative = { default: String(value(places.negative[0]!) ?? "") }; else places.negative = [];
  if (places.batch.length === 1 && family.kind === "image" && !places.pictures.length) params.batch = { default: 1, min: 1, max: 8, step: 1 }; else places.batch = [];
  if (pick.clip && places.length.length) params.seconds = { default: pick.clip.seconds, min: 1, max: pick.clip.max, step: 1 }; else places.length = [];
  if (pick.task === "upscale" && places.scale.length) params.scale = { default: 2, min: 1, max: Math.max(4, number(value(places.scale[0]!), 4)), step: 0.5 }; else places.scale = [];
  if (places.grow.length) params.grow = { default: 8, min: 0, max: 64, step: 1 };
  // Work for the time estimate: a fixed schedule names its noise levels, and a first stage at half size is a quarter of the work.
  const fixed = Object.values(graph).filter((node) => node.class_type === "ManualSigmas").map((node) => String(node.inputs.sigmas).split(",").filter((row) => row.trim()).length - 1).sort((a, b) => b - a);
  const passes = params.steps ? 0 : fixed.reduce((sum, count, index) => sum + (index === 0 && (pick.half || pick.sizeAt) ? count / 4 : count), 0) || number(steps[0], 1);
  const broken = sound(graph, table);
  if (broken.length) return fail(broken.slice(0, 3).join("; "));
  const main = parts.model ?? parts.checkpoint;
  if (!main) return fail("no model is loaded");
  return {
    id, task: pick.task, family: family.id, template: pick.template, minComfy: oldest.get(pick.template) ?? "", ...(pick.half ? { half: true } : {}), graph: Object.fromEntries(Object.entries(graph).map(([key, node]) => [key, { class_type: node.class_type, inputs: node.inputs, ...(node._meta?.title ? { _meta: { title: node._meta.title } } : {}) }])),
    places: Object.fromEntries(Object.entries(places).filter(([, rows]) => rows.length)), parts, params, multiple,
    ...(passes ? { passes } : {}), ...(Object.values(graph).some((node) => node.class_type === "SplitImageToTileList") ? { tiled: true } : {}), ...(Object.keys(trims).length ? { trims } : {}),
    ...(places.pictures.length ? { pictures: { min: places.pictures.length - places.optional.length, max: places.pictures.length } } : {}), ...(pick.clip && places.length.length ? { clip: { base: pick.clip.base, every: pick.clip.every, fps: pick.clip.fps } } : {}),
  };
}

const seeds = FAMILY_SEEDS.filter((seed) => !only || seed.id === only), recipes: Record<string, unknown>[] = [], families: Record<string, unknown>[] = [];
for (const seed of seeds) {
  const made = (await Promise.all(seed.picks.map((pick) => recipe(seed, pick)))).filter((row) => row !== null);
  if (!made.length) continue;
  const info = await hub<{ cardData?: Record<string, unknown>; gated?: unknown }>(seed.upstream), said = String(info?.cardData?.license_name ?? info?.cardData?.license ?? "?");
  // A licence changed upstream has to be read again by a person.
  if (info && /^(apache-2\.0|mit)$/iu.test(said) !== /^(Apache-2\.0|MIT)$/u.test(seed.licence.name)) problems.push(`${seed.id}: upstream says "${said}", the seed says "${seed.licence.name}"`);
  const parts = made[0]!.parts as Record<string, { files: string[] }>, main = files.get((parts.model ?? parts.checkpoint)!.files[0]!)!;
  const { picks: _picks, memory, ...facts } = seed;
  families.push({ ...facts, memory: await memoryOf(seed.id, memory, main.gated ? null : main.url), checkedAt: READ_ON });
  recipes.push(...made);
  console.log(`${seed.id}: ${made.map((row) => `${String(row.task)} ${Object.keys(row.graph as object).length} nodes ${Object.keys(row.params as object).join("/")}`).join(" | ")}`);
}
const builtIn = Object.fromEntries(await Promise.all(Object.entries(BUILT_IN).map(async ([id, row]) => [id, { ...row, memory: await memoryOf(id, row.memory, null) }] as const)));

const used = new Set(recipes.flatMap((row) => Object.values(row.parts as Record<string, { files: string[] }>).flatMap((part) => part.files)));
const catalog = { schema: 1, generatedAt: new Date().toISOString().slice(0, 10), comfyui: comfyVersion, boards: { ...BOARDS, readOn: READ_ON }, families, builtIn, files: [...files.values()].filter((file) => used.has(file.id)).sort((a, b) => a.id.localeCompare(b.id)), recipes };
console.log(`\n${families.length} families, ${recipes.length} recipes, ${catalog.files.length} files`);
if (problems.length) console.log(`\nLeft out or to be looked at:\n${problems.map((row) => `- ${row}`).join("\n")}`);
// A list with holes would drop models that are still there.
if (unanswered.size) { console.error(`\nNot written: no answer about ${[...unanswered].join(", ")}. Try again later.`); process.exit(1); }
if (!args.includes("--check")) { writeFileSync(OUT, `${JSON.stringify(catalog)}\n`); console.log(`\nWritten to ${OUT} (${(JSON.stringify(catalog).length / 1024).toFixed(0)} KB)`); }
