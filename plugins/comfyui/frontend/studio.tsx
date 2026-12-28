/**
 * What the views share. The draft, the plan and the workflow live outside React, so going to another panel of the
 * workbench and back loses nothing, and in the tab's own storage, so a reload does not either; the engine's state
 * arrives through one long-waiting request.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, refusalText, type Diff, type Field, type Graph, type Making, type ModelHint, type Models, type Params, type Plan, type Problem, type Recipe, type Seen, type Status, type Task } from "./api";
import type { FlowView, Goal, Origin } from "./flowApi";
import { useTr } from "./i18n";
import type { SourceId } from "./loraApi";
import type { PictureFacts, SmallPicture } from "./pictureFacts";
import type { Want } from "./loraApi";

export type View = "create" | "works" | "flows" | "models" | "loras" | "learn" | "engine";
/** A workflow of the user's own: a suggestion, a file, a template, or the form's one after a stage was changed. While there is one, it is what runs. */
export interface OpenWorkflow {
  graph: Graph; flow: FlowView; title: string; task: Task; origin: Origin | null;
  /** What it was made from, to say what is different by now. */
  base: { title: string; graph: Graph } | null;
  /** The one on the user's shelf it was saved as. */
  saved: string | null;
  fields: Field[]; problems: Problem[]; diff: Diff | null; download: ModelHint[]; past: Graph[]; future: Graph[]; checked: boolean;
  /** The seed in it stays as it is instead of a new one each time. */
  keepSeed: boolean;
  /** What the text model says it changed. */
  note?: string;
  /** `node.input` of everything the user set by hand; the text model leaves it alone. */
  hand?: readonly string[];
  /** Whether the memory is cleared between its samplings; without a word the studio decides by the RAM. */
  clear?: boolean;
}
/** One model of a line somebody puts together; empty until it is chosen. */
export interface LinePick { recipe: string; denoise: number }
/** A picture on its way back into words; it outlives the dialog that shows it. */
export interface Reversing { open: boolean; url: string | null; name: string; file: File | null; small: SmallPicture | null; facts: PictureFacts | null; want: Want; hint: string; /** The prompt after the user changed it, for the answer with this id. */ edited: { id: string; prompt: string } | null; /** What was asked about this very picture. */ asked: string | null }
export interface Memory {
  view: View;
  request: string;
  /** Null: the text model decides. */
  task: Task | null;
  recipe: string | null;
  /** Only what the user set; the rest follows the recipe. */
  params: Partial<Params>;
  runs: number;
  plan: Plan | null;
  /** The thinking behind the plan. */
  planned: string | null;
  workflow: OpenWorkflow | null;
  /** The workflow that was put aside for the form's own; it can be had back. */
  aside: OpenWorkflow | null;
  /** All settings under the form. */
  settings: boolean;
  /** What the canvas shows: a run as it went, or the workflow that is drawn next. */
  board: "run" | "draft";
  /** The panels that are folded into a button, by their names. */
  folded: readonly string[];
  /** The coming workflow in stages or as nodes. */
  bench: "stages" | "nodes";
  /** The station or small step that is open, null follows what happens; and the open node. */
  stage: string | null;
  node: string | null;
  /** The piece on the canvas; null follows the newest one. */
  shown: string | null;
  lesson: string | null;
  /** The line of one's own on the page of workflows. */
  line: readonly LinePick[];
  /** What the page of workflows suggests for. */
  flowTask: Making; goal: Goal | "";
  reversing: Reversing | null;
  /** What the models page advises on, and the model looked at there; null is the recommended one. */
  modelTask: Making;
  model: string | null;
  /** The LoRA market: for which model, from where, which words. */
  loraTarget: string | null;
  loraSource: SourceId;
  loraSearch: string;
  /** The text model that reviews LoRAs; null follows the studio's, empty is none. */
  loraReviewer: string | null;
  /** Finding a LoRA or making one, and the collection that is open. */
  loraTab: "market" | "train";
  trainSet: string | null;
  /** The model that looks at pictures; null follows the studio's text model. */
  eyes: string | null;
}
const EMPTY: Memory = {
  view: "create", request: "", task: null, recipe: null, params: {}, runs: 1, plan: null, planned: null, workflow: null, aside: null, settings: false, board: "run", folded: [], bench: "stages", stage: null, node: null, shown: null, lesson: null, line: [{ recipe: "", denoise: 1 }, { recipe: "", denoise: 0.35 }], flowTask: "t2i", goal: "", reversing: null,
  modelTask: "t2i", model: null, loraTarget: null, loraSource: "civitai", loraSearch: "", loraReviewer: null, loraTab: "market", trainSet: null, eyes: null,
};

