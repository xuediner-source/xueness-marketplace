/**
 * Workflows worth trying: what people share and the official library shows, written down in the studio's own form
 * (assets/workflows.json) with where each one was read. What makes a suggestion good for this person is worked out
 * here, from the task, their words, their card and the models they have.
 *
 * The list is data and nothing else. A newer one is read from the marketplace's repository while the studio is used, so
 * a good workflow found tomorrow needs no new version; it can only name recipes and settings this version knows.
 */
import { readFileSync } from "node:fs";
import { advise } from "./advice.ts";
import { findRecipe, needRecipe, recommend, RECIPES, type Surroundings } from "./catalog.ts";
import { canRedraw, compose, type Kitchen, type Step } from "./compose.ts";
import { describeFlow, type FlowView } from "./flow.ts";
import { family } from "./families.ts";
import type { Graph } from "./graph.ts";
import { MODEL_FILES, isFileId, type FileId } from "./model-files.ts";
import { complete, resolveParts, totalBytes, type Recipe } from "./recipes.ts";
import { ComfyError, isDict, isTask, text, type Dict, type Task, type Text } from "./types.ts";

export const GOALS = ["detail", "large", "text", "people", "fast", "control", "keep", "video"] as const;
export type Goal = typeof GOALS[number];
export interface Source { name: Text; url: string; date: string }
interface Common { id: string; task: Task; goals: Goal[]; title: Text; good: Text; why: Text; example: Text; note: Text | null }
export interface FlowIdea extends Common { steps: Step[]; sources: Source[] }
export interface TemplateIdea extends Common { template: string }
export interface Ideas { revision: number; readOn: string; flows: FlowIdea[]; templates: TemplateIdea[] }

// -- reading the list ---------------------------------------------------------------------------------------------
const words = (value: unknown, most = 600): Text | null => isDict(value) && typeof value.zh === "string" && typeof value.en === "string" && value.zh && value.en && value.zh.length <= most && value.en.length <= most ? { zh: value.zh, en: value.en } : null;
/** A source by its own name, which needs no translation, or in both languages. */
const called = (value: unknown): Text | null => typeof value === "string" && value ? text(value.slice(0, 80), value.slice(0, 80)) : words(value, 80);
const number = (value: unknown, min: number, max: number): number | null => typeof value === "number" && value >= min && value <= max ? value : null;
const SETS = new Set(["steps", "cfg", "sampler", "scheduler", "scale", "seconds", "turbo", "shift"]);
const setOf = (value: unknown): { set?: Dict } => { const set = Object.fromEntries(Object.entries(isDict(value) ? value : {}).filter(([key, item]) => SETS.has(key) && ["number", "string", "boolean"].includes(typeof item))); return Object.keys(set).length ? { set } : {}; };
/** `@` stands for the recipe in use, `@fast` for the quickest one, `@i2v` for the best one of that task. */
const names = (value: unknown): value is string => typeof value === "string" && (value === "@" || value === "@fast" || value.startsWith("@") && isTask(value.slice(1)) || findRecipe(value) !== null);

