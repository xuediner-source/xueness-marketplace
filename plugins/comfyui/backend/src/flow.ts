/**
 * What the panel shows of a workflow: its stages with the model each one uses, what it costs on this computer, what may
 * be done with it, and how one workflow differs from another. All of it is read from the graph.
 */
import { knownFile } from "./catalog.ts";
import { fitOf, slowdown, stageDemand, STRETCH, type Demand, type Fit, type Machine } from "./demand.ts";
import { family as familyOf } from "./families.ts";
import { isLink, linksOf, type Graph } from "./graph.ts";
import { MODEL_FILES, type FileId } from "./model-files.ts";
import type { NodeTable, Scalar } from "./nodes.ts";
import { split } from "./parts.ts";
import { readPlaces, readStages, upstream, type Places, type Setting, type SettingKey, type Stage } from "./passes.ts";
import type { Recipe } from "./recipes.ts";
import { GB, type ParamKey, type Params } from "./types.ts";

export interface Cost {
  /** Part of the whole run, from 0 to 1. */
  share: number;
  /** GB of video memory where nothing has to be borrowed, and the least that works. */
  whole: number; least: number;
  /** GB: the model, and the room to work in. */
  main: number; work: number; fit: Fit;
}
export interface StageView extends Stage {
  /** Whose model draws here; null for one of the user's own that nobody knows. */
  family: string | null; name: string | null;
  cost: Cost | null;
  removable: boolean;
}
export interface FlowView {
  stages: StageView[]; places: Places;
  /** The most any stage needs, and the work of the run against that of its first sampling alone. */
  total: { whole: number; least: number; ram: number; fit: Fit; times: number } | null;
  /** Into how many jobs it can be cut to clear the memory in between, and whether its models are too much for the RAM together. */
  parts: number; crowded: boolean;
}

const PARAMS: Readonly<Partial<Record<SettingKey, ParamKey>>> = { prompt: "prompt", negative: "negative", width: "width", height: "height", steps: "steps", cfg: "cfg", sampler: "sampler", scheduler: "scheduler", denoise: "denoise", seed: "seed", batch: "batch", grow: "scale" };
const DRAWS = ["diffusion_models", "checkpoints"], /** What the system and everything else that is open need of the RAM. */ ELSE_GB = 6;
const round = (value: number): number => Math.round(value * 10) / 10;
const tail = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1).replace(/\.\w+$/u, "");
const numberOf = (stage: Stage, key: SettingKey): number | null => { const value = stage.settings.find((row) => row.key === key)?.value; return typeof value === "number" ? value : null; };

/** The text encoders behind a sampler. */
function readersOf(graph: Graph, id: string): FileId[] {
  const out = new Set<FileId>();
  for (const { input, from } of linksOf(graph[id]!)) if (/positive|negative|guider|conditioning/u.test(input)) for (const at of upstream(graph, from[0])) for (const [name, value] of Object.entries(graph[at]!.inputs)) if (typeof value === "string" && /clip|text_encoder/u.test(name)) { const file = knownFile("text_encoders", value); if (file) out.add(file.id); }
  return [...out];
}
function demandAt(graph: Graph, stage: Stage, frames: number): Demand | null {
  const main = stage.models.find((row) => DRAWS.includes(row.folder)), file = main && knownFile(main.folder, main.file);
  if (!file?.family) return null;
  const size = stage.size ?? { width: 1024, height: 1024 }, tiled = stage.tiles !== undefined;
  // A long clip that is worked on in stretches only ever holds one of them.
  const held = stage.stretches ? Math.min(frames, STRETCH) : frames, rounds = tiled ? Math.max(1, stage.tiles || 4) : Math.ceil(frames / held);
  return stageDemand(file.family, file.id, readersOf(graph, stage.id), { pixels: tiled ? 1024 * 1024 : size.width * size.height, frames: held, batch: numberOf(stage, "batch") || 1, passes: Math.max(1, stage.runs ?? 1) * ((numberOf(stage, "cfg") ?? 1) > 1 ? 2 : 1), tiles: rounds, seen: 1 });
}
/** A sampling that goes on from something finished, not one that takes over in the middle of the noise. */
const startsAnew = (graph: Graph, stage: Stage): boolean => { const { inputs } = graph[stage.id]!; return isLink(inputs.latent_image) && inputs.add_noise !== "disable"; };

/** GB of all the models it draws and reads with, each of them once. */
function modelsOf(graph: Graph, stages: readonly Stage[]): number {
  const files = new Set<FileId>();
  for (const stage of stages) { if (stage.kind !== "sample") continue; const main = stage.models.find((row) => DRAWS.includes(row.folder)), file = main && knownFile(main.folder, main.file); if (file) files.add(file.id); readersOf(graph, stage.id).forEach((id) => files.add(id)); }
  return [...files].reduce((sum, id) => sum + MODEL_FILES[id]!.bytes / GB, 0);
}

