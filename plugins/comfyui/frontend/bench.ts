/**
 * The one workflow that is in force, wherever it comes from: the plan of the text model, one of the user's own, or the
 * one the form makes. Whoever shows or changes a workflow does it through here, so there is never a second one that
 * says something else than what runs.
 */
import { useEffect, useMemo } from "react";
import { api, type Diff, type Graph, type ModelHint, type Params, type Plan, type Problem, type Recipe, type Seen, type Status, type Task } from "./api";
import { flowApi, type Change, type FlowView, type Origin, type Place, type Setting, type Value } from "./flowApi";
import { currentMemory, placeKey, remember, useMemory, useRecipe, useStudio, type Memory, type OpenWorkflow } from "./studio";

const HISTORY = 40, SETTLE_MS = 320;
export const withValue = (graph: Graph, node: string, input: string, value: unknown): Graph => graph[node] ? { ...graph, [node]: { ...graph[node], inputs: { ...graph[node].inputs, [input]: value } } } : graph;
/** The stages with one value changed, until the backend has read the graph again. */
export const flowWith = (flow: FlowView, node: string, input: string, value: Value): FlowView => ({ ...flow, stages: flow.stages.map((stage) => stage.settings.some((row) => row.node === node && row.input === input) ? { ...stage, settings: stage.settings.map((row) => row.node === node && row.input === input ? { ...row, value } : row) } : stage) });

/** What stands in the first place of a kind, and all places that say the same and so change with it. */
export const wordsIn = (graph: Graph, places: readonly Place[]): string => { const [first] = places, value = first && graph[first.node]?.inputs[first.input]; return typeof value === "string" ? value : ""; };
export function reword(graph: Graph, places: readonly Place[], after: string): Graph {
  const before = wordsIn(graph, places);
  return before === after ? graph : places.filter(({ node, input }) => graph[node]?.inputs[input] === before).reduce((next, { node, input }) => withValue(next, node, input, after), graph);
}
const uploaded = (name: unknown): name is string => typeof name === "string" && /^xueness[\\/]/u.test(name);
/** Pictures of the form that a workflow already carries. */
const carried = (graph: Graph, flow: FlowView): Partial<Params> => {
  const of = (video: boolean): string[] => flow.places.pictures.filter((row) => row.video === video).map((row) => graph[row.node]?.inputs[row.input]).filter(uploaded), images = of(false), [video] = of(true);
  return { ...(images.length ? { images, mask: "" } : {}), ...(video ? { video } : {}) };
};
/** The words and pictures of the form, written into the workflow in force, so that the graph shown is the graph that runs. */
function filled(own: OpenWorkflow, request: string, params: Partial<Params>): OpenWorkflow {
  const { places } = own.flow;
  let graph = reword(own.graph, places.prompt, request), { flow } = own, at = 0;
  if (graph !== own.graph) for (const { node, input } of places.prompt) if (graph[node]?.inputs[input] === request) flow = flowWith(flow, node, input, request);
  for (const { node, input, video } of places.pictures) { const name = video ? params.video : params.images?.[at++]; if (name && graph[node]?.inputs[input] !== name) { graph = withValue(graph, node, input, name); flow = flowWith(flow, node, input, name); } }
  return graph === own.graph ? own : { ...own, graph, flow };
}
/** Keeps the two together while somebody writes; once for the whole studio. */
export function useFilled(status: Status | null): void {
  const { workflow, request, params } = useMemory(), place = status ? placeKey(status) : null;
  // What was missing may be here now, and a draft may come from another day.
  useEffect(() => { if (place !== null) readAgain(); }, [place]);
  useEffect(() => {
    if (!workflow) return;
    const next = filled(workflow, request, params);
    if (next === workflow) return;
    const pictures = next.flow.places.pictures.some(({ node, input }) => next.graph[node]?.inputs[input] !== workflow.graph[node]?.inputs[input]);
    remember((now) => ({ workflow: next, board: now.board }));
    if (pictures) readAgain();
  }, [workflow, request, params]);
}

