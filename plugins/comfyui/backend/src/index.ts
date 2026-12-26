/**
 * ComfyUI: pictures and videos made on this computer. A text model plans, ComfyUI draws.
 *
 * `createComfyui` serves the panel, `createAgentTools` the chat; both share one studio per state directory. ComfyUI
 * (GPL-3.0) is a separate program reached over its loopback interface; none of its code is in this package. Nothing
 * runs, connects or downloads until the plugin is enabled and used.
 */
import { definePlugin, type BundledPlugin } from "@xueness/kernel";
import manifest from "../manifest.json" with { type: "json" };
import { createHttp } from "./http.ts";
import { acquireStudio, releaseStudio, type StudioOptions } from "./studio.ts";
import { createTools, type AgentTool } from "./tools.ts";

export function createComfyui(options: StudioOptions) {
  const studio = acquireStudio(options);
  return { http: createHttp(studio), close: (): Promise<void> => releaseStudio(options.stateDir) };
}
export const createAgentTools = (options: StudioOptions): AgentTool[] => createTools(acquireStudio(options));

export { advise, judge, shortlist, startWith } from "./advice.ts";
export { needRecipe, RECIPES, recommend, type Machine, type Surroundings } from "./catalog.ts";
export { demandOf, fitOf } from "./demand.ts";
export { ComfyClient, readOutputs } from "./client.ts";
export { convertWorkflow, isEditorFormat } from "./convert.ts";
export { edit, plan, readJsonAnswer, repair, type Ask } from "./director.ts";
export { allowedSource, Downloads } from "./downloads.ts";
export { Engine } from "./engine.ts";
export { applyOps, diffGraph, forComfy, order, readGraph, readOps, type Graph } from "./graph.ts";
export { ROUTES } from "./http.ts";
export { Finder } from "./find.ts";
export { inspect } from "./locate.ts";
export { readPreview } from "./live.ts";
export { MODEL_FILES } from "./model-files.ts";
export { readNodes, searchNodes, signature, typesFit } from "./nodes.ts";
export { findPack, installPack } from "./packs.ts";
export { complete, defaults, frameCount, resolveParts } from "./recipes.ts";
export { vendorOf } from "./setup.ts";
export { acquireStudio, releaseStudio, Studio, type HostPorts, type StudioOptions } from "./studio.ts";
export { fieldsOf, readTemplates, searchTemplates } from "./templates.ts";
export { describeForModel, readFailure, readRejection, recognise } from "./troubles.ts";
export { validateGraph } from "./validate.ts";
export { lighter, reseed, sniff } from "./work.ts";

export const comfyui: BundledPlugin = { manifest, plugin: definePlugin({ name: "comfyui", apply() {} }) };
