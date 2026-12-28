/**
 * A workflow drawn in parts with the memory cleared in between, for models that do not fit into it together. ComfyUI on
 * its own only moves a model that is done to RAM, and a small computer has no room there either. Every part is a job of
 * its own; their `chain` says that they are one run, and the picture goes from one to the next as a file.
 */
import { randomUUID } from "node:crypto";
import { describeFlow, type FlowView } from "./flow.ts";
import type { Graph } from "./graph.ts";
import { handTo } from "./parts.ts";
import type { Job } from "./store.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, FINISHED, type Dict, type Text } from "./types.ts";
import type { SubmitInput } from "./work.ts";

const LOOK_MS = 400, SETTLE_MS = 600, RECENT_MS = 600_000, KEEP = 30;
const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

export interface Relay {
  id: string; state: "running" | "done" | "failed" | "cancelled"; parts: Graph[]; flows: FlowView[]; jobs: string[]; startedAt: number; endedAt: number | null;
  /** When the memory was cleared in front of every later part. */
  freed: number[];
  /** What went wrong between two parts; a part that fails says so itself. */
  problem: Text | null; stopped: boolean; more: Omit<SubmitInput, "graph" | "runs" | "clear">;
}

export class Relays {
  private readonly studio: Studio;
  private readonly rows = new Map<string, Relay>();
  constructor(studio: Studio) { this.studio = studio; }

  /** Queues the first part; the others follow by themselves. */
  async start(parts: readonly Graph[], more: Relay["more"]): Promise<Job> {
    const { studio } = this, machine = await studio.machine(), table = studio.engine.client?.cachedTable ?? null;
    const relay: Relay = { id: randomUUID(), state: "running", parts: [...parts], flows: parts.map((part) => describeFlow(part, table, machine)), jobs: [], startedAt: Date.now(), endedAt: null, freed: [], problem: null, stopped: false, more };
    // What an earlier drawing left on the card is in the way as well.
    if (!studio.jobs.active().length) await studio.engine.need().freeMemory().catch(() => undefined);
    const first = await this.queue(relay, 0);
    this.rows.set(relay.id, relay);
    for (const [id, row] of this.rows) if (this.rows.size > KEEP && row.state !== "running") this.rows.delete(id);
    void this.goOn(relay);
    return first;
  }

  private async queue(relay: Relay, at: number, freed?: number): Promise<Job> {
    const [job] = await this.studio.work.submit({ ...relay.more, ...(at ? { from: relay.jobs[0]! } : { later: relay.parts.slice(1) }), graph: relay.parts[at]!, chain: { id: relay.id, at: at + 1, of: relay.parts.length, ...(freed !== undefined ? { freed } : {}) } });
    relay.jobs.push(job!.id);
    this.studio.changed();
    return job!;
  }

  private async goOn(relay: Relay): Promise<void> {
    const { studio } = this;
    try {
      for (let at = 1; at < relay.parts.length; at += 1) {
        const done = await this.ended(relay, at - 1);
        if (!done) return;
        const from = Date.now(), client = studio.engine.need();
        await client.freeMemory();
        relay.freed.push(Date.now());
        await pause(SETTLE_MS);
        const { bytes, type } = await studio.work.output(done.id, 0), name = await client.upload(`relay-${relay.id.slice(0, 8)}-${at}.png`, bytes, type || "image/png", "xueness");
        if (relay.stopped) { this.end(relay, "cancelled"); return; }
        relay.parts[at] = handTo(relay.parts[at]!, name);
        await this.queue(relay, at, Date.now() - from);
      }
      if (await this.ended(relay, relay.parts.length - 1)) this.end(relay, "done");
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      relay.problem = error instanceof ComfyError ? error.text : { zh: said, en: said };
      this.end(relay, "failed");
    }
  }
  /** The job of a part once it is done; null when the run is over with it. */
  private async ended(relay: Relay, at: number): Promise<Job | null> {
    for (;;) {
      const job = this.studio.store.job(relay.jobs[at]!);
      if (this.studio.closed) return null;
      if (!job || relay.stopped || job.state === "cancelled") { this.end(relay, "cancelled"); return null; }
      if (job.state === "done") return job;
      if (FINISHED.has(job.state)) { this.end(relay, "failed"); return null; }
      await pause(LOOK_MS);
    }
  }
  private end(relay: Relay, state: Relay["state"]): void { relay.state = state; relay.endedAt = Date.now(); this.studio.changed(); }

  find(id: string): Relay | null { return this.rows.get(id) ?? null; }
  /** No further part is queued; the one that runs is called off by whoever asks for this. */
  stop(id: string): void { const relay = this.rows.get(id); if (relay?.state === "running") relay.stopped = true; }
  /** Looks on until it is over, or the time is up. */
  async wait(id: string, ms: number): Promise<{ relay: Relay; jobs: Job[] }> {
    const relay = this.rows.get(id);
    if (!relay) throw new ComfyError(404, "unknown_job", "找不到这次接力", "This relay could not be found");
    for (const until = Date.now() + ms; relay.state === "running" && Date.now() < until;) await pause(LOOK_MS);
    return { relay, jobs: relay.jobs.flatMap((job) => this.studio.store.job(job) ?? []) };
  }
  /** Those on their way, and one that broke off lately. `rest`: the stages of the parts that are not queued yet. */
  view(): Dict[] {
    return [...this.rows.values()].filter((row) => row.state === "running" || row.state === "failed" && Date.now() - (row.endedAt ?? 0) < RECENT_MS).map((row) => ({ id: row.id, state: row.state, jobs: row.jobs, of: row.parts.length, rest: row.flows.slice(row.jobs.length), problem: row.problem }));
  }
}
