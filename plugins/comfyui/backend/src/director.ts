/**
 * The text model's part: plan a request, change a workflow in small checked steps, repair one that failed.
 *
 * The model never hands over a finished workflow to be trusted. It picks a recipe and settings, or lists edits;
 * every answer is applied to a copy, checked against the installation, and sent back with the exact reasons when it
 * would not run. Only a workflow that passes (or needs nothing but a download) comes out.
 */
import { shortlist } from "./advice.ts";
import { SETTABLE, type Decisions } from "./arrange.ts";
import { kinOf, needRecipe, recommend, RECIPES, type Surroundings } from "./catalog.ts";
import { applyOps, diffGraph, readOps, type Graph } from "./graph.ts";
import { searchNodes, type NodeSpec, type NodeTable } from "./nodes.ts";
import type { LoraRecord, LoraUse } from "./lora-types.ts";
import { editMessages, foundNodes, LAST_WORD, nodesIn, planMessages, refusedEdits, TRANSCRIBE_RETRY, waysFor, wordsMessages, type FlowWords, type Message, type StageWords, type WordsContext } from "./prompts.ts";
import { complete, defaults, plainWords, readLoras, resolveParts, withTriggers, type RecordOf, type Recipe } from "./recipes.ts";
import { readStep } from "./suggest.ts";
import { describeForModel } from "./troubles.ts";
import { ComfyError, isDict, TASKS, text, type Dict, type ParamKey, type Params, type Problem, type Task, type Text } from "./types.ts";
import { FIXABLE, validateGraph } from "./validate.ts";

/** One question to the chosen text model; null when it gave no usable answer. `about` says to the person looking on what it is for. */
export type Ask = (messages: Message[], maxOutputTokens: number, about?: Text) => Promise<string | null>;

/**
 * A model that thinks first spends most of the answer on that: one used all of 3000 tokens before its first word
 * (Muse 1.5 30B, 2026-12-24) and 2300 on an ordinary plan. The host still keeps to what the model itself allows.
 */
const PLAN_TOKENS = 8000, EDIT_TOKENS = 8000;
/** Rounds in all, and how many of them may go on looking nodes up: the same model searched six times and changed nothing. */
const MAX_ROUNDS = 6, MAX_SEARCHES = 3;

/** The first complete JSON object in an answer; thinking text and code fences around it do no harm. */
export function readJsonAnswer(answer: string): Dict | null {
  const body = answer.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/giu, "");
  for (let start = body.indexOf("{"); start >= 0; start = body.indexOf("{", start + 1)) {
    let depth = 0, quoted = false;
    for (let at = start; at < body.length; at += 1) {
      const char = body[at];
      if (quoted) { if (char === "\\") at += 1; else if (char === '"') quoted = false; continue; }
      if (char === '"') quoted = true;
      else if (char === "{") depth += 1;
      else if (char === "}" && (depth -= 1) === 0) {
        try { const value: unknown = JSON.parse(body.slice(start, at + 1)); if (isDict(value)) return value; } catch { /* try the next brace */ }
        break;
      }
    }
  }
  return null;
}

/** A model that will not do it says so in a sentence, and asking for the form again changes nothing. */
const DECLINES = /抱歉|对不起|很遗憾|(?:无法|不能|不可以|不便)(?:帮|协助|提供|生成|创作|满足|处理|完成|为你|写)|\b(?:sorry|I(?:'m| am) (?:unable|not able)|I (?:can(?:no|')t|won't|will not) (?:help|assist|create|write|provide|do|fulfil))\b/iu;
const declined = (answer: string): boolean => DECLINES.test(answer.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/giu, "").replaceAll("’", "'").slice(0, 600));