// -- kept for this tab ------------------------------------------------------------------------------------------
const DRAFT = "xn-cu-draft", KEPT = ["view", "request", "task", "recipe", "params", "runs", "workflow", "settings", "bench", "folded", "line", "flowTask", "goal", "loraTab", "trainSet", "eyes", "loraReviewer"] as const, MOST = 1_500_000;
/** What was being written before the page was loaded again. Anything odd in there only means starting afresh. */
export function readDraft(text: string | null): Partial<Memory> {
  try {
    const row = JSON.parse(text ?? "null") as Partial<Memory> | null;
    if (!row || typeof row !== "object" || typeof row.request !== "string" || typeof row.params !== "object") return {};
    const { workflow, ...rest } = row, sound = workflow && typeof workflow.graph === "object" && Array.isArray(workflow.flow?.stages);
    return { ...Object.fromEntries(KEPT.flatMap((key) => key in rest ? [[key, rest[key as keyof typeof rest]]] : [])), workflow: sound ? { ...workflow, past: [], future: [] } : null };
  } catch { return {}; }
}
const stored = (): string | null => { try { return sessionStorage.getItem(DRAFT); } catch { return null; } };
let memory: Memory = { ...EMPTY, ...readDraft(typeof sessionStorage === "undefined" ? null : stored()) }, saving: ReturnType<typeof setTimeout> | null = null;
function writeDraft(): void {
  if (!saving) return;
  clearTimeout(saving); saving = null;
  try { const { workflow } = memory, text = JSON.stringify({ ...Object.fromEntries(KEPT.map((key) => [key, memory[key]])), workflow: workflow && { ...workflow, past: [], future: [] } }); if (text.length < MOST) sessionStorage.setItem(DRAFT, text); } catch { /* no storage: a reload starts afresh */ }
}
function keepDraft(): void { if (!saving && typeof sessionStorage !== "undefined") saving = setTimeout(writeDraft, 300); }
// The last change counts as well when the page is loaded again right after it.
if (typeof addEventListener === "function") addEventListener("pagehide", writeDraft);

const listeners = new Set<() => void>();
/** Whether a change is about what will be drawn next. The words alone are not: they are written while a picture is looked at. */
const drafts = (now: Memory, next: Partial<Memory>): boolean => (["task", "recipe", "params"] as const).some((key) => key in next && next[key] !== now[key]) || !!next.plan && next.plan.graph !== now.plan?.graph || !!next.workflow && next.workflow.graph !== now.workflow?.graph || next.workflow === null && now.workflow !== null;
export function remember(patch: Partial<Memory> | ((now: Memory) => Partial<Memory>)): void {
  const next = typeof patch === "function" ? patch(memory) : patch;
  memory = { ...memory, ...(!("board" in next) && memory.board === "run" && drafts(memory, next) ? { board: "draft" as const, stage: null } : {}), ...next };
  for (const listener of listeners) listener();
  keepDraft();
}
export const currentMemory = (): Memory => memory;
export const useMemory = (): Memory => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, currentMemory);

/** Whether a workflow is drawn in parts with the memory cleared in between. */
export const clears = (workflow: { clear?: boolean } | null, flow: FlowView | null): boolean => (flow?.parts ?? 1) > 1 && (workflow?.clear ?? flow!.crowded);

/** The workflow the form makes on its own, as it would run now. */
export interface FormFlow extends Seen { recipe: string; missing: string[] }
export interface Studio {
  status: Status;
  models: Models | null;
  modelsError: string | null;
  formFlow: FormFlow | null;
  reloadModels(fresh?: boolean): void;
  accept(status: Status): void;
  /** Dialogs any view can open. */
  getModels(request: { files?: string[]; hints?: ModelHint[]; then?: () => void }): void;
  findPacks(nodes: string[]): void;
  browseTemplates(): void;
  openModels?: () => void;
  askInChat?: (text: string) => void;
}
const Context = createContext<Studio | null>(null);
export const useStudio = (): Studio => { const value = useContext(Context); if (!value) throw new Error("outside the studio"); return value; };
export const StudioProvider = ({ value, children }: { value: Studio; children: ReactNode }) => <Context.Provider value={value}>{children}</Context.Provider>;

