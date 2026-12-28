/** All recipes, and what the panel is told about them on this computer. */
import { advise, judge, startWith, type Advice, type Surroundings } from "./advice.ts";
import { CATALOGUE, type CatalogueRecipe } from "./catalogue.ts";
import { canRedraw } from "./compose.ts";
import { FAMILIES, family, facts, type Family } from "./families.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import { CATALOGUE_RECIPES, toRecipe } from "./recipes-catalogue.ts";
import { IMAGE_RECIPES } from "./recipes-image.ts";
import { VIDEO_RECIPES } from "./recipes-video.ts";
import { defaults, totalBytes, type Recipe } from "./recipes.ts";
import { ComfyError, TASKS, type Dict, type Task } from "./types.ts";

export type { Surroundings } from "./advice.ts";
export type { Fit, Machine } from "./demand.ts";

const ALL: Recipe[] = [...IMAGE_RECIPES, ...VIDEO_RECIPES, ...CATALOGUE_RECIPES];
/** Grows when the studio takes in a model that came out later (learned.ts). */
export const RECIPES: readonly Recipe[] = ALL;
const BY_ID = new Map(RECIPES.map((recipe) => [recipe.id, recipe]));
export function addRecipe(row: CatalogueRecipe): void {
  const recipe = toRecipe(row, FAMILIES[row.family]!.name);
  ALL.push(recipe); BY_ID.set(recipe.id, recipe); use(recipe);
}
export function dropRecipe(id: string): void {
  const at = ALL.findIndex((recipe) => recipe.id === id);
  if (at < 0) return;
  ALL.splice(at, 1); BY_ID.delete(id);
  USERS.clear();
  RECIPES.forEach(use);
}
export const findRecipe = (id: unknown): Recipe | null => BY_ID.get(String(id)) ?? null;
export function needRecipe(id: unknown): Recipe {
  const recipe = findRecipe(id);
  if (!recipe) throw new ComfyError(404, "unknown_recipe", "没有这个工作流", "There is no such workflow");
  return recipe;
}

const DRAWING: ReadonlySet<string> = new Set(["diffusion_models", "checkpoints"]);
const drawingFiles = (recipe: Recipe): FileId[] => Object.values(recipe.parts).flat().filter((id) => DRAWING.has(MODEL_FILES[id]!.folder));
/** Families that draw with the very same model file: what is made for one of them works in all. */
export function kinOf(recipe: Recipe): string[] {
  const mine = new Set(drawingFiles(recipe));
  return [...new Set([recipe.family, ...RECIPES.filter((row) => row.family !== recipe.family && drawingFiles(row).some((id) => mine.has(id))).map((row) => row.family)])];
}

/** The recipe a task starts with on this computer. */
export const recommend = (task: Task, around: Surroundings): Recipe | null => startWith(task, RECIPES, around);

const round = (value: number): number => Math.round(value * 10) / 10;
/** Recipe facts for the panel and the text model. */
export function describeRecipe(recipe: Recipe, around: Surroundings): Dict {
  const row = judge(recipe, around), { demand } = row;
  return {
    id: recipe.id, task: recipe.task, family: recipe.family, title: recipe.title, params: recipe.params, defaults: defaults(recipe), multiple: recipe.multiple, parts: recipe.parts,
    ...(recipe.pictures ? { pictures: recipe.pictures } : {}), takes: { mask: recipe.takesMask === true, lastImage: recipe.takesLastImage === true, video: recipe.takesVideo === true, checkpoint: recipe.takesCheckpoint === true, lora: recipe.takesLora === true },
    fit: row.fit, files: row.files, uses: row.uses, missing: row.missing, bytes: totalBytes(row.files), missingBytes: row.missingBytes, ready: row.ready, gated: row.gated,
    needs: { whole: round(demand.whole), least: round(demand.least), ram: round(demand.ram), main: round(demand.main), text: round(demand.text), work: round(demand.work) },
    effort: Math.max(0.1, round(row.effort)), seconds: around.seconds?.get(recipe.id) ?? null, quality: row.quality, lacks: row.lacks, minComfy: recipe.minComfy || family(recipe.family).minComfy, template: recipe.template ?? null, kin: kinOf(recipe), redraws: canRedraw(recipe),
  };
}

/** Everything about models the panel shows: each task's advice, and the facts behind it. */
export function describeModels(around: Surroundings): Dict {
  const tasks = TASKS.filter((task) => task !== "custom");
  return {
    best: Object.fromEntries(tasks.flatMap((task) => { const recipe = recommend(task, around); return recipe ? [[task, recipe.id]] : []; })),
    advice: Object.fromEntries(tasks.map((task): [Task, Advice] => [task, advise(task, RECIPES, around).advice])),
    families: Object.values(FAMILIES).map(({ promptGuide: _guide, ...row }) => ({ ...row, released: facts(row.id).released })), recipes: RECIPES.map((recipe) => describeRecipe(recipe, around)),
    catalogue: { generatedAt: CATALOGUE.generatedAt, comfyui: CATALOGUE.comfyui, boards: CATALOGUE.boards, models: Object.keys(FAMILIES).length, files: Object.keys(MODEL_FILES).length },
  };
}

/** The catalogue's file of this name, and whose drawing model it is; null for a file of the user's own. */
export function knownFile(folder: string, name: string): { id: FileId; family: string | null } | null {
  const tail = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1), file = Object.values(MODEL_FILES).find((row) => row.name === tail && row.folder === folder);
  return file ? { id: file.id, family: RECIPES.find((recipe) => drawingFiles(recipe).includes(file.id))?.family ?? null } : null;
}

const USERS = new Map<FileId, Set<string>>();
function use(recipe: Recipe): void { for (const options of Object.values(recipe.parts)) for (const id of options) USERS.set(id, (USERS.get(id) ?? new Set()).add(recipe.family)); }
RECIPES.forEach(use);
/** The family whose licence leaves out whole regions and is the only use of this file; it has to be read first. */
export function limitedBy(id: FileId): Family | null {
  const users = [...USERS.get(id) ?? []].map(family);
  return users.length && users.every((row) => row.licence.excluded) ? users[0]! : null;
}
/** The same for an address, as a template names its files. */
export function limitedAddress(url: string): Family | null {
  const own = Object.values(MODEL_FILES).find((file) => file.url === url);
  return own ? limitedBy(own.id) : /minimax/iu.test(url) ? family("h3") : null;
}