/** Puts a workflow in force. One from a file or a finished piece brings its own words; the others take those of the form. */
export function openWorkflow(seen: Seen, more: { title: string; task: Task; origin: Origin | null; base?: { title: string; graph: Graph } | null; saved?: string | null; keepSeed?: boolean; request?: string; note?: string; diff?: Diff | null; clear?: boolean; stay?: boolean }): void {
  const { graph, flow, fields, problems, download, checked } = seen, { stay, request, ...rest } = more, own = wordsIn(graph, flow.places.prompt), whole = more.origin?.kind === "file" || more.origin?.kind === "job";
  remember((now) => ({
    ...(stay ? {} : { view: "create" as const }), board: "draft" as const, stage: null, node: null, plan: null, planned: null, aside: now.workflow && now.workflow.past.length ? now.workflow : now.aside, request: request ?? (whole && own ? own : now.request.trim() ? now.request : own), ...(whole ? { params: { ...now.params, ...carried(graph, flow) } } : {}),
    workflow: { graph, flow, fields, problems, download, checked, past: [], future: [], diff: null, saved: null, keepSeed: false, base: { title: more.title, graph }, ...rest },
  }));
}
/** Back to the workflow the form makes; the other one is put aside and not thrown away. */
export const toForm = (patch: Partial<Memory> = {}): void => remember((now) => ({ aside: now.workflow ?? now.aside, workflow: null, plan: null, planned: null, board: "draft" as const, stage: null, node: null, ...patch }));
export const takeBack = (): void => remember((now) => now.aside ? { workflow: now.aside, aside: null, plan: null, planned: null, board: "draft" as const, stage: null, node: null } : {});

let turn = 0, timer: ReturnType<typeof setTimeout> | null = null;
/** Has a changed graph read and checked again; several changes in a row are read once. */
function readAgain(): void {
  const mine = turn += 1;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const now = currentMemory(), graph = now.plan?.graph ?? now.workflow?.graph, form = now.plan?.recipe && !now.plan.workflow && !now.plan.changes ? { recipe: now.plan.recipe, params: now.plan.params } : {};
    if (!graph) return;
    api.preview({ graph, ...form }).then((seen) => {
      const later = currentMemory();
      if (mine !== turn) return;
      if (later.plan) remember({ plan: { ...later.plan, flow: seen.flow, problems: seen.problems } });
      else if (later.workflow) remember({ workflow: { ...later.workflow, flow: seen.flow, problems: seen.problems, fields: seen.fields, download: later.workflow.download.length ? later.workflow.download : seen.download, checked: seen.checked } });
    }, () => undefined);
  }, SETTLE_MS);
}

/** A plan whose stages are others now. It is no longer the workflow of the model it was planned for, so it does not claim to be. */
export const planWith = (plan: Plan, seen: Seen, summary: string, diff: Diff, recipe: string | null = null): Plan => ({ ...plan, recipe, graph: seen.graph, flow: seen.flow, problems: seen.problems, changes: { summary, diff } });
/** A changed workflow of the user's own. `seen`: the backend has read it already. */
export function changeOwn(graph: Graph, seen: Partial<Seen> & { diff?: Diff | null; note?: string } = {}): void {
  remember((now) => now.workflow ? { workflow: { ...now.workflow, ...seen, graph, diff: seen.diff ?? null, note: seen.note ?? "", past: [...now.workflow.past, now.workflow.graph].slice(-HISTORY), future: [] } } : {});
  if (seen.flow) turn += 1; else readAgain();
}
export function step(back: boolean): void {
  const { workflow } = currentMemory(), from = back ? workflow?.past : workflow?.future, graph = back ? from?.at(-1) : from?.[0];
  if (!workflow || !graph) return;
  const words = wordsIn(graph, workflow.flow.places.prompt);
  remember({ ...(words ? { request: words } : {}), workflow: { ...workflow, graph, diff: null, past: back ? workflow.past.slice(0, -1) : [...workflow.past, workflow.graph], future: back ? [workflow.graph, ...workflow.future] : workflow.future.slice(1) } });
  readAgain();
}
/** Copies the form's workflow, so that it can be changed freely. */
export function copyForm(seen: Seen, recipe: Recipe, title: string): OpenWorkflow {
  openWorkflow(seen, { title, task: recipe.task, origin: { kind: "form", id: recipe.id, title: recipe.title }, stay: true });
  return currentMemory().workflow!;
}