export async function askJson(ask: Ask, messages: Message[], tokens: number, about: Text, whole: (value: Dict) => boolean = () => true, transcribeRetry: string | null = null): Promise<{ value: Dict; answer: string }> {
  let filterBlocked = false;
  const askSafe = async (msgs: Message[], label: Text): Promise<string | null> => {
    try {
      filterBlocked = false;
      return await ask(msgs, tokens, label);
    } catch (error) {
      const msg = String(error instanceof Error ? error.message : error);
      if (FILTER_BLOCK_RE.test(msg)) { filterBlocked = true; return null; }
      throw error;
    }
  };
  let answer = await askSafe(messages, about);
  const maxAttempts = transcribeRetry ? 3 : 2;
  let usedTranscribe = false;
  const badPrompt = (value: Dict | null): boolean => value !== null && typeof value.prompt === "string" && (declined(value.prompt) || value.prompt.trim().length < 2);
  const usable = (value: Dict | null): value is Dict => value !== null && whole(value) && !badPrompt(value);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (answer === null && !filterBlocked) {
      if (attempt < maxAttempts - 1) {
        answer = await askSafe([...messages, { role: "user", content: FORMAT_RETRY }], text("文本模型没有完整回答，请它直接写出 JSON", "No complete answer; asked to write the JSON directly"));
        continue;
      }
      throw new ComfyError(502, "text_model_silent", "文本模型没有给出完整的回答，可能是想得太久了。再试一次，或换一个模型", "The text model gave no complete answer; it may have thought for too long. Try again or choose another model");
    }
    const value = answer === null ? null : readJsonAnswer(answer);
    // A valid JSON wins even if the model put a polite remark around it; only field content or bare refusals count as refusal.
    if (answer !== null && usable(value)) return { value, answer };
    if (attempt < maxAttempts - 1) {
      const refused = filterBlocked || (answer !== null && (declined(answer) || badPrompt(value)));
      const doTranscribe = refused && transcribeRetry !== null && !usedTranscribe;
      const retryText = doTranscribe ? (usedTranscribe = true, transcribeRetry) : FORMAT_RETRY;
      const label = doTranscribe
        ? text("模型拒写，改用纯画面转写要求重试一次", "Model declined; retrying with direct visual-transcription instruction")
        : text("回答的格式不对，请它只重发完整 JSON", "The answer was not complete JSON; asked for the JSON object only");
      const priorAnswer = answer !== null && answer.trim() ? answer.slice(0, 3000) : "I'm sorry, I cannot generate that content.";
      answer = await askSafe([...messages, { role: "assistant", content: priorAnswer }, { role: "user", content: retryText }], label);
    }
  }
  if (filterBlocked) throw new ComfyError(422, "provider_content_filtered", "模型供应商接口的内容过滤拦截了这次请求（不是画室拦的），换一个导演模型试试", "The model provider's content filter blocked this request, not the studio. Try another text model");
  if (answer !== null && declined(answer)) throw new ComfyError(422, "text_model_declined", "是这个文本模型不肯写，不是画室拦的。换一个文本模型试试", "This text model declined to write it; the studio did not stop it. Try another text model");
  throw new ComfyError(502, "text_model_unclear", "文本模型的回答格式不对，请再试一次或换一个模型", "The text model's answer could not be read; try again or choose another model");
}

const FORMAT_RETRY = "Answer again with one complete JSON object containing every required field, with no apology, explanation or refusal text in any field.";
const FILTER_BLOCK_RE = /content_filter|safety filter|content_policy|inappropriate content|sensitive content/iu;

const line = (value: unknown, max: number): string => typeof value === "string" ? value.trim().slice(0, max) : "";

export interface PlanRequest {
  request: string;
  /** Null lets the model choose the task. */
  task: Task | null;
  /** Null lets the model choose among the recipes for the task. */
  recipe: string | null;
  params: Dict;
  language: "zh" | "en";
}
export interface Plan {
  recipe: Recipe;
  params: Params;
  title: string;
  camera: string;
  motion: string;
  note: string;
  graph: Graph;
  problems: Problem[];
  /** What the text model added beyond the recipe. */
  changes: { summary: string; diff: ReturnType<typeof diffGraph> } | null;
  /** A workflow of several stages it chose from those on offer; the caller builds it. */
  workflow: string | null;
}
export interface Studio extends Surroundings { table: NodeTable; ask: Ask; /** What is known of an installed LoRA. */ recordOf?: RecordOf; /** The names ComfyUI lists. */ loraFiles?: readonly string[]; /** Workflows of several stages that are ready. */ flows?: readonly FlowWords[] }

