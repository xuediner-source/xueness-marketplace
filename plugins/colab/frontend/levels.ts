/**
 * Colab's GPU shapes as energy levels: how much a shape can hold is how high its level lies, on a logarithmic scale
 * so 15 GiB and 80 GiB both stay readable. Deploying lifts a model from the ground state up to the level.
 */
import type { ColabDeployment, ColabJob, ColabSession, ColabShape, DeployStep } from "./api";

const LOWEST = 9, HIGHEST = 100;
/** A height between 0 and 1 for an amount of memory. */
export const heightOf = (gib: number): number => Math.max(0.05, Math.min(0.97, Math.log(Math.max(gib, 1) / LOWEST) / Math.log(HIGHEST / LOWEST)));

export const STEPS: readonly DeployStep[] = ["creating_runtime", "deploying_server", "opening_tunnel", "probing_models", "ready"];
/** How far a deployment has come, 0 to 1. A failed one stays where it failed. */
export function progressOf(job: Pick<ColabJob, "status" | "step" | "failedStep">): number {
  if (job.status === "done") return 1;
  const at = STEPS.indexOf((job.status === "error" && job.failedStep ? job.failedStep : job.step) as DeployStep);
  return (Math.max(0, at) + 0.5) / STEPS.length;
}

const isHighMemory = (text: string | undefined): boolean => /high|hm\b/iu.test(text ?? "");
/** The level an accelerator belongs to; null for one that is not ranked, such as a TPU. */
export function shapeFor(shapes: readonly ColabShape[], hardware: string | null | undefined, machine?: string): ColabShape | null {
  const name = hardware?.toUpperCase().replace(/\s+/gu, "") ?? "";
  if (!name) return null;
  const same = shapes.filter((shape) => name.includes(shape.gpu.toUpperCase()));
  return same.find((shape) => shape.highMem === isHighMemory(machine)) ?? same[0] ?? null;
}

export type LevelState = {
  shape: ColabShape;
  /** Memory needs of the models ranked for this shape, best first. */
  needs: readonly number[];
  live: number;
  /** Runtimes that hold this GPU without a connected model. */
  idle: number;
  job: { progress: number; status: ColabJob["status"] } | null;
};
export function levelStates(shapes: readonly ColabShape[], needs: ReadonlyMap<string, readonly number[]>, sessions: readonly ColabSession[], deployments: readonly ColabDeployment[], job: ColabJob | null): LevelState[] {
  const machine = new Map(sessions.map((session) => [session.name, session.shape]));
  const live = new Map<string, number>(), idle = new Map<string, number>(), busy = new Set<string>();
  const count = (map: Map<string, number>, shape: ColabShape | null): void => { if (shape) map.set(shape.id, (map.get(shape.id) ?? 0) + 1); };
  for (const item of deployments) if (item.tunnelState === "connected") { busy.add(item.session); count(live, shapeFor(shapes, item.hardware, machine.get(item.session))); }
  for (const item of sessions) if (!busy.has(item.name)) count(idle, shapeFor(shapes, item.hardware, item.shape));
  const target = job && job.status !== "done" ? shapeFor(shapes, job.gpu, job.session ? machine.get(job.session) : undefined) : null;
  return shapes.map((shape) => ({
    shape, needs: needs.get(shape.id) ?? [], live: live.get(shape.id) ?? 0, idle: idle.get(shape.id) ?? 0,
    job: job && target?.id === shape.id ? { progress: progressOf(job), status: job.status } : null,
  }));
}