export interface Bench {
  from: "plan" | "own" | "form" | "none";
  graph: Graph | null; flow: FlowView | null; problems: Problem[]; download: ModelHint[]; diff: Diff | null; title: string; task: Task; checked: boolean;
  /** Sets one value where it stands; in the form's workflow that is the form's own setting. */
  set(setting: Setting, value: Value): void;
  /** Changes the stages. The form's workflow becomes one of the user's own by that. */
  change(change: Change, signal?: AbortSignal): Promise<void>;
  /** The graph as nodes, changed by hand. */
  put(graph: Graph, diff?: Diff | null): void;
}

export function useBench(): Bench {
  const { formFlow, models } = useStudio(), memory = useMemory(), { recipe, task } = useRecipe(), { plan, workflow } = memory;
  return useMemo<Bench>(() => {
    const own = (): OpenWorkflow | null => currentMemory().workflow ?? (formFlow && recipe ? copyForm(formFlow, recipe, "") : null);
    const base = plan ? { from: "plan" as const, graph: plan.graph, flow: plan.flow, problems: plan.problems, download: [], diff: plan.changes?.diff ?? null, title: plan.title, task: plan.task, checked: true }
      : workflow ? { from: "own" as const, graph: workflow.graph, flow: workflow.flow, problems: workflow.problems, download: workflow.download, diff: workflow.diff, title: workflow.title, task: workflow.task, checked: workflow.checked }
      : formFlow ? { from: "form" as const, graph: formFlow.graph, flow: formFlow.flow, problems: formFlow.problems, download: formFlow.download, diff: null, title: "", task, checked: formFlow.checked }
      : { from: "none" as const, graph: null, flow: null, problems: [], download: [], diff: null, title: "", task, checked: false };
    const put = (graph: Graph, diff: Diff | null = null): void => {
      const now = currentMemory();
      if (now.plan) { remember({ plan: { ...now.plan, graph } }); readAgain(); return; }
      if (own()) changeOwn(graph, { diff });
    };
    return {
      ...base, put,
      set(setting, value) {
        const { node, input, param } = setting, now = currentMemory();
        if (now.plan) { const { places } = now.plan.flow, [place] = setting.key === "negative" ? places.negative : places.prompt, own = param ?? ((setting.key === "prompt" || setting.key === "negative") && place?.node === node && place.input === input ? setting.key : undefined), params = own ? { ...now.plan.params, [own]: value } as Params : now.plan.params; remember({ plan: { ...now.plan, params, graph: withValue(now.plan.graph, node, input, value), flow: flowWith(now.plan.flow, node, input, value) } }); readAgain(); return; }
        if (!now.workflow && param) { if (param === "prompt") remember({ request: String(value) }); else remember({ params: { ...now.params, [param]: value } }); return; }
        const mine = own();
        if (!mine) return;
        // The words of the workflow are the words of the form as well.
        if (setting.key === "prompt" && mine.flow.places.prompt[0]?.node === node && mine.flow.places.prompt[0].input === input) remember({ request: String(value) });
        remember((later) => ({ workflow: later.workflow && { ...later.workflow, flow: flowWith(later.workflow.flow, node, input, value), ...(setting.key === "seed" ? { keepSeed: true } : {}), hand: [...new Set([...later.workflow.hand ?? [], `${node}.${input}`])] } }));
        changeOwn(withValue(mine.graph, node, input, value));
      },
      async change(change, signal) {
        const now = currentMemory(), graph = now.plan?.graph ?? own()?.graph;
        if (!graph) return;
        const { diff, ...seen } = await flowApi.change({ graph, change, params: now.params, task: base.task }, signal);
        if (signal?.aborted) return;
        const later = currentMemory();
        if (later.plan) { turn += 1; remember({ plan: planWith(later.plan, seen, later.plan.changes?.summary ?? "", diff, change.op === "size" ? later.plan.recipe : null) }); } else changeOwn(seen.graph, { ...seen, diff });
      },
    };
  }, [plan, workflow, formFlow, recipe, task, models]); // eslint-disable-line react-hooks/exhaustive-deps -- `models` brings a new recipe with it
}