/** Recipes that can serve this request, given what the user put in. */
export function candidates(request: Pick<PlanRequest, "task" | "recipe" | "params">): Recipe[] {
  if (request.recipe) return [needRecipe(request.recipe)];
  const pictures = Array.isArray(request.params.images) ? request.params.images.length : 0, mask = Boolean(request.params.mask), video = Boolean(request.params.video);
  const tasks: readonly Task[] = request.task ? [request.task] : mask ? ["inpaint"] : video ? ["vupscale"] : pictures ? ["edit", "i2i", "i2v", "upscale"] : ["t2i", "t2v"];
  // A task the user picked keeps all its recipes; what is still missing is asked for later.
  return RECIPES.filter((recipe) => tasks.includes(recipe.task) && (request.task !== null || pictures <= (recipe.pictures?.max ?? 0)));
}

export async function plan(request: PlanRequest, studio: Studio): Promise<Plan> {
  const own = readLoras(request.params), record = studio.recordOf ?? (() => null), all = candidates(request);
  // LoRAs that are switched on choose the model: on another one they do nothing.
  const homes = new Set(own.flatMap((use) => record(use.name)?.families ?? [])), suited = request.recipe ? [] : all.filter((recipe) => recipe.takesLora && kinOf(recipe).some((id) => homes.has(id)));
  const able = suited.length ? suited : all, recipes = shortlist(able, studio, request.request);
  if (able.length === 0 || recipes.length === 0) throw new ComfyError(422, "no_recipe", "现有的工作流都做不了这个组合，换一个任务或少放几张图试试", "No workflow does this combination; try another task or fewer pictures");
  const { images, mask, video, lastImage, loras: _loras, lora: _lora, loraStrength: _strength, ...settings } = request.params, fixed = Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const offered = fitting(recipes, own, studio);
  const messages = planMessages(request.request, { recipes, suggested: new Set([...new Set(recipes.map((recipe) => recipe.task))].flatMap((name) => recommend(name, studio)?.id ?? [])), around: studio, pictures: Array.isArray(images) ? images.length : 0, mask: Boolean(mask), video: Boolean(video), language: request.language, fixed, loras: own.map((use) => ({ ...use, ...loraWords(record(use.name)) })), offered: offered.map((row) => ({ name: row.file, strength: row.strength, ...loraWords(row) })), ...(studio.flows && !own.length ? { flows: studio.flows } : {}) });
  const { value } = await askJson(studio.ask, messages, PLAN_TOKENS, text("写提示词，挑工作流和设置", "Writing the prompt, choosing the workflow and settings"), (answer) => typeof answer.prompt === "string" || typeof answer.recipe === "string", TRANSCRIBE_RETRY);
  const task = request.task ?? (TASKS as readonly string[]).find((name) => String(value.recipe).endsWith(`-${name}`)) as Task | undefined;
  // A name that is not in the list is a slip, not a reason to stop: take the recommended recipe for the task.
  // A workflow of several stages begins with a recipe of its own.
  const flow = own.length ? null : studio.flows?.find((row) => row.id === value.workflow) ?? null;
  const recipe = able.find((item) => item.id === (flow?.recipe ?? value.recipe)) ?? recommendAmong(recipes, task ?? null, studio);
  const chosen = isDict(value.params) ? value.params : {};
  const prompt = line(value.prompt, 8000) || request.request.trim();
  const negative = line(value.negative, 3000) || defaults(recipe).negative;
  const fits = (use: LoraUse): boolean => { const home = record(use.name)?.families ?? []; return recipe.takesLora === true && (!home.length || kinOf(recipe).some((id) => home.includes(id))); }, left = own.filter((use) => !fits(use)).map((use) => record(use.name)?.name ?? use.name);
  const loras = [...own.filter(fits), ...suggestedLoras(value.loras, recipe, offered)], sorry = !left.length ? "" : request.language === "zh" ? `LoRA「${left.join("、")}」不适合这个模型，这次没用上。` : `These LoRAs do not fit this model and were left out: ${left.join(", ")}.`;
  const params = withTriggers(complete(recipe, { ...pick(chosen, recipe), prompt, negative, ...fixed, images, mask, video, lastImage, loras }), record);
  const built = recipe.build(params, resolveParts(recipe, params, studio.installed).file);
  const base: Plan = {
    recipe, params, title: line(value.title, 60) || request.request.trim().slice(0, 40), camera: line(value.camera, 300), motion: line(value.motion, 300), note: [sorry, line(value.note, 400)].filter(Boolean).join(" "),
    graph: built, problems: validateGraph(built, studio.table), changes: null, workflow: flow?.id ?? null,
  };
  const extra = line(value.extra, 800);
  if (!extra || flow) return base;
  try {
    const edited = await edit(built, extra, request.language, studio);
    return { ...base, graph: edited.graph, problems: edited.problems, changes: { summary: edited.summary, diff: diffGraph(built, edited.graph) } };
  } catch (error) {
    // The plan itself is still good; say that the addition did not work out.
    if (!(error instanceof ComfyError)) throw error;
    return { ...base, changes: { summary: error.text[request.language], diff: diffGraph(built, built) } };
  }
}

