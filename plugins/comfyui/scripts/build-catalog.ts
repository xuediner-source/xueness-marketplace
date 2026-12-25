/**
 * Writes backend/assets/catalog.json: the generation models the studio can recommend and run beside its hand-written
 * recipes. Everything comes from its source each time, because new models appear every week:
 *
 *   node plugins/comfyui/scripts/build-catalog.ts --templates <workflow_templates checkout>/templates \
 *        --nodes <object_info.json[.gz] of a current ComfyUI> --comfyui <ComfyUI checkout> [--only <family>] [--check]
 *
 * - workflows: the official templates (Comfy-Org/workflow_templates, MIT), made into recipes by backend/src/draft.ts,
 *   the same code that takes in models which come out later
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
import type { ModelHint } from "../backend/src/convert.ts";
import { draft, type Parts } from "../backend/src/draft.ts";
import { readNodes } from "../backend/src/nodes.ts";
import { BOARDS, BUILT_IN, FAMILY_SEEDS, READ_ON, type Memory, type Pick } from "./catalog-seeds.ts";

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
async function recipe(family: (typeof FAMILY_SEEDS)[number], pick: Pick): Promise<Record<string, unknown> | null> {
  const id = `${family.id}-${pick.task}`, fail = (why: string): null => { problems.push(`${id} (${pick.template}): ${why}`); return null; };
  const { task, template, ...help } = pick;
  let made;
  try { made = draft(JSON.parse(readFileSync(join(templates, `${template}.json`), "utf8")), table, task, family.kind, { ...help, multiple: pick.multiple ?? 16, size: pick.size ?? (task === "i2v" ? [864, 480] : [1024, 1024]) }); } catch (error) { return fail(error instanceof Error ? error.message : String(error)); }
  const parts: Parts = {};
  for (const { folder, name, at, hint, role } of made.loaders) {
    const found = await addFile(folder, name, hint);
    if (!found) return fail([...unanswered].some((repo) => hint.url.includes(repo)) ? `Hugging Face did not answer about ${hint.url}` : `${hint.url} is not on Hugging Face any more`);
    // The template's own file is what gets downloaded, any other precision will do when it is there. A text encoder
    // loses next to nothing in a small precision, so the smallest one leads.
    const others = found.others.sort((a, b) => a.bytes - b.bytes).map((row) => row.id), smallest = [found.row, ...found.others].sort((a, b) => a.bytes - b.bytes)[0]!.id;
    parts[role] = { files: folder === "text_encoders" ? [smallest, ...[found.row.id, ...others].filter((row) => row !== smallest)] : [found.row.id, ...others], at };
  }
  const { half, ...rest } = made.finish(parts);
  return { id, task, family: family.id, template, minComfy: oldest.get(template) ?? "", ...(half ? { half } : {}), ...rest };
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
