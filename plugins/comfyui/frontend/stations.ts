/**
 * A run told as stations on one line: the words, the picture that goes in, every sampling, the result. The small steps
 * between them (loading, reading, enlarging, decoding) are links. All of it is read from the workflow and from what the
 * service noted while it ran; nothing here draws or asks, so it can be tested on its own.
 */
import { inputUrl, lookUrl, outputUrl, previewUrl, type Course, type Job, type Part, type Relay } from "./api";
import type { FlowView, SettingKey, Stage, Value } from "./flowApi";

export interface Station {
  /** Stays the same while the workflow keeps its shape: "words", "source", "s1", "s2", "end". */
  key: string;
  kind: "words" | "source" | "sample" | "end";
  /** Which job of the run it belongs to; there are two in a relay. */
  part: number;
  stage: Stage | null;
  /** Counted over the whole run: 一采, 二采. */
  pass: number;
  /** The small steps in front of it. */
  link: Stage[];
  /** What comes after the last sampling without changing its picture; then this station is the result as well. */
  tail: Stage[]; ends: boolean;
  /** The memory is cleared in front of it. */
  cleared: boolean;
}
const CHANGES: ReadonlySet<Stage["kind"]> = new Set(["resize", "finish"]);
const plain = (kind: Station["kind"], key: string, part = 0): Station => ({ key, kind, part, stage: null, pass: 0, link: [], tail: [], ends: false, cleared: false });

/** `flows`: one for each job of the run, those that are still to be queued as well. `clear`: one that is still whole will be cut between its samplings. */
export function stationsOf(flows: readonly (FlowView | null)[], clear = false): Station[] {
  const out: Station[] = [], said = flows.some((flow) => flow?.places.prompt.length);
  if (said) out.push(plain("words", "words"));
  let link: Stage[] = [], pass = 0;
  for (const [part, flow] of flows.entries()) {
    let first = true;
    for (const stage of flow?.stages ?? []) {
      if (stage.kind === "look") continue;
      if (stage.kind === "source" && !pass && !part) { const there = out.find((row) => row.kind === "source"); if (there) there.tail.push(stage); else out.push({ ...plain("source", "source", part), stage }); continue; }
      // What a later job of the run reads is what the one before it made, not a picture of the user's.
      if (stage.kind === "source" && part > 0 && first) continue;
      if (stage.kind !== "sample") { link.push(stage); continue; }
      out.push({ ...plain("sample", `s${pass += 1}`, part), stage, pass, link, cleared: part > 0 && first || clear && pass > 1 });
      link = []; first = false;
    }
  }
  const last = out.at(-1);
  if (last?.kind === "sample" && !link.some((stage) => CHANGES.has(stage.kind))) { last.tail = link; last.ends = true; } else if (flows.some(Boolean)) out.push({ ...plain("end", "end", Math.max(0, flows.length - 1)), link, ends: true });
  return out;
}

export const isActive = (job: Job): boolean => job.state === "waiting" || job.state === "queued" || job.state === "running";
/** Where in its workflow a job is: a number of a stage, before all of them, or beyond. */
export function reachedIn({ job, flow }: Part): number {
  if (job.state === "done") return Infinity;
  const stages = flow?.stages ?? [], at = (node: string): number => stages.findIndex((stage) => stage.id === node || stage.nodes.includes(node));
  if (job.state === "running") return Math.max(0, job.progress?.stage ? at(job.progress.stage) : 0);
  if (isActive(job)) return -1;
  const known = job.problem?.nodeId ? at(job.problem.nodeId) : -1;
  // One that was stopped has booked time on the stage it was at.
  return known >= 0 ? known : stages.reduce((last, stage, index) => job.spent?.[stage.id] !== undefined ? index : last, -1);
}
export type State = "idle" | "waiting" | "running" | "done" | "same" | "failed" | "never";
/** A small step, or a sampling, inside its job. */
export function stateOf(stage: Stage, part: Part | undefined): State {
  if (!part) return "idle";
  const { job, flow } = part, index = flow?.stages.findIndex((row) => row.id === stage.id) ?? -1, at = reachedIn(part), live = isActive(job);
  if (index < at) return job.cached?.includes(stage.id) ? "same" : "done";
  return index === at && at >= 0 ? live ? "running" : job.state === "failed" ? "failed" : "never" : live ? "waiting" : "never";
}
export function stationState(station: Station, parts: readonly Part[], relay: Relay | null = null): State {
  const part = parts[station.part];
  // Not queued yet: it comes when the one before it is done.
  if (!part) return relay ? relay.state === "running" ? "waiting" : "never" : "idle";
  if (station.kind === "words") return part.job.wrote ? "done" : "same";
  if (station.kind === "source") return "done";
  if (station.kind === "sample") {
    const own = stateOf(station.stage!, part);
    if (own !== "done" && own !== "same" || !station.ends || part.job.state === "done") return own;
    // The sampling is over and its picture still has to be unpacked and saved.
    return isActive(part.job) ? "running" : part.job.state === "failed" ? "failed" : own;
  }
  if (part.job.state === "done") return "done";
  const steps = station.link.map((stage) => stateOf(stage, part));
  return steps.find((state) => state === "running" || state === "failed") ?? (isActive(part.job) ? "waiting" : "never");
}

