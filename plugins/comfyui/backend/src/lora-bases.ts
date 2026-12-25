/**
 * What the community calls a model. Sites add and rename base models all the time, so the lists are asked for live
 * (community.ts); written down here are only names that nobody could guess from the model's own, and they give way to
 * what a site says now.
 */
import { RECIPES } from "./catalog.ts";
import { CATALOGUE } from "./catalogue.ts";
import { FAMILIES } from "./families.ts";
import type { Base, SourceId } from "./lora-types.ts";
import { MODEL_FILES } from "./model-files.ts";

/** Family: [names on Civitai, repositories the others name as the base model]. The first is the best match. */
const NAMES: Readonly<Record<string, readonly [civitai: readonly string[], repos: readonly string[]]>> = {
  krea2: [["Krea 2 Turbo", "Krea 2"], ["krea/Krea-2-Turbo", "krea/Krea-2-Raw"]],
  zimage: [["ZImageTurbo"], ["Tongyi-MAI/Z-Image-Turbo"]],
  zimagebase: [["ZImageBase"], ["Tongyi-MAI/Z-Image"]],
  klein: [["Flux.2 Klein 4B", "Flux.2 Klein 4B-base"], ["black-forest-labs/FLUX.2-klein-4B", "black-forest-labs/FLUX.2-klein-base-4B"]],
  klein9b: [["Flux.2 Klein 9B", "Flux.2 Klein 9B-base"], ["black-forest-labs/FLUX.2-klein-9B", "black-forest-labs/FLUX.2-klein-base-9B"]],
  flux2dev: [["Flux.2 D"], ["black-forest-labs/FLUX.2-dev"]],
  flux3klein: [["Flux.3 Klein", "Flux.3 Klein-base"], ["black-forest-labs/flux-3-image-klein", "black-forest-labs/flux-3-image-klein-base"]],
  // Krea Dev has the layers of FLUX.1 Dev, whose LoRAs it takes.
  flux1krea: [["Flux.1 Krea", "Flux.1 D"], ["black-forest-labs/FLUX.1-Krea-dev", "black-forest-labs/FLUX.1-dev"]],
  schnell: [["Flux.1 S"], ["black-forest-labs/FLUX.1-schnell"]],
  kontext: [["Flux.1 Kontext"], ["black-forest-labs/FLUX.1-Kontext-dev"]],
  qwen: [["Qwen 2.1"], ["Qwen/Qwen-Image-2.1"]],
  qwenturbo: [["Qwen 2.1 Turbo", "Qwen 2.1"], ["Qwen/Qwen-Image-2.1-Turbo", "Qwen/Qwen-Image-2.1"]],
  qwen2512: [["Qwen"], ["Qwen/Qwen-Image-2512", "Qwen/Qwen-Image"]],
  qwenedit: [["Qwen"], ["Qwen/Qwen-Image-Edit-2511", "Qwen/Qwen-Image-Edit-2509", "Qwen/Qwen-Image-Edit"]],
  sdxl: [["SDXL 1.0"], ["stabilityai/stable-diffusion-xl-base-1.0"]],
  sd35: [["SD 3.5 Large", "SD 3.5"], ["stabilityai/stable-diffusion-3.5-large"]],
  chroma: [["Chroma"], ["lodestones/Chroma1-HD", "lodestones/Chroma"]],
  hidream: [["HiDream"], ["HiDream-ai/HiDream-I1-Full", "HiDream-ai/HiDream-I1-Dev"]],
  hidreamo1: [["HiDream-O1"], ["HiDream-ai/HiDream-O1-Image"]],
  anima: [["Anima", "Anima Turbo"], ["circlestone-labs/Anima"]],
  ernie: [["Ernie Turbo", "Ernie"], ["baidu/ERNIE-Image-Turbo", "baidu/ERNIE-Image"]],
  ideogram46: [["Ideogram 4.6"], ["ideogram-ai/Ideogram-4.6-dev"]],
  moss: [["MOSS Image", "MOSS Image Turbo"], ["OpenMOSS-Team/MOSS-Image-SFT", "OpenMOSS-Team/MOSS-Image-Base"]],
  boogu: [["Boogu", "Boogu Turbo"], ["Boogu/Boogu-Image-0.1-Turbo", "Boogu/Boogu-Image-0.1"]],
  mageflow: [["MageFlow Turbo", "MageFlow"], []],
  h3image: [["MiniMax H3 Image"], ["MiniMaxAI/MiniMax-H3-Image"]],
  h3: [["MiniMax H3"], ["MiniMaxAI/MiniMax-H3"]],
  wan5b: [["Wan Video 2.2 TI2V-5B"], ["Wan-AI/Wan2.2-TI2V-5B"]],
  wan14b: [["Wan Video 2.2 T2V-A14B", "Wan Video 2.2 I2V-A14B"], ["Wan-AI/Wan2.2-T2V-A14B", "Wan-AI/Wan2.2-I2V-A14B"]],
  wan21s: [["Wan Video 1.3B t2v"], ["Wan-AI/Wan2.1-T2V-1.3B"]],
  ltx25: [["LTXV 2.5"], ["Lightricks/LTX-2.5"]],
  ltx23: [["LTXV 2.3"], ["Lightricks/LTX-2.3"]],
  ltx2: [["LTXV2"], ["Lightricks/LTX-2"]],
  // Civitai files the older, different HunyuanVideo under the only name it has.
  hunyuan15: [[], ["tencent/HunyuanVideo-1.5"]],
};
/** Versions of another family whose LoRAs are listed under that one. */
const APART: ReadonlySet<string> = new Set(["pikah3", "fasth3"]);

