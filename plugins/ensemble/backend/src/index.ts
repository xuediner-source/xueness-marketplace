/**
 * Ensemble (系综): bots of one's own. Each has a job, a memory, skills, routines and limits, and talks in ordinary Xueness
 * conversations. Grown from the public part of OpenBot (MIT, see assets/NOTICE.md); its server is not public, so the work
 * itself (models, tools, permissions, conversations) is Xueness's.
 */
import { definePlugin, type BundledPlugin } from "@xueness/kernel";
import manifest from "../manifest.json" with { type: "json" };
import { createHttp } from "./http.ts";
import { Ensemble } from "./service.ts";
import { agentTools } from "./tools.ts";
import type { EnsembleOptions } from "./types.ts";

/** The tools of a conversation and the page work on the same bots. */
const instances = new Map<string, Ensemble>();

export function createEnsemble(options: EnsembleOptions) {
  const service = new Ensemble(options); instances.set(options.stateDir, service);
  return {
    http: createHttp(service),
    owns: (session: Record<string, unknown>): boolean => service.owner(session) !== null,
    instructions: (session: Record<string, unknown>) => service.instructions(session),
    refuses: service.refuses.bind(service), rules: service.rules.bind(service),
    speaker: (session: Record<string, unknown>) => service.speaker(session),
    ran: (session: Record<string, unknown>): void => service.ran(session),
    async close(): Promise<void> { service.close(); if (instances.get(options.stateDir) === service) instances.delete(options.stateDir); },
  };
}
export const createAgentTools = (options: { stateDir: string }) => agentTools(() => instances.get(options.stateDir) ?? null);
export { Ensemble } from "./service.ts";
export type { EnsembleOptions, HostPorts } from "./types.ts";

export const ensemble: BundledPlugin = { manifest, plugin: definePlugin({ name: "ensemble", apply() {} }) };