/** What the text model reads about a LoRA; the words are a stranger's, so they are kept short and on one line. */
const loraWords = (row: LoraRecord | null | undefined): { about: string; families: string[]; triggers: string[] } =>
  ({ about: row ? plainWords(`${row.name}. ${row.review?.summary ?? ""}`, 240) : "", families: row?.families ?? [], triggers: (row?.triggers ?? []).slice(0, 5).map((word) => plainWords(word, 200)).filter(Boolean) });
/** Installed LoRAs made for one of the models in question, apart from those already on. */
function fitting(recipes: readonly Recipe[], own: readonly LoraUse[], studio: Studio): LoraRecord[] {
  const families = new Set<string>(recipes.filter((recipe) => recipe.takesLora).flatMap(kinOf)), on = new Set(own.map((use) => use.name));
  return (studio.loraFiles ?? []).flatMap((file) => { const row = on.has(file) ? null : studio.recordOf?.(file); return row && row.families.some((id) => families.has(id)) && !(studio.commercialOnly && row.licence.commercial === "no") ? [{ ...row, file }] : []; }).slice(0, 20);
}
/** Only installed LoRAs for this very model; a name that was made up is dropped. */
function suggestedLoras(value: unknown, recipe: Recipe, offered: readonly LoraRecord[]): LoraUse[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const row = isDict(item) ? offered.find((known) => known.file === item.name && kinOf(recipe).some((id) => known.families.includes(id))) : undefined, strength = Number(isDict(item) ? item.strength ?? row?.strength : 1);
    return row ? [{ name: row.file, strength: Number.isFinite(strength) ? strength : row.strength }] : [];
  });
}
/** What a request most likely means when nothing says more: change the picture before redrawing it, a picture before a video. */
const LIKELY: readonly Task[] = ["inpaint", "edit", "i2i", "t2i", "upscale", "i2v", "t2v", "vupscale"];
const recommendAmong = (recipes: readonly Recipe[], task: Task | null, studio: Studio): Recipe => {
  const tasks = task ? [task] : LIKELY.filter((name) => recipes.some((item) => item.task === name));
  for (const name of tasks) { const found = recommend(name, studio); if (found && recipes.includes(found)) return found; }
  return recipes[0]!;
};
/** Only settings the recipe has, and never the ones a model has no business choosing. */
function pick(values: Dict, recipe: Recipe): Dict {
  const refused = new Set<string>(["prompt", "negative", "seed", "images", "mask", "video", "lastImage", "checkpoint", "lora", "loraStrength", "loras"]);
  return Object.fromEntries(Object.entries(values).filter(([key]) => key in recipe.params && !refused.has(key as ParamKey)));
}