/** The backend's state, kept current by a request that only answers when something changed. */
export function useStatus(): { status: Status | null; error: string | null; accept(status: Status): void } {
  const { locale } = useTr(), [status, setStatus] = useState<Status | null>(null), [error, setError] = useState<string | null>(null), rev = useRef(0), language = useRef(locale);
  language.current = locale;
  const accept = useCallback((next: Status): void => { if (next.rev >= rev.current) { rev.current = next.rev; setStatus(next); } }, []);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      for (let quiet = 0, first = true; !abort.signal.aborted;) {
        try {
          const next = first ? await api.status(abort.signal) : await api.live(rev.current, abort.signal);
          if (abort.signal.aborted) return;
          // A restarted service counts from the beginning again.
          if (next.rev < rev.current) rev.current = 0;
          accept(next); setError(null); first = false; quiet = 0;
        } catch (cause) {
          if (abort.signal.aborted) return;
          setError(refusalText(cause, language.current)); first = true; quiet += 1;
          await new Promise((done) => setTimeout(done, Math.min(8000, 800 * quiet)));
        }
      }
    })();
    return () => abort.abort();
  }, [accept]);
  return { status, error, accept };
}

/** What changes which files and nodes are there. */
export const placeKey = (status: Status): string => `${status.engine.state}|${status.engine.read ?? 0}|${status.installation?.root ?? ""}|${status.downloads.filter((row) => row.state === "done").length}`;
/** Recipes and files, read again when the engine or the downloads change what is there. */
export function useModels(status: Status | null) {
  const { locale } = useTr(), [models, setModels] = useState<Models | null>(null), [error, setError] = useState<string | null>(null), [ask, setAsk] = useState({ tick: 0, fresh: false });
  const key = status ? `${placeKey(status)}|${status.total}` : null;
  useEffect(() => {
    if (key === null) return;
    const abort = new AbortController();
    api.models(ask.fresh, abort.signal).then((next) => { if (!abort.signal.aborted) { setModels(next); setError(null); } }, (cause) => { if (!abort.signal.aborted) setError(refusalText(cause, locale)); });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language only changes the words of an old error
  }, [key, ask]);
  return { models, error, reload: useCallback((fresh = false) => setAsk((now) => ({ tick: now.tick + 1, fresh })), []) };
}

type Form = Pick<Memory, "task" | "recipe" | "params">;
/** The recipe in force: the chosen one, or the recommendation for the task. */
export function recipeFor(models: Models | null, { task, recipe: chosen, params }: Form): { recipe: Recipe | null; task: Task; recipes: Recipe[] } {
  const wanted = task ?? (params.mask ? "inpaint" : params.video ? "vupscale" : params.images?.length ? "edit" : "t2i"), recipes = (models?.recipes ?? []).filter((row) => row.task === wanted);
  return { recipe: recipes.find((row) => row.id === chosen) ?? recipes.find((row) => row.id === models?.best[wanted]) ?? recipes[0] ?? null, task: wanted, recipes };
}
export function useRecipe(): { recipe: Recipe | null; task: Task; recipes: Recipe[] } {
  const { models } = useStudio(), { task, recipe, params } = useMemory();
  return useMemo(() => recipeFor(models, { task, recipe, params }), [models, task, recipe, params]);
}

/** Asked for once, for all who show it: what the form would run right now. */
export function useFormFlow(status: Status | null, models: Models | null): FormFlow | null {
  const now = useMemory(), { recipe } = recipeFor(models, now), [flow, setFlow] = useState<FormFlow | null>(null), id = recipe?.id ?? null, place = status ? placeKey(status) : "", ask = JSON.stringify([id, now.params, now.request, place]);
  useEffect(() => {
    if (!id || now.workflow) return;
    const abort = new AbortController(), timer = setTimeout(() => {
      const { params, request } = currentMemory();
      api.preview({ recipe: id, params: { ...params, prompt: request }, draft: true }, abort.signal).then((found) => { if (!abort.signal.aborted) setFlow({ ...found, recipe: id }); }, () => undefined);
    }, 260);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [ask, now.workflow === null]); // eslint-disable-line react-hooks/exhaustive-deps -- `ask` stands for the form
  return flow?.recipe === id ? flow : null;
}

/** Folds a panel into its button or opens it again. */
export const fold = (name: string, away: boolean): void => remember((now) => ({ folded: away ? [...new Set([...now.folded, name])] : now.folded.filter((row) => row !== name) }));

/** The models page, open at a task. */
export const showModels = (task: Task, model: string | null = null): void => remember({ view: "models", modelTask: task === "custom" ? "t2i" : task, model });
/** The page of workflows, open at a task. */
export const showFlows = (task: Task, goal: Goal | "" = ""): void => remember({ view: "flows", flowTask: task === "custom" ? "t2i" : task, goal });
/** The LoRA market, open for a model. */
export const showLoras = (target: string | null): void => remember({ view: "loras", loraTab: "market", loraTarget: target, loraSearch: "" });
/** A collection to train from. */
export const showTraining = (id: string): void => remember({ view: "loras", loraTab: "train", trainSet: id });
