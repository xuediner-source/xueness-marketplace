/**
 * What the views share. The draft, the plan and the open workflow live outside React, so going to another panel of
 * the workbench and back loses nothing; the engine's state arrives through one long-waiting request.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, refusalText, type Diff, type Field, type Graph, type Making, type ModelHint, type Models, type Params, type Plan, type Problem, type Recipe, type Status, type Task } from "./api";
import { useTr } from "./i18n";
import type { SourceId } from "./loraApi";

export type View = "create" | "works" | "models" | "loras" | "learn" | "engine";
export interface OpenWorkflow { graph: Graph; title: string; recipe: string | null; fields: Field[]; problems: Problem[]; diff: Diff | null; download: ModelHint[]; past: Graph[]; request: string; /** What the text model says it changed. */ note?: string; /** The jobs started from exactly this workflow. */ jobs?: string[] }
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
  workflow: OpenWorkflow | null;
  /** All settings under the form. */
  settings: boolean;
  /** The workflow beside the picture. */
  flow: boolean;
  /** The piece on the stage; null follows the newest one. */
  shown: string | null;
  lesson: string | null;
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
const EMPTY: Memory = { view: "create", request: "", task: null, recipe: null, params: {}, runs: 1, plan: null, workflow: null, settings: false, flow: false, shown: null, lesson: null, modelTask: "t2i", model: null, loraTarget: null, loraSource: "civitai", loraSearch: "", loraReviewer: null, loraTab: "market", trainSet: null, eyes: null };
let memory: Memory = EMPTY;
const listeners = new Set<() => void>();
export function remember(patch: Partial<Memory> | ((now: Memory) => Partial<Memory>)): void {
  memory = { ...memory, ...(typeof patch === "function" ? patch(memory) : patch) };
  for (const listener of listeners) listener();
}
export const currentMemory = (): Memory => memory;
export const useMemory = (): Memory => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, currentMemory);

export interface Studio {
  status: Status;
  models: Models | null;
  modelsError: string | null;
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

/** Recipes and files, read again when the engine or the downloads change what is there. */
export function useModels(status: Status | null) {
  const { locale } = useTr(), [models, setModels] = useState<Models | null>(null), [error, setError] = useState<string | null>(null), [ask, setAsk] = useState({ tick: 0, fresh: false });
  const key = status ? `${status.engine.state}|${status.engine.nodes ?? 0}|${status.installation?.root ?? ""}|${status.downloads.filter((row) => row.state === "done").length}|${status.total}` : null;
  useEffect(() => {
    if (key === null) return;
    const abort = new AbortController();
    api.models(ask.fresh, abort.signal).then((next) => { if (!abort.signal.aborted) { setModels(next); setError(null); } }, (cause) => { if (!abort.signal.aborted) setError(refusalText(cause, locale)); });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language only changes the words of an old error
  }, [key, ask]);
  return { models, error, reload: useCallback((fresh = false) => setAsk((now) => ({ tick: now.tick + 1, fresh })), []) };
}

/** The recipe in force: the chosen one, or the recommendation for the task. */
export function useRecipe(): { recipe: Recipe | null; task: Task; recipes: Recipe[] } {
  const { models } = useStudio(), { task, recipe: chosen, params } = useMemory();
  return useMemo(() => {
    const wanted = task ?? (params.mask ? "inpaint" : params.video ? "vupscale" : params.images?.length ? "edit" : "t2i"), all = models?.recipes ?? [], recipes = all.filter((row) => row.task === wanted);
    return { recipe: recipes.find((row) => row.id === chosen) ?? recipes.find((row) => row.id === models?.best[wanted]) ?? recipes[0] ?? null, task: wanted, recipes };
  }, [models, task, chosen, params.mask, params.video, params.images]);
}

/** The models page, open at a task. */
export const showModels = (task: Task, model: string | null = null): void => remember({ view: "models", modelTask: task === "custom" ? "t2i" : task, model });

/** The LoRA market, open for a model. */
export const showLoras = (target: string | null): void => remember({ view: "loras", loraTab: "market", loraTarget: target, loraSearch: "" });
/** A collection to train from. */
export const showTraining = (id: string): void => remember({ view: "loras", loraTab: "train", trainSet: id });

/** Show a workflow beside the picture. */
export const showWorkflow = (workflow: Omit<OpenWorkflow, "past" | "diff"> & { diff?: Diff | null }): void => remember({ view: "create", flow: true, workflow: { past: [], diff: null, ...workflow } });