/** Words for a workflow whose models are settled already: one prompt, and another one for later stages that read differently. */
export interface Words { title: string; prompt: string; second: string; negative: string; camera: string; motion: string; note: string }
const rowsOf = (value: unknown): Dict[] => (Array.isArray(value) ? value : [value]).filter(isDict);
/** The rest of what it decided, as far as it can be read; a row that says nothing useful is no reason to ask again. */
function readDecisions(value: Dict, stages: readonly StageWords[], { loras = [], adds }: WordsContext): Decisions {
  const known = (stage: unknown): stage is number => typeof stage === "number" && Number.isInteger(stage) && stage >= 1 && stage <= stages.length, recipes = new Set([...adds?.redraw ?? [], ...adds?.through ?? []].map((recipe) => recipe.id));
  return {
    settings: rowsOf(value.settings).flatMap((row) => { const stage = row.stage ?? 1; return known(stage) ? SETTABLE.flatMap((key) => { const item = row[key]; return typeof item === "number" || typeof item === "string" ? [{ stage, key, value: item }] : []; }) : []; }),
    loras: rowsOf(value.loras).flatMap((row) => { const offered = loras.find((item) => item.name === row.name), stage = known(row.stage) && offered?.stages.includes(row.stage) ? row.stage : offered?.stages[0], strength = Number(row.strength ?? offered?.strength); return offered && stage ? [{ stage, name: offered.name, strength: Number.isFinite(strength) ? strength : offered.strength }] : []; }).slice(0, 5),
    add: adds ? rowsOf(value.add).flatMap((row) => { const step = readStep(row), after = row.after ?? stages.length; return step && known(after) && step.do !== "draw" && step.do !== "given" && (!("recipe" in step) || recipes.has(step.recipe)) ? [{ after, step }] : []; }).slice(0, 4) : [],
  };
}
/** Everything a text model decides about a workflow; `seen` and `seed` only when it goes over a picture again. */
export type Preparation = Words & Decisions & { extra: string; seen: string; seed: "same" | "new" };
export const readWords = (value: Dict, request: string, stages: readonly StageWords[], context: WordsContext): Preparation => ({
  title: line(value.title, 60) || request.trim().slice(0, 40), prompt: line(value.prompt, 8000) || request.trim(), second: line(value.second, 8000), negative: line(value.negative, 3000), camera: line(value.camera, 300), motion: line(value.motion, 300), note: line(value.note, 400),
  ...readDecisions(value, stages, context), extra: context.adds ? line(value.extra, 800) : "", seen: line(value.seen, 600), seed: value.seed === "same" ? "same" : "new",
});
export async function writeWords(request: string, stages: readonly StageWords[], context: WordsContext, ask: Ask): Promise<Preparation> {
  const about = context.round ? text("照你说的改提示词和参数", "Changing the prompt and settings as you said") : context.adds ? text("写提示词，定参数、LoRA 和中间步骤", "Writing the prompt, choosing settings, LoRAs and what goes in between") : text("按这个工作流的模型写提示词", "Writing the prompt for the models of this workflow");
  const { value } = await askJson(ask, wordsMessages(request, stages, context), PLAN_TOKENS, about, (answer) => typeof answer.prompt === "string", TRANSCRIBE_RETRY);
  return readWords(value, request, stages, context);
}

export interface Edited { graph: Graph; summary: string; problems: Problem[]; rounds: number }

