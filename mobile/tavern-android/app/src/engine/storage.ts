import { editedCharacter, editedWorldBook, parseCharacter, parseWorldBook } from "./cards.ts";
import { normalizeMemory } from "./memory.ts";
import { defaultPreset, normalizePersona, normalizePreset, normalizeSettings } from "./presets.ts";
import type {
  Character,
  ChatMessage,
  GatewayConfig,
  LocalBackupBundle,
  Persona,
  Playthrough,
  PlaythroughMessagesRecord,
  Preset,
  SeedBundlePayload,
  StoryMemory,
  TavernSettings,
  WorldBook,
} from "./types.ts";

const DB_NAME = "xueness_tavern_local_v1";
const DB_VERSION = 1;
const STORES = ["characters", "worldbooks", "presets", "personas", "playthroughs", "conversations", "memories", "meta"] as const;

export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  mode: "auto",
  // Empty until the user pairs: a made-up default address would send probes to whatever device has it.
  lanUrl: "",
  tailscaleUrl: "",
  accessKey: "",
  defaultModel: "",
  cachedModels: [],
};

export interface LibraryState {
  characters: Character[];
  worldbooks: WorldBook[];
  presets: Preset[];
  personas: Persona[];
  playthroughs: Playthrough[];
  conversations: Record<string, ChatMessage[]>;
  memories: Record<string, StoryMemory>;
  settings: TavernSettings;
  gateway: GatewayConfig;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const keyPath =
            name === "conversations" ? "playthroughId" : "id";
          db.createObjectStore(name, { keyPath });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB 打开失败"));
  });
  return dbPromise;
}

async function getAllFromStore<T>(storeName: (typeof STORES)[number]): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putInStore(storeName: (typeof STORES)[number], value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteFromStore(storeName: (typeof STORES)[number], key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadLibraryState(): Promise<LibraryState> {
  const [characters, worldbooks, rawPresets, personas, playthroughs, rawConvos, rawMems, metaRows] = await Promise.all([
    getAllFromStore<Character>("characters"),
    getAllFromStore<WorldBook>("worldbooks"),
    getAllFromStore<Preset>("presets"),
    getAllFromStore<Persona>("personas"),
    getAllFromStore<Playthrough>("playthroughs"),
    getAllFromStore<PlaythroughMessagesRecord>("conversations"),
    getAllFromStore<StoryMemory>("memories"),
    getAllFromStore<{ id: string; value: unknown }>("meta"),
  ]);

  const metaMap = new Map(metaRows.map((r) => [r.id, r.value]));
  const settings = normalizeSettings(metaMap.get("settings") || {});
  const rawGw = (metaMap.get("gateway") as Partial<GatewayConfig> | undefined) || {};
  const gateway: GatewayConfig = {
    mode: rawGw.mode === "lan" || rawGw.mode === "tailscale" ? rawGw.mode : "auto",
    lanUrl: typeof rawGw.lanUrl === "string" ? rawGw.lanUrl : DEFAULT_GATEWAY_CONFIG.lanUrl,
    tailscaleUrl: typeof rawGw.tailscaleUrl === "string" ? rawGw.tailscaleUrl : "",
    accessKey: typeof rawGw.accessKey === "string" ? rawGw.accessKey : "",
    defaultModel: typeof rawGw.defaultModel === "string" ? rawGw.defaultModel : "",
    cachedModels: Array.isArray(rawGw.cachedModels) ? rawGw.cachedModels : [],
    ...(typeof rawGw.lastCheckedAt === "string" ? { lastCheckedAt: rawGw.lastCheckedAt } : {}),
  };

  const conversations: Record<string, ChatMessage[]> = {};
  for (const row of rawConvos) {
    conversations[row.playthroughId] = Array.isArray(row.messages) ? row.messages : [];
  }
  const memories: Record<string, StoryMemory> = {};
  for (const m of rawMems) {
    memories[m.id] = normalizeMemory(m, m.id);
  }

  return {
    characters: characters.sort((a, b) => (b.updatedAt || b.importedAt).localeCompare(a.updatedAt || a.importedAt)),
    worldbooks: worldbooks.sort((a, b) => (b.updatedAt || b.importedAt).localeCompare(a.updatedAt || a.importedAt)),
    presets: [defaultPreset(), ...rawPresets.filter((p) => p.id !== "default")],
    personas,
    playthroughs: playthroughs.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt)),
    conversations,
    memories,
    settings,
    gateway,
  };
}

