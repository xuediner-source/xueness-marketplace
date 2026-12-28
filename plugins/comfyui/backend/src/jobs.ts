/**
 * Follows every job from the queue to its result. Events drive it; whenever the connection was away, the queue and
 * the history are read instead, so a job finished meanwhile still ends as done and one ComfyUI forgot as lost.
 * On the way it notes how long every stage takes and keeps what each sampling looks like (looks.ts).
 */
import { randomUUID } from "node:crypto";
import { ComfyClient, readOutputs } from "./client.ts";
import { isLook } from "./compose.ts";
import { LiveSocket } from "./live.ts";
import { worthKeeping, type LookBook } from "./looks.ts";
import { readStages } from "./passes.ts";
import type { Job, Store } from "./store.ts";
import { readFailure } from "./troubles.ts";
import { FINISHED, isDict, text, type Dict, type JobProgress, type JobState } from "./types.ts";

interface Track { progress: JobProgress; done: Set<string>; preview: { mime: string; bytes: Buffer; at: number; /** The node that drew it. */ node: string | null } | null; missed: number; /** Which stage a node belongs to. */ stages: Map<string, string> }

export class JobTracker {
  readonly clientId = randomUUID();
  /** How often unfinished jobs are compared with ComfyUI's own queue, beside the events. */
  recheckMs = 5000;
  private readonly store: Store;
  private readonly changed: () => void;
  private readonly book: LookBook;
  private client: ComfyClient | null = null;
  private socket: LiveSocket | null = null;
  private readonly tracks = new Map<string, Track>();
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private lastRunning: string | null = null;
  /** The live connection was away and is there again. ComfyUI may have been restarted faster than anybody looked. */
  onReturn: (client: ComfyClient) => void = () => undefined;

  constructor(store: Store, book: LookBook, changed: () => void) { this.store = store; this.book = book; this.changed = changed; }

  get connected(): boolean { return this.socket?.connected === true; }
  active(): Job[] { return this.store.list().filter((job) => !FINISHED.has(job.state)); }