/** Something to see at a station. `live` changes while it is drawn, `moment` is only what a sampling last showed. */
export interface Shot { url: string; media: "image" | "video"; from: "given" | "live" | "moment" | "kept" | "result"; index?: number }
export const courseOf = (station: Station, parts: readonly Part[]): Course | null => station.stage?.pass ? parts[station.part]?.job.course?.[station.stage.pass - 1] ?? null : null;
/** `index`: which picture of a batch. */
export function shotOf(station: Station, parts: readonly Part[], index = 0): Shot | null {
  const job = parts[station.part]?.job, stage = station.stage;
  if (station.kind === "source") { const file = stage?.settings.find((row) => row.key === "file"); return file && /^xueness[\\/]/u.test(String(file.value)) ? { url: inputUrl(String(file.value).replaceAll("\\", "/")), media: file.input === "image" ? "image" : "video", from: "given" } : null; }
  if (!job || station.kind === "words") return null;
  const output = (at: number): Shot | null => { const row = job.outputs[Math.min(at, job.outputs.length - 1)]; return row && (row.media === "image" || row.media === "video") ? { url: outputUrl(job.id, Math.min(at, job.outputs.length - 1)), media: row.media, from: "result", index: Math.min(at, job.outputs.length - 1) } : null; };
  if (station.ends && job.state === "done") { const found = output(index); if (found) return found; }
  const pass = stage?.pass;
  if (!pass) return null;
  if (job.state === "running" && job.previewAt && (job.previewOf ?? stage.id) === stage.id && stateOf(stage, parts[station.part]) === "running") return { url: previewUrl(job), media: "image", from: "live" };
  const row = job.course?.[pass - 1];
  if (row?.look === "picture") return { url: lookUrl(job.id, pass), media: "image", from: "kept" };
  if (row?.look === "result" && job.state === "done") { const found = output(index); if (found?.media === "image") return found; }
  if (row?.frames.length) return { url: lookUrl(job.id, pass, row.frames.at(-1)!), media: "image", from: "moment" };
  // Jobs from before 1.3.0 kept the first sampling only.
  if (!job.course && job.look && pass === 1) return { url: lookUrl(job.id, 1), media: "image", from: "kept" };
  return null;
}
/** The nearest picture before a station that can be laid over its own. */
export function shotBefore(stations: readonly Station[], at: Station, parts: readonly Part[]): { station: Station; shot: Shot } | null {
  for (let index = stations.indexOf(at) - 1; index >= 0; index -= 1) { const station = stations[index]!, shot = shotOf(station, parts); if (shot?.media === "image" && shot.from !== "live") return { station, shot }; }
  return null;
}

/** Which station is open when nobody chose one: where something happens, otherwise the result. */
export function focusOf(stations: readonly Station[], states: readonly State[], wanted: string | null, mode: { draft: boolean; words: boolean }): Station | null {
  const chosen = wanted === null ? undefined : stations.find((row) => row.key === wanted) ?? stations.find((row) => row.stage?.id === wanted || [...row.link, ...row.tail].some((stage) => stage.id === wanted));
  if (chosen) return chosen;
  if (mode.words) return stations[0] ?? null;
  if (mode.draft) return stations.find((row) => row.kind === "sample") ?? stations.at(-1) ?? null;
  const at = states.findIndex((state) => state === "running" || state === "failed");
  if (at >= 0) return stations[at]!;
  const last = states.findLastIndex((state, index) => (state === "done" || state === "same") && stations[index]!.kind !== "words");
  return states.includes("waiting") ? stations[Math.max(last, stations.findIndex((row) => row.kind === "sample"))] ?? null : stations[last >= 0 ? last : stations.length - 1] ?? null;
}