/** `form`: the recipe and settings that made this graph; a setting that is the form's own says so. */
export function describeFlow(graph: Graph, table: NodeTable | null, machine: Machine, form: { recipe: Recipe; params: Params } | null = null): FlowView {
  const stages = readStages(graph, table), demands = new Map<string, Demand>();
  let frames = 1;
  for (const stage of stages) {
    if (stage.kind !== "sample") continue;
    // A stage without a length of its own goes on with the frames of the one before.
    frames = numberOf(stage, "length") ?? frames;
    const demand = demandAt(graph, stage, frames);
    if (demand) demands.set(stage.id, demand);
  }
  if (form) for (const [key, param] of Object.entries(PARAMS) as [SettingKey, ParamKey][]) {
    const rows = stages.flatMap((stage) => stage.settings.filter((row) => row.key === key));
    if ((param in form.recipe.params || param === "prompt") && rows.every((row) => row.value === form.params[param] || param === "seed" && row.value === 0)) for (const row of rows) row.param = param;
  }
  const slow = (demand: Demand): number => demand.effort * slowdown(demand, machine), rows = [...demands.values()], all = rows.reduce((sum, demand) => sum + slow(demand), 0);
  const first = stages.find((stage) => stage.kind === "sample"), start = first && demands.get(first.id), fits = rows.map((demand) => fitOf(demand, machine)), most = (key: "whole" | "least" | "ram"): number => round(Math.max(...rows.map((row) => row[key]))), parts = stages.filter((stage) => stage.kind === "sample").length > 1 ? split(graph, table).length : 1;
  return {
    places: readPlaces(stages), parts, crowded: parts > 1 && machine.ram !== null && !machine.shared && modelsOf(graph, stages) + ELSE_GB > machine.ram,
    total: rows.length ? { whole: most("whole"), least: most("least"), ram: most("ram"), fit: (["tight", "slow", "unknown", "good"] as const).find((fit) => fits.includes(fit)) ?? "unknown", times: start && slow(start) ? round(all / slow(start)) : 1 } : null,
    stages: stages.map((stage): StageView => {
      const main = stage.models.find((row) => DRAWS.includes(row.folder)), family = main ? knownFile(main.folder, main.file)?.family ?? null : null, demand = demands.get(stage.id);
      return {
        ...stage, family, name: family ? familyOf(family).name : main ? tail(main.file) : null,
        cost: demand ? { share: all ? slow(demand) / all : 0, whole: round(demand.whole), least: round(demand.least), main: round(demand.main), work: round(demand.work), fit: fitOf(demand, machine) } : null,
        removable: stage.kind === "sample" ? (stage.pass ?? 1) > 1 && startsAnew(graph, stage) : stage.kind === "resize" || stage.kind === "finish",
      };
    }),
  };
}

// -- what differs -----------------------------------------------------------------------------------------------
export interface Difference { what: "added" | "removed" | "model" | "value" | "nodes"; kind: Stage["kind"]; pass?: number; key?: SettingKey; from?: Scalar; to?: Scalar; name?: string }
const SILENT: ReadonlySet<Stage["kind"]> = new Set(["other", "look", "save", "decode", "source", "load", "text"]);
const mainOf = (stage: Stage): string => stage.models.find((row) => [...DRAWS, "upscale_models"].includes(row.folder))?.file ?? "";
const shown = (row: Setting): Scalar => typeof row.value === "string" ? row.value.slice(0, 200) : row.value;

/** From one workflow to another, in stages and settings instead of nodes. Seeds and the words of the prompt do not count. */
export function compare(before: Graph, after: Graph, table: NodeTable | null): Difference[] {
  const plain = (graph: Graph): Stage[] => readStages(graph, table).filter((stage) => !SILENT.has(stage.kind)), old = plain(before), now = plain(after), used = new Set<Stage>(), out: Difference[] = [];
  /** The same stage: the same work with the same model, or else the same work at the same place. */
  const twinOf = (stage: Stage): Stage | undefined => { const like = old.filter((row) => row.kind === stage.kind && !used.has(row)); return like.find((row) => mainOf(row) === mainOf(stage) && row.id === stage.id) ?? like.find((row) => mainOf(row) !== "" && mainOf(row) === mainOf(stage)) ?? like.find((row) => row.id === stage.id) ?? (stage.kind === "sample" ? like.find((row) => row.pass === stage.pass) : like[0]); };
  const loras = (stage: Stage): string[] => stage.models.filter((row) => row.folder === "loras").map((row) => row.file);
  for (const stage of now) {
    const twin = twinOf(stage), at = { kind: stage.kind, ...(stage.pass ? { pass: stage.pass } : {}) };
    if (!twin) { out.push({ what: "added", ...at, name: mainOf(stage) }); continue; }
    used.add(twin);
    if (stage.kind === "sample" && mainOf(stage) !== mainOf(twin)) out.push({ what: "model", ...at, from: mainOf(twin), to: mainOf(stage) });
    for (const row of stage.settings) { const was = row.key === "seed" ? undefined : twin.settings.find((item) => item.key === row.key); if (was && was.value !== row.value) out.push({ what: "value", ...at, key: row.key, from: shown(was), to: shown(row) }); }
    for (const name of loras(stage)) if (!loras(twin).includes(name)) out.push({ what: "added", ...at, kind: "load", name });
    for (const name of loras(twin)) if (!loras(stage).includes(name)) out.push({ what: "removed", ...at, kind: "load", name });
  }
  for (const stage of old) if (!used.has(stage)) out.push({ what: "removed", kind: stage.kind, ...(stage.pass ? { pass: stage.pass } : {}), name: mainOf(stage) });
  // Showing a picture on its way changes nothing about it.
  const classes = (graph: Graph): string => Object.values(graph).map((node) => node.class_type).filter((name) => name !== "PreviewImage").sort().join();
  if (!out.length && classes(before) !== classes(after)) out.push({ what: "nodes", kind: "other" });
  return out;
}