export function readStep(value: unknown): Step | null {
  if (!isDict(value)) return null;
  const { recipe } = value, upscaler = isFileId(value.with) && MODEL_FILES[value.with]!.folder === "upscale_models" ? { with: value.with } : {};
  if (value.do === "given") return { do: "given" };
  if (value.do === "sharpen") return { do: "sharpen", strength: number(value.strength, 0, 5) ?? 0.4 };
  if (value.do === "enlarge") { const grow = number(value.grow, 1, 8); return grow ? { do: "enlarge", grow, ...upscaler } : null; }
  if (!names(recipe)) return null;
  if (value.do === "draw" || value.do === "through") return { do: value.do, recipe, ...setOf(value.set) };
  if (value.do !== "redraw") return null;
  const denoise = number(value.denoise, 0.01, 1), known = findRecipe(recipe);
  if (!denoise || known && !canRedraw(known)) return null;
  return { do: "redraw", recipe, denoise, grow: number(value.grow, 0.25, 8) ?? 1, by: value.by === "latent" ? "latent" : "picture", ...(typeof value.method === "string" ? { method: value.method } : {}), ...upscaler, ...(value.tiles === true ? { tiles: true } : {}), ...setOf(value.set) };
}
function common(row: Dict): Common | null {
  const title = words(row.title, 80), good = words(row.good, 200), why = words(row.why), example = words(row.example), goals = Array.isArray(row.goals) ? GOALS.filter((goal) => (row.goals as unknown[]).includes(goal)) : [];
  return typeof row.id === "string" && /^[\w-]{1,40}$/u.test(row.id) && isTask(row.task) && row.task !== "custom" && title && good && why && example ? { id: row.id, task: row.task, goals, title, good, why, example, note: words(row.note) } : null;
}
/** Takes what it understands and leaves out the rest: a newer list may speak of models this version does not have. */
export function readIdeas(raw: unknown): Ideas | null {
  if (!isDict(raw) || raw.schema !== 1 || typeof raw.revision !== "number" || !Array.isArray(raw.flows)) return null;
  const flows = raw.flows.filter(isDict).flatMap((row): FlowIdea[] => {
    const base = common(row), steps = (Array.isArray(row.steps) ? row.steps : []).map(readStep);
    const sources = (Array.isArray(row.sources) ? row.sources.filter(isDict) : []).flatMap((item): Source[] => { const name = called(item.name); return name && typeof item.url === "string" && /^https:\/\/[\w.-]+\//u.test(item.url) ? [{ name, url: item.url.slice(0, 300), date: String(item.date ?? "").slice(0, 10) }] : []; });
    return base && steps.length > 0 && steps.length <= 6 && steps.every((step) => step !== null) && ["draw", "given"].includes(steps[0]!.do) && sources.length ? [{ ...base, steps, sources }] : [];
  });
  const templates = (Array.isArray(raw.templates) ? raw.templates.filter(isDict) : []).flatMap((row): TemplateIdea[] => { const base = common(row); return base && typeof row.template === "string" && /^[\w.\- ]{1,120}$/u.test(row.template) ? [{ ...base, template: row.template }] : []; });
  return flows.length ? { revision: raw.revision, readOn: String(raw.readOn ?? "").slice(0, 10), flows, templates } : null;
}
let shipped: Ideas | null = null;
export const ownIdeas = (): Ideas => shipped ??= readIdeas(JSON.parse(readFileSync(new URL("../assets/workflows.json", import.meta.url), "utf8")))!;

// -- making one of them -------------------------------------------------------------------------------------------
/** The recipe a name stands for on this computer; `chosen`: the one in the form. */
function resolver(task: Task, around: Surroundings, chosen: Recipe | null): (id: string) => Recipe {
  return (id) => {
    if (!id.startsWith("@")) return needRecipe(id);
    const wanted = id === "@" || id === "@fast" ? task : id.slice(1) as Task;
    if (id === "@fast") { const { advice } = advise(wanted, RECIPES, around), fast = findRecipe(advice.fast ?? advice.best); if (fast) return fast; }
    const found = chosen?.task === wanted ? chosen : recommend(wanted, around);
    if (!found) throw new ComfyError(422, "no_recipe", "现在没有能做这个的模型", "There is no model for this right now");
    return found;
  };
}
export const kitchenFor = (task: Task, around: Surroundings, chosen: Recipe | null, params: Dict): Kitchen => ({ recipe: resolver(task, around, chosen), installed: around.installed, params });

interface Needs { files: FileId[]; missing: FileId[]; recipes: Recipe[] }
function needsOf(steps: readonly Step[], kitchen: Kitchen): Needs {
  const files = new Set<FileId>(), missing = new Set<FileId>(), recipes: Recipe[] = [];
  for (const step of steps) {
    if ("with" in step && step.with) { files.add(step.with); const { folder, name } = MODEL_FILES[step.with]!; if (kitchen.installed.find(folder, name) === null) missing.add(step.with); }
    if (!("recipe" in step)) continue;
    const recipe = kitchen.recipe(step.recipe), parts = resolveParts(recipe, complete(recipe, { ...step.set, prompt: "x" }), kitchen.installed);
    recipes.push(recipe); parts.used.forEach((id) => files.add(id)); parts.missing.forEach(({ file }) => missing.add(file));
  }
  return { files: [...files], missing: [...missing], recipes };
}

export interface Suggestion {
  id: string; kind: "flow" | "template"; task: Task; goals: Goal[]; title: Text; good: Text; why: Text; example: Text; note: Text | null; sources: Source[];
  /** What each stage does, for the small drawing of it. */
  steps: { do: Step["do"]; family: string | null; name: string | null; denoise: number | null; grow: number | null }[];
  files: FileId[]; missing: FileId[]; missingBytes: number; ready: boolean; gated: boolean;
  /** Node types the running ComfyUI does not have. */
  lacks: string[]; total: FlowView["total"];
  /** Families whose licence is no plain yes to commercial use. */
  licences: { family: string; name: string; commercial: "conditional" | "no" }[];
  /** It speaks to what the person wrote. */
  fits: boolean; template: string | null;
}
/** What somebody most likely cares about, told from their words. */
const HINTS: Readonly<Record<Goal, RegExp>> = {
  detail: /细节|质感|高清|清晰|纹理|detail|texture|sharp|crisp/iu, large: /大图|海报|打印|壁纸|封面|4k|8k|2k|print|poster|wallpaper|large/iu, text: /文字|写着|字样|标题|招牌|海报|logo|排版|lettering|text|sign|title|typograph/iu,
  people: /人像|肖像|女|男|脸|皮肤|自拍|portrait|person|woman|man|face|skin|selfie/iu, fast: /快|草图|试试|多出几张|quick|fast|draft|sketch/iu, control: /姿势|线稿|照着|参考|构图一样|pose|line art|depth|reference/iu, keep: /不变|保持|别动|其余|keep|unchanged|same/iu, video: /视频|动起来|镜头|video|animate|camera/iu,
};
export const goalsIn = (request: string): Goal[] => GOALS.filter((goal) => HINTS[goal].test(request));

const stepView = (step: Step, kitchen: Kitchen): Suggestion["steps"][number] => { const recipe = "recipe" in step ? kitchen.recipe(step.recipe) : null; return { do: step.do, family: recipe?.family ?? null, name: recipe ? family(recipe.family).name : null, denoise: step.do === "redraw" ? step.denoise : null, grow: step.do === "redraw" || step.do === "enlarge" ? step.grow ?? 1 : step.do === "through" && typeof step.set?.scale === "number" ? step.set.scale : null }; };
const limits = (recipes: readonly Recipe[]): Suggestion["licences"] => [...new Set(recipes.map((recipe) => recipe.family))].flatMap((id) => { const { licence, name } = family(id); return licence.commercial === "yes" ? [] : [{ family: id, name, commercial: licence.commercial }]; });

export function buildIdea(steps: readonly Step[], task: Task, kitchen: Kitchen): Graph { return compose(steps, kitchen, task); }

/** Wishes only a workflow made for them can meet; more detail or a larger picture any of them gives. */
const SPECIAL: ReadonlySet<Goal> = new Set<Goal>(["text", "people", "control", "keep"]);
/** The suggestions for a task, the most useful for this person first. */
export function suggestFlows(ideas: Ideas, ask: { task: Task; request: string; goal: Goal | null; recipe: Recipe | null }, around: Surroundings): Suggestion[] {
  const said = goalsIn(ask.request), rows: { row: Suggestion; score: number }[] = [];
  for (const [place, idea] of ideas.flows.entries()) {
    if (idea.task !== ask.task || ask.goal && !idea.goals.includes(ask.goal)) continue;
    try {
      const kitchen = kitchenFor(ask.task, around, ask.recipe, { prompt: "x", images: ["xueness/picture.png"], video: "xueness/video.mp4", mask: "xueness/mask.png" }), { files, missing, recipes } = needsOf(idea.steps, kitchen), graph = compose(idea.steps, kitchen, ask.task), licences = limits(recipes);
      if (around.commercialOnly && licences.some((row) => row.commercial === "no")) continue;
      // The same model once more adds nothing when the idea was to bring in another one.
      const { total } = describeFlow(graph, around.table ?? null, around.machine), lacks = around.table ? [...new Set(Object.values(graph).map((node) => node.class_type))].filter((name) => !around.table!.has(name)) : [], missingBytes = totalBytes(missing), fits = idea.goals.some((goal) => said.includes(goal));
      rows.push({
        row: { id: idea.id, kind: "flow", task: idea.task, goals: idea.goals, title: idea.title, good: idea.good, why: idea.why, example: idea.example, note: idea.note, sources: idea.sources, steps: idea.steps.map((step) => stepView(step, kitchen)), files, missing, missingBytes, ready: !missing.length, gated: !around.unlocked && missing.some((id) => MODEL_FILES[id]!.gated === true), lacks, total, licences, fits, template: null },
        score: (missing.length ? 0 : 40) + (fits ? 30 : 0) + ({ good: 24, unknown: 12, slow: 10, tight: -40 })[total?.fit ?? "unknown"] - Math.min(20, missingBytes / 1e9) - (lacks.length ? 60 : 0) - place * 1.5,
      });
    } catch (error) { if (!(error instanceof ComfyError)) throw error; }
  }
  const own = rows.sort((a, b) => b.score - a.score).map(({ row }) => row);
  const more = ideas.templates.filter((idea) => idea.task === ask.task && (!ask.goal || idea.goals.includes(ask.goal))).map((idea): Suggestion => ({ id: idea.id, kind: "template", task: idea.task, goals: idea.goals, title: idea.title, good: idea.good, why: idea.why, example: idea.example, note: idea.note, sources: [{ name: text(`官方模板 ${idea.template}`, `Official template ${idea.template}`), url: "https://github.com/Comfy-Org/workflow_templates", date: "" }], steps: [], files: [], missing: [], missingBytes: 0, ready: false, gated: false, lacks: [], total: null, licences: [], fits: idea.goals.some((goal) => said.includes(goal)), template: idea.template }));
  // Somebody who wrote about a pose is looking for just that, whatever else is ready.
  const asked = ({ goals: [main] }: Suggestion): boolean => main !== undefined && SPECIAL.has(main) && (ask.goal === main || said.includes(main));
  return [...own.filter((row) => row.fits && row.ready), ...more.filter(asked), ...own.filter((row) => !(row.fits && row.ready)), ...more.filter((row) => !asked(row))];
}
export function findIdea(ideas: Ideas, id: string): FlowIdea { const found = ideas.flows.find((idea) => idea.id === id); if (!found) throw new ComfyError(404, "unknown_workflow", "没有这个工作流建议", "There is no such suggestion"); return found; }