export const dbPutCharacter = (item: Character) => putInStore("characters", item);
export const dbDeleteCharacter = (id: string) => deleteFromStore("characters", id);
export const dbPutWorldBook = (item: WorldBook) => putInStore("worldbooks", item);
export const dbDeleteWorldBook = (id: string) => deleteFromStore("worldbooks", id);
export const dbPutPreset = (item: Preset) => (item.id === "default" ? Promise.resolve() : putInStore("presets", item));
export const dbDeletePreset = (id: string) => (id === "default" ? Promise.resolve() : deleteFromStore("presets", id));
export const dbPutPersona = (item: Persona) => putInStore("personas", item);
export const dbDeletePersona = (id: string) => deleteFromStore("personas", id);
export const dbPutPlaythrough = (item: Playthrough) => putInStore("playthroughs", item);
export const dbDeletePlaythrough = async (id: string) => {
  await Promise.all([
    deleteFromStore("playthroughs", id),
    deleteFromStore("conversations", id),
    deleteFromStore("memories", id),
  ]);
};
export const dbPutMessages = (playthroughId: string, messages: ChatMessage[]) =>
  putInStore("conversations", { playthroughId, messages });
export const dbPutMemory = (memory: StoryMemory) => putInStore("memories", memory);
export const dbSaveSettings = (settings: TavernSettings) => putInStore("meta", { id: "settings", value: settings });
export const dbSaveGateway = (gateway: GatewayConfig) => putInStore("meta", { id: "gateway", value: gateway });

export async function importSeedBundleToLocal(bundle: SeedBundlePayload): Promise<{
  characters: number;
  worldbooks: number;
  presets: number;
  personas: number;
}> {
  const now = new Date().toISOString();
  let cCount = 0;
  let wCount = 0;
  let pCount = 0;
  let uCount = 0;

  for (const raw of bundle.characters || []) {
    try {
      const char = parseCharacter(raw, "pc-seed.json", now);
      await dbPutCharacter(char);
      cCount += 1;
    } catch { /* skip invalid */ }
  }
  for (const raw of bundle.worldbooks || []) {
    try {
      const wb = parseWorldBook(raw, "pc-seed-wb.json", now);
      await dbPutWorldBook(wb);
      wCount += 1;
    } catch { /* skip invalid */ }
  }
  for (const raw of bundle.presets || []) {
    try {
      const r = raw as Record<string, unknown>;
      if (r?.id === "default") continue;
      const preset = normalizePreset(r, now, typeof r?.id === "string" ? r.id : undefined);
      await dbPutPreset(preset);
      pCount += 1;
    } catch { /* skip invalid */ }
  }
  for (const raw of bundle.personas || []) {
    try {
      const persona = normalizePersona(raw, now);
      await dbPutPersona(persona);
      uCount += 1;
    } catch { /* skip invalid */ }
  }

  return { characters: cCount, worldbooks: wCount, presets: pCount, personas: uCount };
}

export async function exportLocalBackup(): Promise<LocalBackupBundle> {
  const state = await loadLibraryState();
  return {
    format: "xueness-tavern-android-backup-v1",
    exportedAt: new Date().toISOString(),
    characters: state.characters,
    worldbooks: state.worldbooks,
    presets: state.presets.filter((p) => !p.builtin && p.id !== "default"),
    personas: state.personas,
    playthroughs: state.playthroughs,
    conversations: Object.entries(state.conversations).map(([playthroughId, messages]) => ({ playthroughId, messages })),
    memories: Object.values(state.memories),
    settings: state.settings,
  };
}

/* ---- Restoring a backup file: every record goes through the same bounds as an edit or an import. ---- */

type Raw = Record<string, unknown>;
const MAX_BACKUP_RECORDS = 2000, MAX_MESSAGES = 5000, MAX_MESSAGE_CHARS = 200_000;
const SAFE_ID = /^[A-Za-z0-9._-]{1,120}$/;
const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const safeId = (value: unknown): string | null => (typeof value === "string" && SAFE_ID.test(value) ? value : null);
const stamp = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value)) ? value : fallback;
const records = (value: unknown, max = MAX_BACKUP_RECORDS): Raw[] => (Array.isArray(value) ? value.filter(isRaw).slice(0, max) : []);
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

function restoreCharacter(raw: Raw, now: string): Character | null {
  const id = safeId(raw.id);
  if (!id || typeof raw.name !== "string" || !raw.name.trim()) return null;
  try {
    // A bounded empty character with this id, then the backup's fields applied as an edit.
    const base: Character = { ...editedCharacter({ name: "placeholder" }, now), id, importedAt: stamp(raw.importedAt, now),
      fileName: typeof raw.fileName === "string" ? raw.fileName.slice(0, 200) : "", spec: typeof raw.spec === "string" ? raw.spec.slice(0, 40) : "chara_card_v2" };
    const restored = editedCharacter(raw, now, base);
    restored.updatedAt = stamp(raw.updatedAt, now);
    return restored;
  } catch {
    return null;
  }
}

function restoreWorldBook(raw: Raw, now: string): WorldBook | null {
  const id = safeId(raw.id);
  if (!id) return null;
  try {
    const base: WorldBook = { id, name: "", description: "", entries: [], importedAt: stamp(raw.importedAt, now),
      fileName: typeof raw.fileName === "string" ? raw.fileName.slice(0, 200) : "" };
    const restored = editedWorldBook(raw, now, base);
    restored.updatedAt = stamp(raw.updatedAt, now);
    return restored;
  } catch {
    return null;
  }
}