  attach(client: ComfyClient): void {
    if (this.client?.port === client.port && this.socket) { this.client = client; return; }
    this.detach();
    this.client = client;
    let opened = false;
    this.socket = new LiveSocket(client.port, this.clientId, {
      onEvent: (type, data) => { this.event(type, data); },
      onPreview: (preview) => {
        const id = preview.jobId ?? this.lastRunning, track = id ? this.tracks.get(id) : undefined, job = id ? this.store.job(id) : null;
        if (!track || !job) return;
        const node = preview.nodeId ?? track.progress.nodeId;
        track.preview = { mime: preview.mime, bytes: preview.bytes, at: Date.now(), node };
        this.moment(job, node, track.progress, preview.bytes);
        this.changed();
      },
      onOpen: () => { void this.recheck(); this.changed(); if (opened) this.onReturn(client); opened = true; },
      onClose: () => { this.changed(); },
    });
    this.socket.open();
    this.watch();
  }
  detach(): void {
    this.socket?.close();
    this.socket = null;
    this.client = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** ComfyUI answers again after a silence. */
  nudge(): void { this.socket?.nudge(); }

  /** Jobs waiting for an engine that is gone for good are lost, not waiting for ever. */
  engineGone(): void {
    this.detach();
    for (const job of this.active()) this.finish(job, "lost", { code: "engine_stopped", advice: ["start_engine", "run_again"], text: text("ComfyUI 停止时这张还没做完", "ComfyUI stopped before this was finished") });
  }

  follow(job: Job): void {
    let stages: Map<string, string>;
    // A graph nobody can order still runs or is refused by ComfyUI; only its stages stay unknown.
    try { stages = new Map(readStages(job.graph, null).flatMap((stage) => stage.nodes.map((node) => [node, stage.id] as const))); } catch { stages = new Map(); }
    this.tracks.set(job.id, { progress: { nodeId: null, classType: null, value: 0, max: 0, doneNodes: 0, totalNodes: Object.keys(job.graph).length, stage: null, since: Date.now() }, done: new Set(), preview: null, missed: 0, stages });
    this.watch();
    this.changed();
  }
  progress(id: string): JobProgress | null { return this.tracks.get(id)?.progress ?? null; }
  /** How many of its sampling stages are behind it. */
  passed(job: Job): number { const done = this.tracks.get(job.id)?.done; return done ? (job.passes ?? []).filter((pass) => done.has(pass.node)).length : 0; }
  preview(id: string): Track["preview"] { return this.tracks.get(id)?.preview ?? null; }

  /** Books the time since the last change on the stage that had it. */
  private enter(job: Job, track: Track, stage: string | null): void {
    const { progress } = track, now = Date.now();
    if (progress.stage === stage) return;
    if (progress.stage) { job.spent ??= {}; job.spent[progress.stage] = (job.spent[progress.stage] ?? 0) + now - progress.since; }
    progress.stage = stage; progress.since = now;
  }
  /** Keeps how a sampling looks now and then. */
  private moment(job: Job, node: string | null, at: JobProgress, bytes: Buffer): void {
    const pass = job.course?.findIndex((row) => row.node === node) ?? -1, row = job.course?.[pass];
    if (!row || at.nodeId !== node || at.value < 1 || at.max < 1 || row.frames.includes(at.value) || !worthKeeping(at.value, at.max)) return;
    if (this.book.put(job.id, pass + 1, at.value, bytes)) { row.frames.push(at.value); row.steps = at.max; }
  }
  /** Fetches the picture a sampling left, while ComfyUI still has it. */
  private keepLook(job: Job, pass: number, output: unknown): void {
    const [file] = readOutputs(output), row = job.course?.[pass - 1], { client } = this;
    if (!file || !client || !row || row.look === "picture") return;
    void client.media(file, undefined, true).then(({ bytes }) => { if (this.store.job(job.id) && this.book.put(job.id, pass, null, bytes)) { row.look = "picture"; this.store.touch(); this.changed(); } }, () => undefined);
  }

  private track(job: Job): Track {
    if (!this.tracks.has(job.id)) this.follow(job);
    return this.tracks.get(job.id)!;
  }
  private watch(): void {
    if (this.timer || !this.client) return;
    this.timer = setInterval(() => { if (this.active().length) void this.recheck(); else if (this.timer) { clearInterval(this.timer); this.timer = null; } }, this.recheckMs);
    this.timer.unref();
  }

  private start(job: Job): void {
    if (job.state === "running") return;
    job.state = "running";
    job.startedAt ??= Date.now();
    this.lastRunning = job.id;
    this.store.touch();
  }
  finish(job: Job, state: JobState, problem: Job["problem"] = null): void {
    if (FINISHED.has(job.state)) return;
    const track = this.tracks.get(job.id);
    if (track) this.enter(job, track, null);
    job.state = state;
    job.problem = problem;
    job.finishedAt = Date.now();
    this.tracks.delete(job.id);
    this.store.flush();
    this.changed();
  }

  private event(type: string, data: Dict): void {
    const id = typeof data.prompt_id === "string" ? data.prompt_id : null, job = id ? this.store.job(id) : null;
    if (!job || FINISHED.has(job.state)) return;
    const track = this.track(job), node = (value: unknown): string | null => typeof value === "string" ? value : null;
    const enter = (nodeId: string): void => {
      // Work inside a grouped node is reported as "outer:inner"; show the outer one, which the user can see.
      const seen = nodeId in job.graph ? nodeId : nodeId.split(":")[0]!;
      if (track.progress.nodeId === seen) return;
      Object.assign(track.progress, { nodeId: seen, classType: job.graph[seen]?.class_type ?? null, value: 0, max: 0 });
      // What was only sent along to look belongs to the sampling it shows.
      const pass = job.looks?.[seen];
      this.enter(job, track, track.stages.get(seen) ?? (pass ? job.course?.[pass - 1]?.node : null) ?? track.progress.stage);
    };
    const count = (): void => { track.progress.doneNodes = Math.min(track.done.size, track.progress.totalNodes); };
    switch (type) {
      case "execution_start": this.start(job); break;
      case "execution_cached": this.start(job); if (Array.isArray(data.nodes)) {
        for (const item of data.nodes) track.done.add(String(item));
        // A sampling nothing changed about is taken over from the run before and not drawn again.
        const same = (job.course ?? []).filter((row) => track.done.has(row.node)).map((row) => row.node);
        if (same.length) job.cached = same;
      } count(); break;
      case "executing": {
        this.start(job);
        const current = node(data.display_node) ?? node(data.node), before = track.progress.nodeId;
        if (current === null) { void this.recheck(); break; }
        if (before && before !== current) track.done.add(before);
        enter(current); count();
        break;
      }
      case "progress": {
        this.start(job);
        const current = node(data.node);
        if (current) enter(current);
        track.progress.value = Number(data.value) || 0; track.progress.max = Number(data.max) || 0;
        break;
      }
      case "progress_state": {
        if (!isDict(data.nodes)) break;
        this.start(job);
        for (const [key, row] of Object.entries(data.nodes)) {
          if (!isDict(row)) continue;
          if (row.state === "finished") track.done.add(key);
          else if (row.state === "running") { enter(node(row.display_node_id) ?? key); track.progress.value = Number(row.value) || 0; track.progress.max = Number(row.max) || 0; }
        }
        count();
        break;
      }
      case "executed": {
        const nodeId = node(data.display_node) ?? node(data.node);
        if (nodeId) track.done.add(nodeId);
        if (nodeId && job.looks?.[nodeId]) { this.keepLook(job, job.looks[nodeId], data.output); count(); break; }
        if (nodeId && isLook(job.graph, nodeId)) { const [look] = readOutputs(data.output); if (look) job.look = look; count(); break; }
        for (const file of readOutputs(data.output)) if (!job.outputs.some((known) => known.filename === file.filename && known.subfolder === file.subfolder)) job.outputs.push(file);
        count(); this.store.touch();
        break;
      }
      case "execution_success": void this.settle(job); return;
      case "execution_error": this.finish(job, "failed", readFailure(data)); return;
      case "execution_interrupted": this.finish(job, "cancelled"); return;
      default: return;
    }
    this.changed();
  }

  /** The history has the final word on what was saved. */
  private async settle(job: Job): Promise<boolean> {
    const record = await this.client?.history(job.id).catch(() => null);
    if (!record) return false;
    const all = isDict(record.outputs) ? record.outputs : {}, looks = Object.keys(all).filter((id) => job.looks?.[id] || isLook(job.graph, id)), [look] = looks.flatMap((id) => readOutputs(all[id])), files = readOutputs(Object.fromEntries(Object.entries(all).filter(([id]) => !looks.includes(id)))), status = isDict(record.status) ? record.status : {};
    if (look && !job.looks) job.look = look;
    for (const [id, pass] of Object.entries(job.looks ?? {})) if (all[id]) this.keepLook(job, pass, all[id]);
    if (files.length) job.outputs = files;
    const messages = Array.isArray(status.messages) ? status.messages.filter((row): row is [string, Dict] => Array.isArray(row) && isDict(row[1])) : [];
    const last = (name: string): Dict | undefined => messages.find((row) => row[0] === name)?.[1];
    if (last("execution_interrupted")) this.finish(job, "cancelled");
    else if (last("execution_error") || status.status_str === "error") this.finish(job, "failed", readFailure(last("execution_error") ?? {}));
    else if (job.outputs.length === 0) this.finish(job, "failed", { code: "no_result", advice: ["read_details"], text: text("跑完了，但没有留下文件", "It finished without leaving a file") });
    else this.finish(job, "done");
    return true;
  }

  /** Compare every unfinished job with ComfyUI's queue and history. */
  async recheck(): Promise<void> {
    const client = this.client;
    if (this.checking || !client) return;
    this.checking = true;
    try {
      const jobs = this.active().filter((job) => job.state !== "waiting");
      if (!jobs.length) return;
      const queue = await client.queue();
      for (const job of jobs) {
        if (FINISHED.has(job.state)) continue;
        const track = this.track(job);
        if (queue.running.includes(job.id)) { track.missed = 0; this.start(job); }
        else if (queue.pending.includes(job.id)) track.missed = 0;
        else if (!await this.settle(job)) {
          // Between the queue and the history there is a short gap; only a job missing twice is gone.
          track.missed += 1;
          if (track.missed >= 2) this.finish(job, "lost", { code: "forgotten", advice: ["run_again"], text: text("ComfyUI 里找不到这个任务了，多半是它重新启动过", "ComfyUI no longer knows this job; it was probably restarted") });
        }
      }
      this.changed();
    } catch { /* the engine is away; the supervisor decides what that means */ }
    finally { this.checking = false; }
  }
}
