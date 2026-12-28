/** The user's own workflows, kept in the studio: saved from one that was changed, copied, or opened from a file. */
import { randomUUID } from "node:crypto";
import { readGraph, type Graph } from "./graph.ts";
import type { Store } from "./store.ts";
import { ComfyError, isDict, isTask, type Dict, type Task } from "./types.ts";

export interface Saved {
  id: string; title: string; note: string; task: Task; graph: Graph;
  /** What it was made from, to see later what is different. */
  base: { title: string; graph: Graph } | null;
  createdAt: number; updatedAt: number;
}
const FILE = "workflows.json", MOST = 300;
const words = (value: unknown, most: number): string => typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, most) : "";
function read(value: unknown): Saved | null {
  if (!isDict(value) || typeof value.id !== "string") return null;
  try {
    const base = isDict(value.base) ? { title: words(value.base.title, 80), graph: readGraph(value.base.graph) } : null;
    return { id: value.id, title: words(value.title, 80), note: words(value.note, 600), task: isTask(value.task) ? value.task : "custom", graph: readGraph(value.graph), base, createdAt: Number(value.createdAt) || 0, updatedAt: Number(value.updatedAt) || 0 };
  } catch { return null; }
}

export class Shelf {
  private readonly store: Store;
  private rows: Saved[] | null = null;
  constructor(store: Store) { this.store = store; }
  list(): Saved[] {
    if (!this.rows) {
      const raw = this.store.recall(FILE);
      // Somebody's work: a file that can not be read is put aside and never written over.
      if (raw === null) this.store.setAside(FILE);
      this.rows = raw && Array.isArray(raw.rows) ? raw.rows.flatMap((row) => read(row) ?? []) : [];
    }
    return this.rows;
  }
  need(id: string): Saved { const found = this.list().find((row) => row.id === id); if (!found) throw new ComfyError(404, "unknown_workflow", "找不到这个工作流，可能已经删掉了", "This workflow is not there; it may have been deleted"); return found; }
  /** With an `id` it replaces that one, otherwise it is a new one. */
  save(input: Dict): Saved {
    const graph = readGraph(input.graph), title = words(input.title, 80), old = typeof input.id === "string" && input.id ? this.need(input.id) : null, now = Date.now();
    if (!title) throw new ComfyError(422, "need_title", "给它起个名字", "Give it a name");
    if (!old && this.list().length >= MOST) throw new ComfyError(409, "shelf_full", `最多存 ${MOST} 个，先删掉一些不用的`, `At most ${MOST} are kept; delete some you do not need`);
    const base = isDict(input.base) ? { title: words(input.base.title, 80), graph: readGraph(input.base.graph) } : old?.base ?? null;
    const row: Saved = { id: old?.id ?? randomUUID(), title, note: words(input.note ?? old?.note, 600), task: isTask(input.task) ? input.task : old?.task ?? "custom", graph, base, createdAt: old?.createdAt ?? now, updatedAt: now };
    this.keep([row, ...this.list().filter((item) => item.id !== row.id)]);
    return row;
  }
  remove(id: string): void { const { id: found } = this.need(id); this.keep(this.list().filter((row) => row.id !== found)); }
  private keep(rows: Saved[]): void { this.store.note(FILE, { rows }); this.rows = rows; }
}