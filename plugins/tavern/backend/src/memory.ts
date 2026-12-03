/**
 * Story memory: what one roleplay chat must not forget once the scene has moved on — key events, relationships,
 * promises, important items and lasting facts. It is kept per chat (session), in the Tavern's own store, and is
 * separate from Xueness's cross-session memory (记忆之海), which a roleplay request never carries.
 *
 * Modes:
 *   auto     after a reply, once `interval` new turns have gone by, the host asks the chat's own model (in the
 *            background, off the reply's path) for the updated list; entries the user wrote are never rewritten
 *   manual   only what the user writes
 *   off      nothing is kept or sent
 *
 * Every entry remembers the turn it comes from, and the memory keeps a short hash of each turn it has read, so a
 * rewind, an edited message or another version of a reply drops what came from the changed turns.
 *
 * Since Tavern 2.5:
 * - Status blocks, reply options and inventory JSON are stripped before summarizing (`cleanStoryReplyForMemory`).
 * - The job asks for `reasoningEffort: "none"` (honoured by hosts that pass it on, Xueness 0.2.6 and later) and
 *   allows 6000 output tokens, so a thinking model does not cut the JSON short.
 * - A failed update never skips turns. It is retried once on the next reply; after that it waits for more new
 *   turns before asking again (`retryAt`, doubling up to a cap), so a model that keeps failing does not get one
 *   extra background request after every reply. "Rebuild" in the memory drawer clears the back-off.
 */
import { createHash } from "node:crypto";
import { newId } from "./presets.ts";
import type { TavernStore } from "./store.ts";

type Row = Record<string, unknown>;
export const MEMORY_KINDS = ["event", "relation", "promise", "item", "fact"] as const;
export type MemoryKind = typeof MEMORY_KINDS[number];
export const MEMORY_MODES = ["auto", "manual", "off"] as const;
export type MemoryMode = typeof MEMORY_MODES[number];
export interface MemoryEntry { id: string; kind: MemoryKind; text: string; turn: number; source: "auto" | "user" }
export interface StoryMemory {
  id: string; title: string; mode: MemoryMode; interval: number; entries: MemoryEntry[];
  turnHashes: string[]; coveredTurns: number; updatedAt: string | null; lastError: string | null; failures: number;
  /** After repeated failures: the completed-turn count at which the next automatic update may run (0: no wait). */
  retryAt: number;
}
export interface StoryTurn { turn: number; user: string; reply: string }
export interface MemoryJob {
  prompt: Row[];
  maxOutputTokens: number;
  reasoningEffort?: "none" | "low";
  apply(text: string | null): boolean;
}

export const DEFAULT_INTERVAL = 4;
export const MAX_ENTRIES = 80;
const MAX_AUTO = 40, MAX_TEXT = 240, MAX_TURNS_PER_JOB = 12, JOB_CHARS = 24_000;
/** Longest wait, in new turns, between automatic retries of a failing update. */
const MAX_RETRY_WAIT = 64;
/** Turns to wait after the `failures`-th failure in a row: none after the first, then `interval`, doubling. */
export const retryWait = (failures: number, interval: number): number =>
  failures < 2 ? 0 : Math.min(MAX_RETRY_WAIT, interval * 2 ** Math.min(failures - 2, 4));
const SESSION_ID = /^[0-9a-f]{32}$/;
const isObject = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const oneLine = (value: unknown, max: number): string => typeof value === "string"
  ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
const whole = (value: unknown): number => Math.max(0, Math.trunc(Number(value) || 0));
export const clampInterval = (value: unknown): number => Math.max(2, Math.min(20, Math.trunc(Number(value) || DEFAULT_INTERVAL)));
const LABELS: Readonly<Record<"zh" | "en", Record<MemoryKind, string>>> = {
  zh: { event: "事件", relation: "关系", promise: "约定", item: "物品", fact: "事实" },
  en: { event: "event", relation: "relationship", promise: "promise", item: "item", fact: "fact" },
};

function normalizeEntry(raw: unknown, fallback: "auto" | "user", maxTurn = Number.MAX_SAFE_INTEGER): MemoryEntry | null {
  if (!isObject(raw)) return null;
  const text = oneLine(raw.text, MAX_TEXT);
  if (!text) return null;
  const kind = (MEMORY_KINDS as readonly string[]).includes(String(raw.kind)) ? raw.kind as MemoryKind : "fact";
  const source = raw.source === "user" || raw.source === "auto" ? raw.source : fallback;
  const id = typeof raw.id === "string" && /^mem_[0-9a-f]{12}$/.test(raw.id) ? raw.id : newId("mem");
  return { id, kind, text, turn: Math.min(maxTurn, whole(raw.turn)), source };
}