/** Words that say nothing about which model it is, and words for a version of one. */
const FILLER = /^(?:image|images|video|model|diffusers?|comfyui|repackaged|official|hf)$/u, VARIANT = /^(?:turbo|dev|raw|base|fast|flash|lite|pro|max|hd|xl|sft|edit|distilled|preview|instruct|v)$/u;
/** "Krea-2-Turbo", "Krea 2 Turbo" and "krea2_turbo" are the same words. */
export function wordsOf(name: string): string[] {
  return name.slice(name.lastIndexOf("/") + 1).replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2").toLowerCase().match(/\d+(?:\.\d+)*|\p{L}+/gu) ?? [];
}
const core = (name: string): string[] => wordsOf(name).filter((word) => !FILLER.test(word)).sort();
/** Two names for one model, whatever the order, capitals and separators. */
export const sameModel = (a: string, b: string): boolean => { const left = core(a).join(" "); return left !== "" && left === core(b).join(" "); };
const lineOf = (name: string): string => core(name.replace(/[\s_-]v\d+(?:\.\d+)*[a-z]?(?=[\s_-]|$)/giu, "")).filter((word) => !VARIANT.test(word)).join(" ");
/** Versions of one model: "Z-Image Turbo" and "Z-Image", "Anima" and "Anima-Base-v1.0-Diffusers", but not Krea 1 and Krea 2. */
export const sameLine = (a: string, b: string): boolean => { const left = lineOf(a); return left !== "" && left === lineOf(b); };
/** "Krea 3" is what a site may call all versions of Krea 3, so it also serves "Krea 3 Turbo", but not Krea 2. */
const serves = (base: string, name: string): boolean => { const left = core(base), all = core(name); return left.length > 0 && left.every((word) => all.includes(word)) && all.every((word) => left.includes(word) || VARIANT.test(word)); };

/** Whether a file goes by this name: "illustriousXL_v01" is an Illustrious, "animagine-xl" is no Anima. */
export function namedAfter(file: string, base: string): boolean {
  const words = wordsOf(file.replaceAll("\\", "/").replace(/\.\w+$/u, "")), wanted = wordsOf(base).join("");
  if (wanted.length < 4) return false;
  return words.some((_, from) => { let so = ""; for (const word of words.slice(from)) { so += word; if (so === wanted) return true; if (!wanted.startsWith(so)) return false; } return false; });
}

/** Repositories whose files belong to this one family alone; people also name these as the base model. */
function ownRepos(family: string): string[] {
  const at = (id: string): string[] => RECIPES.filter((recipe) => recipe.family === id).flatMap((recipe) => Object.values(recipe.parts).flat()).flatMap((id) => { const file = MODEL_FILES[id]!; return ["diffusion_models", "checkpoints"].includes(file.folder) ? [file.repo] : []; });
  const others = new Set(Object.keys(FAMILIES).filter((id) => id !== family).flatMap(at));
  return [...new Set(at(family))].filter((repo) => !others.has(repo));
}
/** The names to ask a site for. `live`: what the site knows now; null when it has never said. */
function namesNow(family: string, source: SourceId, live: readonly Base[] | null): string[] {
  const learned = CATALOGUE.families.find((row) => row.id === family), [civitai, repos] = Object.hasOwn(NAMES, family) ? NAMES[family]! : [[], []];
  if (source !== "civitai") {
    const own = [...new Set([...repos, ...learned ? [learned.upstream] : [], ...ownRepos(family)])], known = new Set(own.map((name) => name.toLowerCase()));
    // Copies of the same model under another account have LoRAs of their own.
    const copies = (live ?? []).map((row) => row.name).filter((name) => !known.has(name.toLowerCase()) && own.some((mine) => sameModel(mine, name)));
    return [...own, ...copies].slice(0, 6);
  }
  if (!live) return [...civitai];
  // Under a name it does not list the site finds nothing, so what it lists now counts, whatever is written above.
  const listed = live.map((row) => row.name), now = civitai.flatMap((name) => listed.includes(name) ? [name] : listed.filter((row) => sameModel(row, name)));
  if (now.length || !learned) return [...new Set(now)];
  const names = [learned.name, learned.upstream], exact = listed.filter((row) => names.some((name) => sameModel(row, name)));
  return exact.length ? exact : listed.filter((row) => names.some((name) => serves(row, name)));
}

interface Index { models: number; names: Map<string, string[]>; families: Map<string, string[]> }
const NOTHING: readonly Base[] = [], indexes = new WeakMap<readonly Base[], Partial<Record<SourceId, Index>>>();
/** Worked out once for each list a site gives, because every card of a page asks. */
function index(source: SourceId, live: readonly Base[] | null): Index {
  const key = live ?? NOTHING, all = indexes.get(key) ?? {}, there = all[source];
  if (there?.models === RECIPES.length) return there;
  const names = new Map(loraFamilies().map((id) => [id, namesNow(id, source, live)])), families = new Map<string, string[]>();
  for (const [id, rows] of names) for (const name of rows) families.set(name.toLowerCase(), [...families.get(name.toLowerCase()) ?? [], id]);
  const made = { models: RECIPES.length, names, families };
  indexes.set(key, { ...all, [source]: made });
  return made;
}

/** Families that can have LoRAs at all: some recipe of theirs takes one. */
export const loraFamilies = (): string[] => [...new Set(RECIPES.filter((recipe) => recipe.takesLora && !APART.has(recipe.family)).map((recipe) => recipe.family))];
export const namesOf = (family: string, source: SourceId, live: readonly Base[] | null): string[] => index(source, live).names.get(family) ?? [];
/** Every family a LoRA made for this base fits. Sites do not agree on capitals. */
export const familiesOfBase = (source: SourceId, base: string, live: readonly Base[] | null): string[] => index(source, live).families.get(base.trim().toLowerCase()) ?? [];
