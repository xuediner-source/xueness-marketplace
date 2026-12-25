/**
 * Which model to use for a task on this computer: one recommendation, a faster and a stronger choice, what else runs,
 * and what does not and why. The panel, the text model and the agent tools all read this one list.
 *
 * The weights below are judgement, kept in one place. The scores are blind votes read from public boards, the memory
 * and effort are estimates; only `measured` comes from this computer.
 */
import { demandOf, fitOf, slowdown, type Demand, type Fit, type Machine } from "./demand.ts";
import { facts, family } from "./families.ts";
import type { Quality } from "./catalogue.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import type { NodeTable } from "./nodes.ts";
import { defaults, recipeFiles, resolveParts, totalBytes, type Installed, type Recipe } from "./recipes.ts";
import { GB, TASKS, text, type Task } from "./types.ts";

/** Points a run loses each time it takes twice as long. */
const PER_DOUBLING = 35, PER_DOUBLING_CAUTIOUS = 90;
/** Points for each GB still to download, for files that need an account, for a licence that rules out paid work, and for models that are here already. */
const PER_GB = 1.5, ACCOUNT = 80, UNPAID = 40, HERE = 60;
/** Where a model on no board is placed: usable, but never ahead of a proven one by its score. */
const UNSCORED = 850;
/** A faster choice takes at most this part of the time; a stronger one scores at least this much more. */
const FASTER = 0.65, STRONGER = 8;

export interface Candidate {
  recipe: Recipe;
  demand: Demand;
  fit: Fit;
  quality: Quality | null;
  files: FileId[];
  /** Like `files`, with what is installed in place of what would be downloaded. */
  uses: FileId[];
  missing: FileId[];
  missingBytes: number;
  ready: boolean;
  /** Hugging Face hands a missing file only to an account that accepted its terms. */
  gated: boolean;
  /** Node classes the running ComfyUI does not have: it is older than the model. */
  lacks: string[];
  /** Effort with borrowing counted in; lower is faster. */
  effort: number;
}
export interface Advice { task: Task; best: string | null; fast: string | null; strong: string | null; more: string[]; beyond: string[] }

export interface Surroundings {
  machine: Machine;
  installed: Installed;
  /** The running ComfyUI's nodes, to notice models it is too old for. */
  table?: NodeTable | null;
  commercialOnly?: boolean;
  /** The user's own key opens files that need an account. */
  unlocked?: boolean;
  /** What a run took on this computer, by recipe. */
  seconds?: ReadonlyMap<string, number>;
}

/** The score for a task; redrawing and repainting have no board of their own, so drawing stands in for them. */
export function qualityOf(recipe: Recipe): Quality | null {
  const { quality } = facts(recipe.family), own = quality?.[recipe.task];
  if (own) return own;
  const near = recipe.task === "i2i" || recipe.task === "inpaint" ? quality?.t2i : undefined;
  return near ? { elo: near.elo, basis: "derived", from: text(`它从文字画图的成绩（${near.from.zh}）`, `its score for drawing from text (${near.from.en})`) } : null;
}

const classes = new Map<string, Set<string>>();
/** The nodes a recipe uses with its default settings. */
function classesOf(recipe: Recipe): Set<string> {
  const known = classes.get(recipe.id) ?? new Set(Object.values(recipe.build({ ...defaults(recipe), prompt: "x", images: ["x.png"], mask: "x.png", video: "x.mp4" }, (role) => role)).map((node) => node.class_type));
  classes.set(recipe.id, known);
  return known;
}

export function judge(recipe: Recipe, around: Surroundings): Candidate {
  const params = defaults(recipe), { missing, used } = resolveParts(recipe, params, around.installed), absent = missing.map((row) => row.file), files = recipeFiles(recipe, params);
  // Judged with the files in use: a more precise one that is already here needs more memory than the recommended one.
  const demand = demandOf(recipe, params, used), fit = fitOf(demand, around.machine);
  return {
    recipe, demand, fit, quality: qualityOf(recipe), files, uses: used, missing: absent, missingBytes: totalBytes(absent), ready: absent.length === 0, gated: !around.unlocked && absent.some((id) => MODEL_FILES[id]!.gated === true),
    lacks: around.table ? [...classesOf(recipe)].filter((name) => !around.table!.has(name)) : [], effort: demand.effort * slowdown(demand, around.machine),
  };
}