export function emptyMemory(sessionId: string): StoryMemory {
  return { id: sessionId, title: "story memory", mode: "auto", interval: DEFAULT_INTERVAL, entries: [], turnHashes: [], coveredTurns: 0, updatedAt: null, lastError: null, failures: 0, retryAt: 0 };
}

export function normalizeMemory(raw: unknown, sessionId: string): StoryMemory {
  const memory = emptyMemory(sessionId);
  if (!isObject(raw)) return memory;
  const turnHashes = Array.isArray(raw.turnHashes) ? raw.turnHashes.filter((hash): hash is string => typeof hash === "string" && /^[0-9a-f]{8}$/.test(hash)).slice(0, 10_000) : [];
  return {
    ...memory, turnHashes, coveredTurns: turnHashes.length,
    mode: (MEMORY_MODES as readonly string[]).includes(String(raw.mode)) ? raw.mode as MemoryMode : "auto",
    interval: clampInterval(raw.interval),
    entries: (Array.isArray(raw.entries) ? raw.entries : []).map(entry => normalizeEntry(entry, "user")).filter((entry): entry is MemoryEntry => entry !== null).slice(0, MAX_ENTRIES),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt.slice(0, 40) : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError.slice(0, 300) : null,
    failures: Math.min(99, whole(raw.failures)),
    retryAt: Math.min(100_000, whole(raw.retryAt)),
  };
}

const readMemory = (store: TavernStore, sessionId: string): StoryMemory | null => {
  const raw = SESSION_ID.test(sessionId) ? store.get<Row>("memories", sessionId) : null;
  return raw ? normalizeMemory(raw, sessionId) : null;
};

export function memoryFor(store: TavernStore, sessionId: string, forkParent?: unknown): { memory: StoryMemory; stored: boolean } {
  const own = readMemory(store, sessionId);
  if (own) return { memory: own, stored: true };
  if (isObject(forkParent) && typeof forkParent.sourceId === "string") {
    const source = readMemory(store, forkParent.sourceId), turn = whole(forkParent.turn);
    if (source) {
      const turnHashes = source.turnHashes.slice(0, turn);
      return { stored: false, memory: { ...source, id: sessionId, turnHashes, coveredTurns: turnHashes.length, lastError: null, failures: 0, retryAt: 0,
        entries: source.entries.filter(entry => entry.source === "user" || entry.turn <= turn).map(entry => ({ ...entry })) } };
    }
  }
  return { memory: emptyMemory(sessionId), stored: false };
}

export function saveMemory(store: TavernStore, memory: StoryMemory): void {
  store.put("memories", { ...memory, coveredTurns: memory.turnHashes.length });
}

export const publicMemory = (memory: StoryMemory) => {
  const { turnHashes: _hashes, failures: _failures, retryAt: _retryAt, ...shown } = memory;
  return { ...shown, coveredTurns: memory.turnHashes.length };
};

export function editMemory(current: StoryMemory, body: Row): StoryMemory {
  const next: StoryMemory = { ...current, entries: [...current.entries] };
  if ((MEMORY_MODES as readonly string[]).includes(String(body.mode))) next.mode = body.mode as MemoryMode;
  if (body.interval !== undefined) next.interval = clampInterval(body.interval);
  if (Array.isArray(body.entries)) next.entries = body.entries.map(entry => normalizeEntry(entry, "user")).filter((entry): entry is MemoryEntry => entry !== null).slice(0, MAX_ENTRIES);
  if (body.rebuild === true) {
    next.entries = next.entries.filter(entry => entry.source === "user");
    next.turnHashes = []; next.lastError = null; next.failures = 0; next.retryAt = 0;
  }
  next.coveredTurns = next.turnHashes.length;
  return next;
}

