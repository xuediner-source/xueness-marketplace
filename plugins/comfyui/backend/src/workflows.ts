/**
 * The workflow side of the studio: what is worth trying, building one, changing its stages, keeping it, and saying what
 * differs. Every answer carries the graph together with what is read from it, so the panel never shows one and sends
 * another.
 */
import { convertWorkflow, type ModelHint } from "./convert.ts";
import { change, type Change, type Kitchen, type Step } from "./compose.ts";
import { findRecipe, needRecipe } from "./catalog.ts";
import { compare, describeFlow, type FlowView } from "./flow.ts";
import { diffGraph, readGraph, type Graph } from "./graph.ts";
import { MODEL_FILES } from "./model-files.ts";
import type { NodeTable } from "./nodes.ts";
import { readPlaces, readStages } from "./passes.ts";
import { randomSeed, type Recipe } from "./recipes.ts";
import type { Saved, Shelf } from "./shelf.ts";
import type { Studio } from "./studio.ts";
import { buildIdea, findIdea, goalsIn, GOALS, kitchenFor, readStep, suggestFlows, type Goal } from "./suggest.ts";
import { fieldsOf } from "./templates.ts";
import { ComfyError, isDict, isTask, type Dict, type Params, type Problem, type Task } from "./types.ts";
import { validateGraph } from "./validate.ts";

const str = (value: unknown, most = 200): string => typeof value === "string" ? value.trim().slice(0, most) : "";
const taskOf = (value: unknown): Task => isTask(value) && value !== "custom" ? value : "t2i";
const mustFind = (id: unknown): Recipe | null => typeof id === "string" && id ? findRecipe(id) : null;

/** Puts what the form says into a workflow of the user's own: words, pictures, and a fresh seed unless it is kept. */
export function fillIn(graph: Graph, form: { prompt?: string; second?: string; negative?: string; images?: readonly string[]; video?: string; fresh?: boolean }, table: NodeTable | null): Graph {
  const next = structuredClone(graph), stages = readStages(next, table), places = readPlaces(stages), put = (rows: readonly { node: string; input: string }[], value: unknown): void => { for (const { node, input } of rows) next[node]!.inputs[input] = value; };
  if (form.prompt?.trim()) {
    put(places.prompt, form.prompt);
    // A later stage with a text of its own may be told something else, in the way its model likes it.
    if (form.second?.trim()) for (const [at, stage] of stages.entries()) if (stage.kind === "text" && stages.slice(0, at).some((row) => row.kind === "sample")) put(stage.settings.filter((row) => row.key === "prompt" && places.prompt.some((place) => place.node === row.node)), form.second);
  }
  if (form.negative?.trim()) put(places.negative, form.negative);
  let picture = 0;
  for (const place of places.pictures) { const value = place.video ? form.video : form.images?.[picture++]; if (value) put([place], value); }
  if (form.fresh) { const seed = randomSeed(); put(places.seed.filter(({ node, input }) => next[node]!.inputs[input] !== 0 || next[node]!.inputs.add_noise !== "disable"), seed); }
  return next;
}

/** The pictures a workflow already takes. */
const picturesOf = (graph: Graph): string[] => readPlaces(readStages(graph, null)).pictures.flatMap(({ node, input, video }) => { const name = graph[node]!.inputs[input]; return !video && typeof name === "string" && name ? [name] : []; });

export class Workflows {
  private readonly studio: Studio;
  readonly shelf: Shelf;
  constructor(studio: Studio, shelf: Shelf) { this.studio = studio; this.shelf = shelf; }

  private get table(): NodeTable | null { return this.studio.engine.client?.cachedTable ?? null; }
  private async kitchen(task: Task, recipe: Recipe | null, params: unknown): Promise<Kitchen> {
    const { installed } = await this.studio.library.installed();
    return kitchenFor(task, await this.studio.around(installed), recipe, isDict(params) ? params : {});
  }
  /** Everything about a graph the panel shows. Without a running ComfyUI there is no check, and it says so. */
  async describe(graph: Graph, form: { recipe: Recipe; params: Params } | null = null, table = this.table): Promise<{ graph: Graph; flow: FlowView; problems: Problem[]; fields: Dict[]; checked: boolean; download: ModelHint[] }> {
    const problems = table ? validateGraph(graph, table, { allowPaid: form === null }) : [];
    return { graph, flow: describeFlow(graph, table, await this.studio.machine(), form), problems, fields: table ? fieldsOf(graph, table) as unknown as Dict[] : [], checked: table !== null, download: this.hintsFor(problems) };
  }
  /** Where missing files that the catalogue knows can be had. */
  private hintsFor(problems: readonly Problem[]): ModelHint[] {
    const wanted = new Set(problems.filter((row) => row.code === "missing_model").map((row) => String(row.value).split(/[\\/]/u).at(-1)));
    return Object.values(MODEL_FILES).filter((file) => wanted.has(file.name)).map(({ name, folder, url }) => ({ name, folder, url }));
  }

