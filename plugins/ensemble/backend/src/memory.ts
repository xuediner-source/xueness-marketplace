/**
 * What one bot remembers for its own work, apart from what Xueness remembers about the person in every conversation.
 * Short sentences: a preference for this job, a fact it keeps needing, where it left off.
 */
import { akin, holds, plainText } from "./kin.ts";
import { newId, type Store } from "./store.ts";
import { EnsembleError, isDict, type Memory } from "./types.ts";

export const MAX_MEMORIES = 200, MAX_TEXT = 600;
const KINDS = ["job", "person", "state"] as const;

/** Words of Latin scripts, pairs of characters of the others: enough to find a sentence by what it is about. */
export function terms(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/^[\p{Script=Latin}\p{N}]+$/u.test(word)) { if (word.length > 1) out.add(word); continue; }
    const signs = [...word];
    if (signs.length === 1) out.add(word); else for (let at = 0; at + 1 < signs.length; at += 1) out.add(signs[at]! + signs[at + 1]!);
  }
  return out;
}

export function recall(list: readonly Memory[], query: string, most = 8): Memory[] {
  const wanted = terms(query), whole = plainText(query);
  if (!wanted.size) return [];
  return list.map((memory) => {
    let hits = 0; const own = terms(memory.text), said = plainText(memory.text);
    // One sign asked for alone ("菜") is found inside a pair too.
    for (const term of wanted) if (own.has(term) || [...term].length === 1 && !/[a-z0-9]/.test(term) && said.includes(term)) hits += 1;
    const words = hits / Math.sqrt(wanted.size * Math.max(1, own.size)), kin = Math.min(2, akin(query, memory.text)) * 0.05;
    return { memory, score: words + kin + (whole.length > 1 && holds(said, whole) ? 0.5 : 0) };
  }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || Number(b.memory.pinned) - Number(a.memory.pinned) || b.memory.updatedAt - a.memory.updatedAt).slice(0, most).map((row) => row.memory);
}

/** What goes into every request: the pinned ones, then the newest, as many as fit. The rest is found with `bot_recall`. */
export function carried(list: readonly Memory[], room = 3000): { shown: Memory[]; more: number } {
  const order = [...list].reverse().sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt), shown: Memory[] = [];
  let used = 0;
  for (const memory of order) { if (used + memory.text.length + 24 > room) continue; used += memory.text.length + 24; shown.push(memory); }
  // In the order they were written, so that the text only grows at its end.
  return { shown: list.filter((memory) => shown.includes(memory)), more: list.length - shown.length };
}

const clean = (value: unknown): string => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
/** `gone`: the oldest one that made room. What the person pinned never does. */
export function remember(store: Store, botId: string, input: unknown, by: Memory["by"], talk: string | null, now: number): { memory: Memory; replaced: boolean; gone: Memory | null } {
  const data = isDict(input) ? input : {}, text = clean(data.text), kind = KINDS.find((name) => name === data.kind) ?? "job", list = store.memory(botId);
  if (!text) throw new EnsembleError(400, "empty", "写一句要记住的话。", "Write what to remember.");
  if ([...text].length > MAX_TEXT) throw new EnsembleError(400, "too_long", `一条记忆最多 ${MAX_TEXT} 个字，分成几条吧。`, `Keep a memory to ${MAX_TEXT} characters, or split it.`);
  const old = typeof data.id === "string" ? list.find((row) => row.id === data.id) : list.find((row) => row.text === text);
  if (typeof data.id === "string" && !old) throw new EnsembleError(404, "no_memory", "没有这条记忆。", "There is no such memory.");
  if (old) { old.text = text; if (data.kind !== undefined) old.kind = kind; if (typeof data.pinned === "boolean") old.pinned = data.pinned; old.updatedAt = now; store.saveMemory(botId); return { memory: old, replaced: true, gone: null }; }
  let gone: Memory | null = null;
  if (list.length >= MAX_MEMORIES) {
    // Where it left off goes before how the work is done; the person decides about their own list themselves.
    const loose = by === "bot" ? list.filter((row) => !row.pinned && row.by === "bot").sort((a, b) => Number(b.kind === "state") - Number(a.kind === "state") || a.updatedAt - b.updatedAt)[0] : undefined;
    if (!loose) throw new EnsembleError(409, "full", `已经有 ${MAX_MEMORIES} 条记忆，先删掉几条。`, `It already remembers ${MAX_MEMORIES} things; remove some first.`);
    gone = loose; list.splice(list.indexOf(loose), 1);
  }
  const memory: Memory = { id: newId().slice(0, 12), text, kind, pinned: data.pinned === true, createdAt: now, updatedAt: now, talk, by };
  list.push(memory); store.saveMemory(botId);
  return { memory, replaced: false, gone };
}
export function forget(store: Store, botId: string, id: unknown, by: Memory["by"] = "person"): Memory {
  const list = store.memory(botId), at = list.findIndex((row) => row.id === id);
  if (at < 0) throw new EnsembleError(404, "no_memory", "没有这条记忆。", "There is no such memory.");
  if (by === "bot" && list[at]!.pinned) throw new EnsembleError(409, "pinned", "这条是你钉住的，机器人不能删。", "The person pinned this memory, so only they can delete it. If it is no longer true, tell them, or correct its text with bot_remember and its id.");
  const [gone] = list.splice(at, 1); store.saveMemory(botId);
  return gone!;
}
