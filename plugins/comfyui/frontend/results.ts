/**
 * What the text model finished goes to where it belongs, once for the whole studio. It does not matter which page asked
 * or which one is open now, nor whether the page was loaded again meanwhile.
 */
import { useEffect } from "react";
import { api, type Status, type Thought } from "./api";
import { changeOwn, copyForm, openWorkflow, planWith } from "./bench";
import { currentMemory, recipeFor, remember, type FormFlow } from "./studio";
import { thoughtApi, thoughtIn, wordsOf, type EditResult, type PlanResult } from "./thoughts";
import type { Models, Params, Task } from "./api";

/** Handled here already; the state may still say for a moment that they are open. */
const taken = new Set<string>();
const settle = (id: string): void => { void thoughtApi.settle(id).catch(() => undefined); };
export const applies = (slot: string): boolean => slot === "plan" || slot === "redo" || slot === "edit" || slot === "fix" || slot.startsWith("repair:");

/** The form as it was when somebody asked, for a page that knows nothing of it any more. */
function putBack(ask: Record<string, unknown>): void {
  if (currentMemory().request.trim() || typeof ask.request !== "string") return;
  const { loras, ...params } = (ask.params ?? {}) as Partial<Params>;
  remember({ request: ask.request, ...(currentMemory().workflow ? {} : { task: (ask.task ?? null) as Task | null, recipe: typeof ask.recipe === "string" ? ask.recipe : null }), params: { ...params, ...(loras?.length ? { loras } : {}) }, ...(typeof ask.runs === "number" ? { runs: ask.runs } : {}) });
}

async function take(row: Thought, form: { flow: FormFlow | null; models: Models | null }): Promise<void> {
  const { result, ask } = await wordsOf(row.id);
  if (row.slot === "plan") {
    const { plan, jobs } = result as PlanResult;
    putBack(ask);
    if (jobs.length) { remember({ shown: jobs.length > 1 ? null : jobs[0]!, plan: null, planned: null, board: "run", stage: null }); settle(row.id); } else remember({ plan, planned: row.id, board: "draft", stage: null });
    return;
  }
  if (row.slot === "redo") {
    const { plan, jobs } = result as PlanResult;
    settle(row.id);
    if (jobs.length) { remember({ shown: jobs[0]!, board: "run", stage: null }); return; }
    // Something is in the way of drawing it; it becomes the workflow in force, where that is shown.
    openWorkflow({ ...plan, fields: [], checked: true, download: [] }, { title: plan.title, task: plan.task, origin: null, note: plan.note, stay: true });
    return;
  }
  const { summary, diff, title, ...seen } = result as EditResult;
  settle(row.id);
  if (row.slot.startsWith("repair:")) {
    const { job } = await api.job(row.slot.slice("repair:".length));
    openWorkflow(seen, { title: title || job.title, task: job.task, origin: { kind: "job", id: job.id, title: { zh: job.title, en: job.title } }, base: { title: job.title, graph: job.graph }, note: summary, diff, keepSeed: true, stay: true });
    return;
  }
  const { plan, workflow } = currentMemory();
  if (plan) { remember({ plan: planWith(plan, seen, summary, diff) }); return; }
  const { recipe } = recipeFor(form.models, currentMemory());
  if (!workflow && form.flow && recipe) copyForm(form.flow, recipe, "");
  if (currentMemory().workflow) changeOwn(seen.graph, { ...seen, diff, note: summary });
  // Nothing to change is there any more: it becomes a workflow of its own.
  else openWorkflow(seen, { title: title ?? "", task: "custom", origin: null, note: summary, diff, stay: true });
}

export function useResults(status: Status | null, flow: FormFlow | null, models: Models | null): void {
  // Only the last answer of a place counts; what was asked there before is history.
  const rows = (status?.thoughts ?? []).filter((row) => row.open && row.state === "done" && applies(row.slot) && !taken.has(row.id) && thoughtIn(status!, row.slot) === row), key = rows.map((row) => row.id).join();
  useEffect(() => {
    // One that could not be fetched gets a second try; after a reload it is there in any case.
    for (const row of rows) { taken.add(row.id); void take(row, { flow, models }).catch(() => { setTimeout(() => { void take(row, { flow, models }).catch(() => undefined); }, 2000); }); }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for the rows
}