  // -- worth trying --------------------------------------------------------------------------------------------
  async suggestions(query: { task: string; request: string; goal: string; recipe: string }): Promise<Dict> {
    const { installed } = await this.studio.library.installed(), around = await this.studio.around(installed), ideas = this.studio.community.ideas(), goal = (GOALS as readonly string[]).includes(query.goal) ? query.goal as Goal : null;
    return { task: taskOf(query.task), said: goalsIn(query.request), readOn: ideas.readOn, suggestions: suggestFlows(ideas, { task: taskOf(query.task), request: query.request.slice(0, 2000), goal, recipe: mustFind(query.recipe) }, around) };
  }
  /** A suggestion, or stages given one by one, as a workflow that can be looked at, changed and run. */
  async build(input: Dict): Promise<Dict> {
    const task = taskOf(input.task), kitchen = await this.kitchen(task, mustFind(input.recipe), input.params);
    if (Array.isArray(input.steps)) {
      const steps = input.steps.map(readStep);
      if (!steps.length || steps.some((step) => step === null)) throw new ComfyError(400, "bad_steps", "这些步骤读不懂", "These stages could not be read");
      return { ...await this.describe(buildIdea(steps as Step[], task, kitchen)), title: str(input.title, 80), origin: null, task };
    }
    const idea = findIdea(this.studio.community.ideas(), str(input.idea, 40)), made = buildIdea(idea.steps, idea.task, { ...kitchen, recipe: kitchenFor(idea.task, await this.studio.around(kitchen.installed), mustFind(input.recipe), {}).recipe });
    return { ...await this.describe(made), title: idea.title[input.language === "en" ? "en" : "zh"], origin: { kind: "idea", id: idea.id, title: idea.title }, task: idea.task };
  }

  // -- changing one --------------------------------------------------------------------------------------------
  async change(input: Dict): Promise<Dict> {
    const graph = readGraph(input.graph), wanted = readChange(input.change), given = isDict(input.params) ? input.params : {}, kitchen = await this.kitchen(taskOf(input.task), null, { ...given, ...(Array.isArray(given.images) && given.images.length ? {} : { images: picturesOf(graph) }) }), next = change(graph, wanted, { ...kitchen, recipe: (id) => id.startsWith("@") ? kitchen.recipe(id) : needRecipe(id) }, this.table);
    return { ...await this.describe(next), diff: diffGraph(graph, next) };
  }
  async compare(input: Dict): Promise<Dict> {
    const one = (value: unknown): Graph => typeof value === "string" ? this.shelf.need(value).graph : isDict(value) && !Array.isArray(value.nodes) ? readGraph(value) : convertWorkflow(value, this.table ?? new Map()).graph;
    return { differences: compare(one(input.before), one(input.after), this.table) };
  }

  // -- the user's own ------------------------------------------------------------------------------------------
  private async row(saved: Saved): Promise<Dict> {
    const { graph, base, ...rest } = saved, table = this.table, flow = describeFlow(graph, table, await this.studio.machine()), { installed } = await this.studio.library.installed();
    const files = [...new Map(flow.stages.flatMap((stage) => stage.models).map((model) => [`${model.folder}/${model.file}`, model])).values()], missing = files.filter((model) => installed.find(model.folder, model.file.split(/[\\/]/u).at(-1)!) === null).map((model) => model.file);
    return {
      ...rest, base: base && { title: base.title }, changed: base ? compare(base.graph, graph, table).length : 0, missing, total: flow.total,
      steps: flow.stages.filter((stage) => stage.kind === "sample" || stage.kind === "resize").map((stage) => ({ do: stage.kind === "resize" ? "enlarge" : stage.pass === 1 ? "draw" : "redraw", family: stage.family, name: stage.name, denoise: stage.kind === "sample" && (stage.noise?.from ?? 1) < 1 ? stage.noise!.from : null, grow: stage.before && stage.size ? Math.round(stage.size.width / stage.before.width * 10) / 10 : null })),
    };
  }
  async own(): Promise<Dict> { return { workflows: await Promise.all(this.shelf.list().map((row) => this.row(row))) }; }
  async open(id: string): Promise<Dict> { const saved = this.shelf.need(id); return { ...await this.describe(saved.graph), title: saved.title, task: saved.task, origin: { kind: "own", id: saved.id, title: { zh: saved.title, en: saved.title } }, base: saved.base }; }
  async save(input: Dict): Promise<Dict> { return { workflow: await this.row(this.shelf.save(input)) }; }
  async shared(again: boolean): Promise<Dict> {
    const told = await this.studio.community.workflows(again);
    if (!told) throw new ComfyError(502, "source_unreachable", "连不上 Civitai，稍后再试", "Civitai cannot be reached; try again later");
    return { ...told.value, at: told.at, live: told.live };
  }
}

function readChange(value: unknown): Change {
  const bad = (): never => { throw new ComfyError(400, "bad_change", "没看懂要怎么改", "The change could not be read"); };
  if (!isDict(value)) return bad();
  const stage = str(value.stage, 64);
  if (value.op === "add") { const step = readStep(value.step), after = str(value.after, 64); return step && step.do !== "draw" && step.do !== "given" && after ? { op: "add", after, step } : bad(); }
  if (value.op === "remove") return stage ? { op: "remove", stage } : bad();
  if (value.op === "swap") { const recipe = str(value.recipe); return stage && findRecipe(recipe) ? { op: "swap", stage, recipe } : bad(); }
  if (value.op === "lora") { const name = str(value.name, 300), strength = Number(value.strength ?? 1); return stage && name && Number.isFinite(strength) ? { op: "lora", stage, name, strength: Math.min(2, Math.max(-2, strength)) } : bad(); }
  if (value.op === "unlora") { const node = str(value.node, 64); return node ? { op: "unlora", node } : bad(); }
  if (value.op === "size") { const side = (raw: unknown): number => { const number = Math.round(Number(raw) / 8) * 8; return number >= 64 && number <= 8192 ? number : bad(); }; return { op: "size", width: side(value.width), height: side(value.height) }; }
  return bad();
}