/**
 * Change a workflow by instruction. The model may look nodes up, and gets the exact reasons back when its edits
 * would not run. Problems that were there before, or that only a download solves, do not count against it.
 */
export async function edit(graph: Graph, instruction: string, language: "zh" | "en", studio: Pick<Studio, "table" | "ask">, options: { mustChange?: boolean } = {}): Promise<Edited> {
  const before = new Set(options.mustChange ? [] : validateGraph(structuredClone(graph), studio.table).map(keyOf)), shown = new Set<string>();
  const ways = waysFor(instruction, studio.table), related = [...ways.nodes, ...searchNodes(studio.table, instruction, 6)], known: NodeSpec[] = [...nodesIn(graph, studio.table), ...related].filter((spec) => !shown.has(spec.name) && shown.add(spec.name));
  const messages = editMessages(graph, instruction, language, known, ways.notes);
  let last: Problem[] = [], searches = 0;
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const { value, answer } = await askJson(studio.ask, messages, EDIT_TOKENS, round === 1 ? text("看懂工作流，想怎么改", "Reading the workflow and working out the change") : last.length ? text("按检查结果再改", "Changing it again after the check") : searches ? text("查到节点了，接着改", "Nodes found; going on with the change") : text("再改一次", "Trying again"));
    messages.push({ role: "assistant", content: answer.slice(0, 8000) });
    if (Array.isArray(value.find) && !Array.isArray(value.edits)) {
      searches += 1;
      if (searches > MAX_SEARCHES) { messages.push({ role: "user", content: LAST_WORD }); continue; }
      const queries = value.find.filter((item): item is string => typeof item === "string").slice(0, 6), ways = waysFor(queries.join(" "), studio.table);
      const found = [...ways.nodes, ...queries.flatMap((query) => searchNodes(studio.table, query, 6))].filter((spec) => !shown.has(spec.name) && shown.add(spec.name)).slice(0, 24);
      messages.push({ role: "user", content: foundNodes(found, queries, ways.notes, searches === MAX_SEARCHES) });
      continue;
    }
    const summary = line(value.summary, 500);
    try {
      const ops = readOps(value.edits ?? []);
      if (ops.length === 0) throw new ComfyError(422, "cannot_change", summary || "文本模型认为现有节点做不到", summary || "The text model found no way to do this with the installed nodes");
      const next = applyOps(graph, ops), problems = validateGraph(next, studio.table), serious = problems.filter((problem) => FIXABLE.has(problem.code) && !before.has(keyOf(problem)));
      if (serious.length === 0) return { graph: next, summary, problems, rounds: round };
      last = serious;
      messages.push({ role: "user", content: refusedEdits(describeForModel(serious)) });
    } catch (error) {
      if (!(error instanceof ComfyError) || error.code === "cannot_change") throw error;
      messages.push({ role: "user", content: refusedEdits(`- ${error.text.en}`) });
    }
  }
  throw new ComfyError(422, "edit_failed", `改了 ${MAX_ROUNDS} 次还是跑不通，工作流保持原样`, `After ${MAX_ROUNDS} tries the change still would not run; the workflow is unchanged`, { problems: last });
}
const keyOf = (problem: Problem): string => `${problem.code}|${problem.nodeId ?? ""}|${problem.input ?? ""}|${problem.value ?? ""}`;

/** Fix a workflow ComfyUI refused or that failed while running, from ComfyUI's own words. */
export function repair(graph: Graph, problems: readonly Problem[], language: "zh" | "en", studio: Pick<Studio, "table" | "ask">): Promise<Edited> {
  const instruction = `This workflow failed. Fix the cause and keep the result the same otherwise.\n${describeForModel(problems)}\nIf a node does not exist, replace it with installed nodes that do the same. If a model file is missing, use one of the listed choices only when it is the same kind of model. If memory ran out, use a smaller size, fewer frames or tiled decoding.`;
  return edit(graph, instruction, language, studio, { mustChange: true });
}