const DRAWS: ReadonlySet<string> = new Set(["diffusion_models", "checkpoints"]);
export const mainFile = (stage: Stage): string => stage.models.find((row) => DRAWS.has(row.folder))?.file ?? "";
export const lorasOf = (stage: Stage): Stage["models"] => stage.models.filter((row) => row.folder === "loras");
export interface Changed { key: SettingKey | "model" | "lora"; from: Value; to: Value }
const QUIET: ReadonlySet<SettingKey> = new Set(["seed", "prompt", "negative"]);
/** What is set otherwise than the last time. Seeds and words do not count. */
export function changedIn(now: Stage | null, was: Stage | null): Changed[] {
  if (!now || !was) return [];
  const names = (stage: Stage): string => lorasOf(stage).map((row) => row.file).join(", ");
  return [
    ...(mainFile(now) !== mainFile(was) ? [{ key: "model" as const, from: mainFile(was), to: mainFile(now) }] : []), ...(names(now) !== names(was) ? [{ key: "lora" as const, from: names(was), to: names(now) }] : []),
    ...now.settings.flatMap((row) => { const old = QUIET.has(row.key) ? undefined : was.settings.find((item) => item.key === row.key); return old && old.value !== row.value ? [{ key: row.key, from: old.value, to: row.value }] : []; }),
  ];
}

/** Something can go in behind every stage that leaves a picture; the last such place in a row of stages. */
const leaves = (stage: Stage, next: Stage | undefined): boolean => next !== undefined && (stage.kind === "decode" || stage.kind === "finish" || stage.kind === "sample" && next.kind !== "decode" && next.kind !== "sample" && !(stage.noise && stage.noise.to > 0.01));
export function placeBehind(stations: readonly Station[], at: Station): Stage | null {
  const next = stations[stations.indexOf(at) + 1], row = [...(at.stage && at.kind === "sample" ? [at.stage] : []), ...(next ? next.link : at.tail)];
  return row.filter((stage, index) => leaves(stage, row[index + 1] ?? next?.stage ?? undefined)).at(-1) ?? null;
}

/** Overall progress of one job: finished nodes, with the steps of the current one counted in. Sampling is most of the wait. */
export function progressOf(job: Job): number {
  const at = job.progress;
  if (!at || job.state !== "running") return job.state === "done" ? 1 : 0;
  if (job.passes) {
    // Several samplings: each counts for the part of the wait it was estimated at.
    const rows = job.passes, all = rows.reduce((sum, row) => sum + row.share, 0) || 1, now = rows.findIndex((row) => row.node === at.nodeId), before = rows.slice(0, now >= 0 ? now : job.passed ?? 0).reduce((sum, row) => sum + row.share, 0);
    return Math.min(0.98, 0.03 + 0.93 * (before + (now >= 0 && at.max > 1 ? rows[now]!.share * at.value / at.max : 0)) / all);
  }
  if (at.max > 1) return Math.min(0.98, 0.04 + 0.9 * (at.value / at.max));
  return Math.min(0.98, at.totalNodes ? at.doneNodes / at.totalNodes : 0) * (at.doneNodes > at.totalNodes / 2 ? 1 : 0.08);
}
export const progressOfRun = (parts: readonly Part[]): number => { const of = Math.max(parts.length, parts[0]?.job.chain?.of ?? 1); return parts.reduce((sum, part) => sum + progressOf(part.job), 0) / of; };

/** The piece on the canvas: the one that was opened, else what is being drawn, else the newest. */
export const pieceOf = (jobs: readonly Job[], shown: string | null): Job | null => (shown ? jobs.find((row) => row.id === shown) : null) ?? jobs.find((row) => row.state === "running") ?? jobs.find(isActive) ?? jobs[0] ?? null;

/** Noise left in the picture along a sampling, from 0 to 1 of its way. */
export const noiseAt = (from: number, to: number, way: number): number => to + (from - to) * (1 - Math.min(1, Math.max(0, way))) ** 1.55;
/** That as a line in a box of 100 × 100, from one point of the way to another. */
export const noiseLine = (from: number, to: number, start = 0, end = 1): string => Array.from({ length: 33 }, (_, index) => { const way = start + (end - start) * index / 32; return `${index ? "L" : "M"}${(way * 100).toFixed(1)} ${((1 - noiseAt(from, to, way)) * 100).toFixed(1)}`; }).join("");