const elo = (row: Candidate): number => row.quality?.elo ?? UNSCORED;
function worth(row: Candidate, cautious: boolean): number {
  return elo(row) - (cautious ? PER_DOUBLING_CAUTIOUS : PER_DOUBLING) * Math.log2(row.effort) - PER_GB * row.missingBytes / GB - (row.gated ? ACCOUNT : 0) - (family(row.recipe.family).licence.commercial === "no" ? UNPAID : 0) + (row.ready ? HERE : 0);
}
/** Where nothing fits, the lightest to run and to download comes first, and one whose files do not even fit in RAM last. */
const burden = (row: Candidate, machine: Machine): number => Math.log2(row.effort) + row.missingBytes / GB / 6 + (row.quality ? 0 : 0.5) + (row.gated ? 2 : 0) + (machine.ram !== null && machine.ram + 1 < row.demand.ram ? 4 : 0);

export function advise(task: Task, recipes: readonly Recipe[], around: Surroundings): { advice: Advice; rows: Candidate[] } {
  const { machine } = around, cautious = machine.vram === null || machine.cpuOnly;
  const rows = recipes.filter((recipe) => recipe.task === task && !(around.commercialOnly && family(recipe.family).licence.commercial === "no")).map((recipe) => judge(recipe, around));
  const usable = rows.filter((row) => !row.lacks.length), able = usable.filter((row) => row.fit !== "tight");
  // On a computer that is too small for everything, the lightest is still worth a try, and is marked as such.
  const field = able.length ? able : usable, byWorth = [...field].sort((a, b) => able.length ? worth(b, cautious) - worth(a, cautious) : burden(a, machine) - burden(b, machine)), best = byWorth[0] ?? null;
  const scored = able.filter((row) => row !== best && row.quality), faster = able.filter((row) => row !== best && best && row.effort <= best.effort * FASTER);
  const fast = (faster.filter((row) => row.quality).length ? faster.filter((row) => row.quality) : faster).sort((a, b) => worth(b, true) - worth(a, true))[0] ?? null;
  const strong = best?.quality ? scored.filter((row) => row !== fast && elo(row) >= elo(best) + STRONGER).sort((a, b) => elo(b) - elo(a) || a.effort - b.effort)[0] ?? null : null;
  const named = new Set([best, fast, strong]);
  return {
    rows,
    advice: {
      task, best: best?.recipe.id ?? null, fast: fast?.recipe.id ?? null, strong: strong?.recipe.id ?? null,
      more: byWorth.filter((row) => !named.has(row)).map((row) => row.recipe.id), beyond: rows.filter((row) => !field.includes(row)).sort((a, b) => elo(b) - elo(a)).map((row) => row.recipe.id),
    },
  };
}

/** The recipe a task starts with when the user chose none: the best one that is already here, or the recommendation. */
export function startWith(task: Task, recipes: readonly Recipe[], around: Surroundings): Recipe | null {
  const { advice, rows } = advise(task, recipes, around), order = [advice.best, advice.strong, advice.fast, ...advice.more, ...advice.beyond];
  const here = rows.filter((row) => row.ready && !row.lacks.length).sort((a, b) => Number(b.fit !== "tight") - Number(a.fit !== "tight") || order.indexOf(a.recipe.id) - order.indexOf(b.recipe.id))[0];
  return here?.recipe ?? rows.find((row) => row.recipe.id === advice.best)?.recipe ?? null;
}

/** A short list for the text model: the picks, what is here, and any model the request names. */
export function shortlist(recipes: readonly Recipe[], around: Surroundings, request: string, perTask = 6): Recipe[] {
  const said = request.toLowerCase().replaceAll(/[\s_-]+/gu, ""), named = (recipe: Recipe): boolean => { const { name } = family(recipe.family), plain = name.toLowerCase().replaceAll(/[\s_-]+/gu, ""); return said.includes(plain) || said.includes(plain.replace(/(?:turbo|dev|fast|1\.0|lite)$/u, "")); };
  return TASKS.flatMap((task) => {
    if (!recipes.some((recipe) => recipe.task === task)) return [];
    const { advice, rows } = advise(task, recipes, around), usable = rows.filter((row) => !row.lacks.length), wanted = usable.filter((row) => named(row.recipe));
    const inOrder = [advice.best, advice.fast, advice.strong, ...advice.more, ...advice.beyond].flatMap((id) => usable.filter((row) => row.recipe.id === id)), here = inOrder.filter((row) => row.ready);
    return [...new Set([...wanted, ...here, ...inOrder])].slice(0, Math.max(perTask, wanted.length)).map((row) => row.recipe);
  });
}