export function storyTurns(messages: readonly { role: string; content: string }[]): StoryTurn[] {
  const turns: StoryTurn[] = [];
  for (const message of messages) {
    if (message.role === "user") turns.push({ turn: turns.length + 1, user: message.content, reply: "" });
    else if (message.role === "assistant" && turns.length) {
      const last = turns.at(-1)!;
      last.reply = last.reply ? `${last.reply}\n\n${message.content}` : message.content;
    }
  }
  return turns;
}
const turnHash = (turn: StoryTurn): string => createHash("sha1").update(`${turn.user}\u0000${turn.reply}`).digest("hex").slice(0, 8);

export function memorySection(memory: StoryMemory, currentTurn: number, chinese: boolean): { title: string; text: string } | null {
  if (memory.mode === "off") return null;
  const kept = memory.entries.filter(entry => entry.source === "user" || entry.turn < currentTurn).sort((a, b) => a.turn - b.turn);
  if (!kept.length) return null;
  const labels = LABELS[chinese ? "zh" : "en"];
  const lines = kept.map(entry => `- [${labels[entry.kind]}${entry.turn ? chinese ? ` · 第${entry.turn}轮` : `, turn ${entry.turn}` : ""}] ${entry.text}`);
  return chinese
    ? { title: "故事记忆", text: `这个故事到目前为止已经确立的事，按时间先后（与最近的对话不一致时，以最近的对话为准）：\n${lines.join("\n")}` }
    : { title: "Story memory", text: `What this story has established so far, oldest first (where the recent chat differs, the recent chat wins):\n${lines.join("\n")}` };
}