function restorePlaythrough(raw: Raw, now: string): Playthrough | null {
  const id = safeId(raw.id), characterId = safeId(raw.characterId);
  if (!id || !characterId) return null;
  const effort = raw.reasoningEffort;
  return {
    id, characterId,
    title: typeof raw.title === "string" ? raw.title.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 120) : "",
    greeting: Math.max(0, Math.min(31, Math.trunc(Number(raw.greeting) || 0))),
    presetId: safeId(raw.presetId) ?? "default",
    personaId: safeId(raw.personaId),
    worldbooks: Array.isArray(raw.worldbooks) ? [...new Set(raw.worldbooks.map(safeId).filter((item): item is string => !!item))].slice(0, 64) : [],
    createdAt: stamp(raw.createdAt, now),
    lastUsedAt: stamp(raw.lastUsedAt, now),
    ...(typeof raw.modelId === "string" && raw.modelId.length <= 200 ? { modelId: raw.modelId } : {}),
    ...(typeof effort === "string" && ["none", "minimal", "low", "medium", "high"].includes(effort) ? { reasoningEffort: effort as Playthrough["reasoningEffort"] } : {}),
  };
}

function restoreMessage(raw: Raw, now: string): ChatMessage | null {
  const id = safeId(raw.id);
  if (!id || (raw.role !== "user" && raw.role !== "assistant") || typeof raw.content !== "string") return null;
  const usage = isRaw(raw.usage) ? raw.usage : null;
  return {
    id, role: raw.role, content: raw.content.slice(0, MAX_MESSAGE_CHARS),
    ...(typeof raw.reasoning === "string" ? { reasoning: raw.reasoning.slice(0, MAX_MESSAGE_CHARS) } : {}),
    createdAt: stamp(raw.createdAt, now),
    ...(finite(raw.elapsedMs) !== undefined ? { elapsedMs: finite(raw.elapsedMs) } : {}),
    ...(usage ? { usage: {
      prompt_tokens: finite(usage.prompt_tokens), completion_tokens: finite(usage.completion_tokens), total_tokens: finite(usage.total_tokens),
      cached_tokens: finite(usage.cached_tokens), reasoning_tokens: finite(usage.reasoning_tokens) } } : {}),
    ...(raw.interrupted === true ? { interrupted: true } : {}),
  };
}

/**
 * Restore a backup file made by `exportLocalBackup`. The file is untrusted input: each record is rebuilt through
 * the same parsers and bounds as an edit or import, and anything that does not fit is skipped and counted.
 */
export async function importLocalBackup(bundle: LocalBackupBundle): Promise<{ restored: number; skipped: number }> {
  if (!isRaw(bundle) || bundle.format !== "xueness-tavern-android-backup-v1") {
    throw new Error("备份文件格式不正确");
  }
  const now = new Date().toISOString();
  const raw = bundle as unknown as Raw;
  let restored = 0, skipped = 0;
  const put = async <T>(value: T | null, write: (item: T) => Promise<unknown>) => {
    if (value === null) { skipped += 1; return; }
    await write(value);
    restored += 1;
  };
  for (const c of records(raw.characters)) await put(restoreCharacter(c, now), dbPutCharacter);
  for (const w of records(raw.worldbooks)) await put(restoreWorldBook(w, now), dbPutWorldBook);
  for (const p of records(raw.presets)) {
    if (p.id === "default") continue;
    let preset: Preset | null = null;
    try { preset = safeId(p.id) ? normalizePreset(p, now, p.id as string) : null; } catch { preset = null; }
    await put(preset, dbPutPreset);
  }
  for (const u of records(raw.personas)) {
    let persona: Persona | null = null;
    try { persona = normalizePersona(u, now); } catch { persona = null; }
    await put(persona, dbPutPersona);
  }
  for (const pt of records(raw.playthroughs)) await put(restorePlaythrough(pt, now), dbPutPlaythrough);
  for (const cv of records(raw.conversations)) {
    const playthroughId = safeId(cv.playthroughId);
    const messages = playthroughId ? records(cv.messages, MAX_MESSAGES).map((m) => restoreMessage(m, now)).filter((m): m is ChatMessage => m !== null) : null;
    await put(playthroughId && messages ? { playthroughId, messages } : null, (rec) => dbPutMessages(rec.playthroughId, rec.messages));
  }
  for (const m of records(raw.memories)) {
    const id = safeId(m.id);
    await put(id ? normalizeMemory(m, id) : null, dbPutMemory);
  }
  if (isRaw(raw.settings)) await dbSaveSettings(normalizeSettings(raw.settings));
  return { restored, skipped };
}
