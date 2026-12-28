/** The plugin's own files under `<state>/comfyui/`: settings and the record of what was made. Results stay in ComfyUI's output folder. */
import type { Difference } from "./flow.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validPort, DEFAULT_PORT } from "./client.ts";
import { readGraph, type Graph } from "./graph.ts";
import type { Course } from "./looks.ts";
import { FINISHED, isDict, isTask, type Dict, type JobState, type OutputFile, type Params, type Problem, type Task } from "./types.ts";

export interface TextModel { providerId: string; model: string | null }
export interface Settings {
  /** The installation to use: its folder, or null to use whatever already runs. */
  installation: string | null;
  port: number;
  /** End a ComfyUI this plugin started when Xueness closes. */
  stopOnExit: boolean;
  /** Extra start options, for people who know them. */
  extraArgs: string[];
  textModel: TextModel | null;
  /** Show the plan and wait for a click before drawing. */
  reviewPlan: boolean;
  /** The first-use guide was finished or skipped. */
  welcomed: boolean;
  /** Recommend only models whose licence allows commercial use. */
  commercialOnly: boolean;
}
const DEFAULTS: Settings = { installation: null, port: DEFAULT_PORT, stopOnExit: true, extraArgs: [], textModel: null, reviewPlan: true, welcomed: false, commercialOnly: false };

export interface Job {
  id: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  state: JobState;
  task: Task;
  recipe: string | null;
  title: string;
  /** What the user asked for, before the text model worked on it. */
  request: string;
  params: Params | null;
  graph: Graph;
  outputs: OutputFile[];
  problem: Problem | null;
  /** The job this one was made from (same settings again, a change, a repair). */
  from: string | null;
  source: "panel" | "chat";
  favourite: boolean;
  engine: string | null;
  /** Its sampling stages with their part of the whole wait, where there are several. */
  passes?: { node: string; share: number; name: string | null }[];
  /** What the first of them left behind; kept by ComfyUI only until it is restarted. Jobs from before 1.3.0 have it. */
  look?: OutputFile;
  /** Every sampling with what it left to look at (looks.ts). */
  course?: Course[];
  /** Nodes that were only sent along to show a sampling's picture, with its number. */
  looks?: Record<string, number>;
  /** Samplings that were taken over from an earlier run, because nothing about them had changed. */
  cached?: string[];
  /** Milliseconds each stage took, by its most important node. */
  spent?: Record<string, number>;
  /** Drawn together with others from the same click; the first one's id. */
  set?: string;
  /** One of several jobs that are one run to a person. `freed`: how long the memory was cleared in front of it. */
  chain?: { id: string; at: number; of: number; freed?: number };
  /** With the first of them: the workflows of the others, so that the whole can be shown and drawn again. */
  later?: Graph[];
  /** Which round it is for a picture that did not please, what the person said about the last one, and what was seen in it. */
  round?: { number: number; wish: string; seen: string };
  /** Whether the person said that it pleases. */
  pleased?: boolean;
  /** The text model that prepared it, how long it took, and what it decided beside the words. */
  wrote?: { thought: string; model: string; ms: number; did?: Difference[] };
  /** The collection a LoRA is trained from: no piece of work, so it is not shown among them. */
  training?: string;
}

const KEEP = 400;
/** Start options that would open ComfyUI to the network, move its port, or take the output away from the plugin. */
const REFUSED_ARGS = /^--(?:listen|port|tls-|enable-cors-header|multi-user|output-directory|auto-launch|windows-standalone-build)/u;
export const cleanArgs = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 200 && !/[\r\n\0]/u.test(item) && !REFUSED_ARGS.test(item)).slice(0, 20) : [];

export function readTextModel(value: unknown): TextModel | null {
  if (!isDict(value) || typeof value.providerId !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(value.providerId)) return null;
  return { providerId: value.providerId, model: typeof value.model === "string" && value.model && value.model.length <= 200 ? value.model : null };
}

function readSettings(value: unknown): Settings {
  const row = isDict(value) ? value : {};
  return {
    installation: typeof row.installation === "string" && row.installation ? row.installation : null, port: validPort(row.port) ?? DEFAULT_PORT, stopOnExit: row.stopOnExit !== false,
    extraArgs: cleanArgs(row.extraArgs), textModel: readTextModel(row.textModel), reviewPlan: row.reviewPlan !== false, welcomed: row.welcomed === true, commercialOnly: row.commercialOnly === true,
  };
}

function readJob(value: unknown): Job | null {
  if (!isDict(value) || typeof value.id !== "string" || !isTask(value.task)) return null;
  try {
    return { ...(value as unknown as Job), graph: readGraph(value.graph), outputs: Array.isArray(value.outputs) ? value.outputs as OutputFile[] : [], favourite: value.favourite === true };
  } catch { return null; }
}

export class Store {
  readonly root: string;
  private settingsCache: Settings | null = null;
  private jobs: Job[] | null = null;
  private saving: NodeJS.Timeout | null = null;
  /** Told when a job leaves the record, so that what belongs to it can go too. */
  onGone: (id: string) => void = () => undefined;
  constructor(stateDir: string) { this.root = join(stateDir, "comfyui"); }

  private read(name: string): unknown { try { return JSON.parse(readFileSync(join(this.root, name), "utf8")); } catch { return null; } }
  private write(name: string, value: unknown): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const path = join(this.root, name), temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
    renameSync(temp, path);
  }

  /** Keep an unreadable file under another name, for a person to look at. */
  setAside(name: string): void { if (existsSync(join(this.root, name))) { try { renameSync(join(this.root, name), join(this.root, name.replace(/\.json$/u, `.damaged-${Date.now()}.json`))); } catch { /* keep going without it */ } } }

  settings(): Settings { return this.settingsCache ??= readSettings(this.read("settings.json") ?? DEFAULTS); }
  update(patch: Partial<Settings>): Settings {
    const next = readSettings({ ...this.settings(), ...patch });
    this.write("settings.json", next);
    return this.settingsCache = next;
  }

  /** Newest first. */
  list(): Job[] {
    if (!this.jobs) {
      const raw = this.read("jobs.json");
      // A damaged history is set aside, never overwritten.
      if (raw === null) this.setAside("jobs.json");
      this.jobs = Array.isArray(raw) ? raw.flatMap((row) => { const job = readJob(row); return job ? [job] : []; }) : [];
    }
    return this.jobs;
  }
  job(id: string): Job | null { return this.list().find((job) => job.id === id) ?? null; }
  add(job: Job): void {
    const jobs = this.list();
    jobs.unshift(job);
    while (jobs.length > KEEP) {
      const old = jobs.findLastIndex((row) => FINISHED.has(row.state) && !row.favourite);
      if (old < 0) break;
      for (const gone of jobs.splice(old, 1)) this.onGone(gone.id);
    }
    this.flush();
  }
  remove(id: string): boolean {
    const jobs = this.list(), at = jobs.findIndex((job) => job.id === id);
    if (at < 0) return false;
    jobs.splice(at, 1);
    this.onGone(id);
    this.flush();
    return true;
  }
  /** Progress changes often; the file follows a moment later. */
  touch(): void {
    if (this.saving) return;
    this.saving = setTimeout(() => { this.saving = null; this.flush(); }, 800);
    this.saving.unref();
  }
  flush(): void {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    if (this.jobs) this.write("jobs.json", this.jobs);
  }
  note(name: string, value: Dict | null): void { this.write(name, value); }
  recall(name: string): Dict | null { const value = this.read(name); return isDict(value) ? value : null; }
}