/** Strip status-bar blocks, reply options, and inventory JSON so story memory summarizes actual prose events. */
export const cleanStoryReplyForMemory = (text: string): string => text
  .replace(/<StatusBlocks\b[^>]*>[\s\S]*?<\/StatusBlocks>/giu, "")
  .replace(/<details>\s*<summary>[^<]*(?:查看状态栏|状态栏|Status panel)[\s\S]*?<\/details>/giu, "")
  .replace(/<Suggestions\b[^>]*>[\s\S]*?<\/Suggestions>/giu, "")
  .replace(/```(?:json)?[\s\S]*?"inventory"\s*:[\s\S]*?```/giu, "")
  .replace(/\n#{1,6}\s*(?:可选回复|Reply options|查看状态栏|状态栏)[\s\S]*$/iu, "")
  .trim();

const cut = (text: string, max: number): string => text.length > max ? `${text.slice(0, max)}…` : text;

export function parseMemoryReply(text: string, maxTurn: number): Omit<MemoryEntry, "id" | "source">[] | null {
  const body = text.replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1>/giu, "").replace(/```(?:json)?/giu, "").trim();
  let list: unknown[] | null = null;
  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const start = body.indexOf(open), end = body.lastIndexOf(close);
    if (start < 0 || end <= start) continue;
    try {
      const value: unknown = JSON.parse(body.slice(start, end + 1));
      list = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.entries) ? value.entries : null;
    } catch { /* try the other shape */ }
    if (list) break;
  }
  if (!list) return null;
  const seen = new Set<string>(), out: Omit<MemoryEntry, "id" | "source">[] = [];
  for (const raw of list) {
    const entry = normalizeEntry(raw, "auto", maxTurn);
    if (!entry || seen.has(entry.text)) continue;
    seen.add(entry.text);
    out.push({ kind: entry.kind, text: entry.text, turn: entry.turn });
    if (out.length >= MAX_AUTO) break;
  }
  return out;
}

const INSTRUCTIONS = `You keep the long-term memory of an ongoing roleplay story. You get the memory so far and the newest turns of the story. Reply with the complete, updated memory as JSON and nothing else.

Keep only what later scenes need: key events and decisions; how relationships stand and how they changed; promises, debts, secrets and plans; important items, armor/clothing condition and who holds them; cumulative injuries and other lasting changes; facts about people and places the story has established; where and when the story now is. Merge duplicates, rewrite an entry when it changed, and drop what no longer matters. Each entry is one short, concrete sentence that names who and what.

Format: {"entries":[{"kind":"event","text":"...","turn":3}]}
kind is one of event, relation, promise, item, fact. turn is the story turn the entry comes from. At most 30 entries, oldest first. Write the entries in the story's language.`;

export interface MemoryJobInput {
  sessionId: string; forkParent?: unknown; character: string; user: string; chinese: boolean; opening: string;
  messages: readonly { role: string; content: string }[]; now?: () => string;
}

export function memoryJob(store: TavernStore, input: MemoryJobInput): MemoryJob | null {
  const now = input.now ?? (() => new Date().toISOString());
  const { memory } = memoryFor(store, input.sessionId, input.forkParent);
  if (memory.mode !== "auto") return null;
  const turns = storyTurns(input.messages);
  const completed = turns.length && !turns.at(-1)!.reply.trim() ? turns.slice(0, -1) : turns;
  const hashes = completed.map(turnHash);
  let same = 0;
  while (same < memory.turnHashes.length && same < hashes.length && memory.turnHashes[same] === hashes[same]) same += 1;
  const keep = (entry: MemoryEntry): boolean => entry.source === "user" || entry.turn <= same;
  if (same < memory.turnHashes.length) {
    // Turns it had read changed: forget what came from them; the next update reads them again.
    saveMemory(store, { ...memory, entries: memory.entries.filter(keep), turnHashes: hashes.slice(0, same), lastError: null, failures: 0, retryAt: 0 });
  } else if (memory.retryAt > 0 && hashes.length < memory.retryAt) return null; // backing off after repeated failures
  if (hashes.length - same < memory.interval) return null;

  const batch: StoryTurn[] = [];
  let chars = 0;
  for (const turn of completed.slice(same)) {
    const cleanReply = cleanStoryReplyForMemory(turn.reply);
    const size = Math.min(turn.user.length, 800) + Math.min(cleanReply.length, 2400);
    if (batch.length && (batch.length >= MAX_TURNS_PER_JOB || chars + size > JOB_CHARS)) break;
    batch.push({ turn: turn.turn, user: turn.user, reply: cleanReply }); chars += size;
  }
  const through = same + batch.length;
  const labels = LABELS.en;
  const known = memory.entries.filter(keep).sort((a, b) => a.turn - b.turn);
  const auto = known.filter(entry => entry.source === "auto"), notes = known.filter(entry => entry.source === "user");
  const lines = [`Story: ${input.character} and ${input.user} (the user plays ${input.user}).`];
  if (notes.length) lines.push("", "Notes the user wrote (kept as they are; do not repeat them):", ...notes.map(entry => `- ${entry.text}`));
  lines.push("", `Memory so far (through turn ${same}):`, ...(auto.length ? auto.map(entry => `- [${labels[entry.kind]}, turn ${entry.turn}] ${entry.text}`) : ["(empty)"]));
  if (same === 0 && input.opening.trim()) lines.push("", "Opening scene (turn 0):", cut(cleanStoryReplyForMemory(input.opening), 1500));
  lines.push("", `New turns ${same + 1}-${through}:`);
  for (const turn of batch) lines.push("", `[Turn ${turn.turn}]`, `${input.user}: ${cut(turn.user.trim(), 800)}`, `${input.character}: ${cut(turn.reply, 2400)}`);
  const system = input.chinese ? `${INSTRUCTIONS}\n\n故事是中文的：每一条都用中文写，不超过 60 个字。` : INSTRUCTIONS;

  return {
    prompt: [{ role: "system", content: system }, { role: "user", content: lines.join("\n") }],
    maxOutputTokens: 6000,
    reasoningEffort: "none",
    apply(text) {
      const latest = memoryFor(store, input.sessionId, input.forkParent).memory;
      if (latest.mode !== "auto" || latest.turnHashes.join() !== hashes.slice(0, same).join()) return false;
      const parsed = text === null ? null : parseMemoryReply(text, through);
      if (!parsed) {
        // Never advance `turnHashes` on failure, so no story turn is skipped; back off instead of asking after every reply.
        const failures = Math.min(99, latest.failures + 1), wait = retryWait(failures, latest.interval);
        saveMemory(store, {
          ...latest, failures, retryAt: wait ? hashes.length + wait : 0,
          lastError: text === null ? "model_request_failed" : "unusable_reply",
        });
        return false;
      }
      const userEntries = latest.entries.filter(entry => entry.source === "user");
      const autoEntries: MemoryEntry[] = parsed.map(entry => ({ ...entry, id: newId("mem"), source: "auto" }));
      saveMemory(store, { ...latest, entries: [...autoEntries, ...userEntries].slice(0, MAX_ENTRIES), turnHashes: hashes.slice(0, through), updatedAt: now(), lastError: null, failures: 0, retryAt: 0 });
      return hashes.length - through >= latest.interval;
    },
  };
}
