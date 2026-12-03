/**
 * Prompt presets, user personas, Tavern settings and playthroughs (Tavern v2.5).
 *
 * Updates DEFAULT_WORLD_INFO (`budgetChars: 16000`, `scanDepth: 3`) and adds `structuredThinking`
 * and `epistemicFog` switches matching long-session best practices.
 */
import { randomBytes } from "node:crypto";

type Row = Record<string, unknown>;
const isObject = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string => typeof value === "string" ? value.replace(/\r\n/g, "\n").replace(/\u0000/g, "").slice(0, max) : "";
const line = (value: unknown, max: number): string => text(value, max).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const int = (value: unknown, low: number, high: number, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(low, Math.min(high, Math.round(number))) : fallback;
};
const bool = (value: unknown, fallback: boolean): boolean => typeof value === "boolean" ? value : fallback;
export const newId = (prefix: string): string => `${prefix}_${randomBytes(6).toString("hex")}`;
export const isPresetId = (value: unknown): value is string => typeof value === "string" && /^(?:default|p_[0-9a-f]{12})$/.test(value);
export const normalizePresetIds = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter(isPresetId))].slice(0, 16) : [];

export const SECTION_IDS = ["main", "persona", "description", "personality", "scenario", "worldBefore", "examples", "worldAfter"] as const;
export type SectionId = typeof SECTION_IDS[number];
export const REASONING_EFFORT_IDS = ["none", "minimal", "low", "medium", "high"] as const;
export type RoleplayReasoningEffort = typeof REASONING_EFFORT_IDS[number];
export interface PresetSampling {
  temperature?: number | null;
  topP?: number | null;
  maxOutputTokens?: number | null;
  reasoningEffort?: RoleplayReasoningEffort | null;
}
export interface PromptSection { id: SectionId; enabled: boolean }
export interface WorldInfoSettings {
  scanDepth: number;
  budgetChars: number;
  recursive: boolean;
  maxRecursion: number;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  includeCharacterBook: boolean;
}
export interface Preset {
  id: string; name: string; builtin?: boolean;
  mainPrompt: string;
  sections: PromptSection[];
  preferCardSystemPrompt: boolean;
  postHistory: string;
  preferCardPostHistory: boolean;
  authorNote: { text: string; depth: number };
  worldInfo: WorldInfoSettings;
  sampling?: PresetSampling;
  greetingInHistory: boolean;
  noTools: boolean;
  sceneState: boolean;
  suggestions: boolean;
  continuity: boolean;
  /** Tavern 2.5: concise bounded 5-step reasoning discipline to avoid thinking loops/timeouts. */
  structuredThinking?: boolean;
  /** Tavern 2.5: prevent distant NPCs from magically gaining cross-theater omniscient knowledge. */
  epistemicFog?: boolean;
  updatedAt: string;
}
export interface Persona {
  id: string; name: string; description: string; updatedAt: string;
  avatar?: string; characterIds?: string[];
}
export interface TavernSettings {
  activePresetId: string;
  activePresetIds: string[];
  activePersonaId: string | null;
  globalWorldbooks: string[];
  defaultModelId?: string;
}
export interface Playthrough {
  id: string; title: string; characterId: string; greeting: number; presetId: string; presetIds?: string[]; personaId: string | null;
  worldbooks: string[]; sessionId: string | null; createdAt: string; lastUsedAt: string;
  modelId?: string;
}

export function playthroughPresetIds(playthrough: Pick<Playthrough, "presetId" | "presetIds">): string[] {
  if (Array.isArray(playthrough.presetIds)) return normalizePresetIds(playthrough.presetIds);
  return isPresetId(playthrough.presetId) ? [playthrough.presetId] : ["default"];
}

function joinUnique(parts: readonly string[], max: number): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.join("\n\n").slice(0, max);
}

/** Merge zero, one, or multiple presets in stacking order (`#1 -> #n`) into one resolved Preset. */
export function composePresets(presets: readonly Preset[]): Preset {
  if (presets.length === 0) return defaultPreset();
  if (presets.length === 1) return presets[0]!;
  const first = presets[0]!;
  const orderedIds: SectionId[] = [];
  for (const s of first.sections) if (!orderedIds.includes(s.id)) orderedIds.push(s.id);
  for (const id of SECTION_IDS) if (!orderedIds.includes(id)) orderedIds.push(id);
  const sections: PromptSection[] = orderedIds.map(id => ({
    id,
    enabled: presets.some(p => p.sections.find(s => s.id === id)?.enabled === true),
  }));
  let noteDepth = first.authorNote.depth;
  for (const p of presets) if (p.authorNote.text.trim()) noteDepth = p.authorNote.depth;
  const sampling: PresetSampling = {};
  for (const p of presets) {
    if (!p.sampling) continue;
    if (p.sampling.temperature !== null && p.sampling.temperature !== undefined) sampling.temperature = p.sampling.temperature;
    if (p.sampling.topP !== null && p.sampling.topP !== undefined) sampling.topP = p.sampling.topP;
    if (p.sampling.maxOutputTokens !== null && p.sampling.maxOutputTokens !== undefined) sampling.maxOutputTokens = p.sampling.maxOutputTokens;
    if (p.sampling.reasoningEffort !== null && p.sampling.reasoningEffort !== undefined) sampling.reasoningEffort = p.sampling.reasoningEffort;
  }
  const everyOn = (pick: (p: Preset) => boolean | undefined): boolean => presets.every(p => pick(p) !== false);
  const updatedAt = presets.reduce((latest, item) => (item.updatedAt > latest ? item.updatedAt : latest), first.updatedAt);
  return {
    id: first.id,
    name: presets.map(p => p.name).join(" + "),
    mainPrompt: joinUnique(presets.map(p => p.mainPrompt), 40_000),
    sections,
    preferCardSystemPrompt: everyOn(p => p.preferCardSystemPrompt),
    postHistory: joinUnique(presets.map(p => p.postHistory), 16_000),
    preferCardPostHistory: everyOn(p => p.preferCardPostHistory),
    authorNote: {
      text: joinUnique(presets.map(p => p.authorNote.text), 8_000),
      depth: noteDepth,
    },
    worldInfo: {
      scanDepth: Math.max(...presets.map(p => p.worldInfo.scanDepth)),
      budgetChars: Math.max(...presets.map(p => p.worldInfo.budgetChars)),
      recursive: presets.some(p => p.worldInfo.recursive),
      maxRecursion: Math.max(...presets.map(p => p.worldInfo.maxRecursion)),
      caseSensitive: presets.some(p => p.worldInfo.caseSensitive),
      matchWholeWords: presets.some(p => p.worldInfo.matchWholeWords),
      includeCharacterBook: presets.some(p => p.worldInfo.includeCharacterBook),
    },
    ...(Object.keys(sampling).length > 0 ? { sampling } : {}),
    greetingInHistory: everyOn(p => p.greetingInHistory),
    noTools: everyOn(p => p.noTools),
    sceneState: everyOn(p => p.sceneState),
    suggestions: everyOn(p => p.suggestions),
    continuity: everyOn(p => p.continuity),
    structuredThinking: everyOn(p => p.structuredThinking),
    epistemicFog: everyOn(p => p.epistemicFog),
    updatedAt,
  };
}

export const SECTION_TITLES: Readonly<Record<SectionId, string>> = {
  main: "Main prompt", persona: "Persona", description: "Character description", personality: "Personality", scenario: "Scenario",
  worldBefore: "World information (before)", examples: "Example dialogue", worldAfter: "World information (after)",
};
export const DEFAULT_MAIN_PROMPT = "Write {{char}}'s next reply in a fictional roleplay between {{char}} and {{user}}. Stay in character. Write only {{char}}'s words, actions and narration; never write {{user}}'s lines or decide what {{user}} does, but do narrate the immediate result of what {{user}} just did. Be vivid and specific, keep replies a natural length, and move the story forward.";
export const DEFAULT_WORLD_INFO: WorldInfoSettings = { scanDepth: 3, budgetChars: 16000, recursive: true, maxRecursion: 2, caseSensitive: false, matchWholeWords: false, includeCharacterBook: true };

export function defaultPreset(now = new Date(0).toISOString()): Preset {
  return {
    id: "default", name: "默认", builtin: true, mainPrompt: DEFAULT_MAIN_PROMPT,
    sections: SECTION_IDS.map(id => ({ id, enabled: true })), preferCardSystemPrompt: true,
    postHistory: "", preferCardPostHistory: true, authorNote: { text: "", depth: 4 },
    worldInfo: { ...DEFAULT_WORLD_INFO }, greetingInHistory: true, noTools: true,
    sceneState: true, suggestions: true, continuity: true,
    structuredThinking: true, epistemicFog: true,
    updatedAt: now,
  };
}

export function normalizeSampling(value: unknown): PresetSampling | undefined {
  if (!isObject(value)) return undefined;
  const out: PresetSampling = {};
  if (typeof value.temperature === "number" && Number.isFinite(value.temperature) && value.temperature >= 0 && value.temperature <= 2) {
    out.temperature = Math.round(value.temperature * 100) / 100;
  }
  if (typeof value.topP === "number" && Number.isFinite(value.topP) && value.topP > 0 && value.topP <= 1) {
    out.topP = Math.round(value.topP * 100) / 100;
  }
  if (typeof value.maxOutputTokens === "number" && Number.isFinite(value.maxOutputTokens) && value.maxOutputTokens >= 128 && value.maxOutputTokens <= 32768) {
    out.maxOutputTokens = Math.round(value.maxOutputTokens);
  }
  if (typeof value.reasoningEffort === "string" && REASONING_EFFORT_IDS.includes(value.reasoningEffort as RoleplayReasoningEffort)) {
    out.reasoningEffort = value.reasoningEffort as RoleplayReasoningEffort;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizePreset(value: unknown, now: string, id?: string): Preset {
  const raw = isObject(value) ? value : {};
  const base = defaultPreset(now);
  const seen = new Set<SectionId>(), sections: PromptSection[] = [];
  for (const item of Array.isArray(raw.sections) ? raw.sections : []) {
    if (!isObject(item) || !SECTION_IDS.includes(item.id as SectionId) || seen.has(item.id as SectionId)) continue;
    seen.add(item.id as SectionId); sections.push({ id: item.id as SectionId, enabled: item.enabled !== false });
  }
  for (const section of base.sections) if (!seen.has(section.id)) sections.push(section);
  const world = isObject(raw.worldInfo) ? raw.worldInfo : {};
  const note = isObject(raw.authorNote) ? raw.authorNote : {};
  const sampling = normalizeSampling(raw.sampling);
  return {
    id: id ?? (typeof raw.id === "string" && /^p_[0-9a-f]{12}$/.test(raw.id) ? raw.id : newId("p")),
    name: line(raw.name, 60) || "未命名预设", mainPrompt: text(raw.mainPrompt, 20_000), sections,
    preferCardSystemPrompt: bool(raw.preferCardSystemPrompt, true), postHistory: text(raw.postHistory, 8000),
    preferCardPostHistory: bool(raw.preferCardPostHistory, true),
    authorNote: { text: text(note.text, 4000), depth: int(note.depth, 0, 20, 4) },
    worldInfo: {
      scanDepth: int(world.scanDepth, 1, 50, DEFAULT_WORLD_INFO.scanDepth),
      budgetChars: int(world.budgetChars, 500, 40_000, DEFAULT_WORLD_INFO.budgetChars),
      recursive: bool(world.recursive, DEFAULT_WORLD_INFO.recursive),
      maxRecursion: int(world.maxRecursion, 1, 5, DEFAULT_WORLD_INFO.maxRecursion),
      caseSensitive: bool(world.caseSensitive, false),
      matchWholeWords: bool(world.matchWholeWords, false),
      includeCharacterBook: bool(world.includeCharacterBook, true),
    },
    ...(sampling ? { sampling } : {}),
    greetingInHistory: bool(raw.greetingInHistory, true), noTools: bool(raw.noTools, true),
    sceneState: bool(raw.sceneState, true), suggestions: bool(raw.suggestions, true), continuity: bool(raw.continuity, true),
    structuredThinking: bool(raw.structuredThinking, true), epistemicFog: bool(raw.epistemicFog, true),
    updatedAt: now,
  };
}

const IDENTIFIERS: Readonly<Record<string, SectionId>> = {
  main: "main", personaDescription: "persona", charDescription: "description", charPersonality: "personality", scenario: "scenario",
  worldInfoBefore: "worldBefore", dialogueExamples: "examples", worldInfoAfter: "worldAfter",
};

export function importSillyTavernPreset(source: unknown, name: unknown, now: string): { preset: Preset; ignored: string[] } {
  let document: unknown;
  if (typeof source !== "string" || source.length > 1024 * 1024) throw new Error("the preset must be JSON text of at most 1 MB");
  try { document = JSON.parse(source.replace(/^\uFEFF/, "")); } catch { throw new Error("the preset is not valid JSON"); }
  if (!isObject(document) || !Array.isArray(document.prompts)) throw new Error("this is not a SillyTavern chat-completion preset (no prompts)");
  const prompts = new Map<string, Row>();
  for (const item of document.prompts) if (isObject(item) && typeof item.identifier === "string") prompts.set(item.identifier, item);
  const orders = Array.isArray(document.prompt_order) ? document.prompt_order.filter(isObject) : [];
  const chosen = orders.find(item => item.character_id === 100001) ?? orders.at(-1);
  const order: { identifier: string; enabled: boolean }[] = (Array.isArray(chosen?.order) ? chosen.order : [...prompts.keys()].map(identifier => ({ identifier, enabled: true })))
    .filter(isObject).filter((item: Row) => typeof item.identifier === "string").map((item: Row) => ({ identifier: item.identifier as string, enabled: item.enabled !== false }));
  const sections: PromptSection[] = [], before: string[] = [], after: string[] = [];
  let afterHistory = false, main = "";
  for (const { identifier, enabled } of order) {
    if (identifier === "chatHistory") { afterHistory = true; continue; }
    const prompt = prompts.get(identifier), content = text(prompt?.content, 20_000).trim();
    const section = IDENTIFIERS[identifier];
    if (section) {
      sections.push({ id: section, enabled });
      if (section === "main" && content) main = content;
      continue;
    }
    if (!enabled || !content) continue;
    if (identifier === "jailbreak" || afterHistory) after.push(content); else before.push(content);
  }
  if (Array.isArray(chosen?.order)) for (const id of SECTION_IDS) if (!sections.some(section => section.id === id)) sections.push({ id, enabled: false });
  const sampling = normalizeSampling({
    temperature: document.temperature,
    topP: document.top_p,
    maxOutputTokens: document.openai_max_tokens,
    reasoningEffort: document.reasoning_effort,
  });
  const ignored = [
    ...("temperature" in document && sampling?.temperature === undefined ? ["temperature"] : []),
    ...("top_p" in document && sampling?.topP === undefined ? ["top_p"] : []),
    ...["top_k", "frequency_penalty", "presence_penalty", "repetition_penalty", "openai_max_context"].filter(key => key in document),
    ...("openai_max_tokens" in document && sampling?.maxOutputTokens === undefined ? ["openai_max_tokens"] : []),
  ];
  const preset = normalizePreset({
    name: line(name, 60) || line(document.name, 60) || "导入的预设",
    mainPrompt: [main, ...before].filter(Boolean).join("\n\n") || DEFAULT_MAIN_PROMPT,
    sections,
    postHistory: after.join("\n\n"),
    preferCardSystemPrompt: true,
    preferCardPostHistory: true,
    sampling,
  }, now);
  return { preset, ignored };
}

export function normalizePersona(value: unknown, now: string): Persona {
  const raw = isObject(value) ? value : {};
  const name = line(raw.name, 60);
  if (!name) throw new Error("a persona needs a name");
  const avatar = typeof raw.avatar === "string" && raw.avatar.length <= 64 * 1024 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw.avatar) ? raw.avatar : undefined;
  const characterIds = Array.isArray(raw.characterIds) ? [...new Set(raw.characterIds.filter((item): item is string => typeof item === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(item)))].slice(0, 64) : [];
  return {
    id: typeof raw.id === "string" && /^u_[0-9a-f]{12}$/.test(raw.id) ? raw.id : newId("u"), name, description: text(raw.description, 8000), updatedAt: now,
    ...(avatar ? { avatar } : {}), ...(characterIds.length ? { characterIds } : {}),
  };
}

export function normalizeSettings(value: unknown, current: Row = {}): TavernSettings {
  const incoming = isObject(value) ? value : {};
  const raw = { ...current, ...incoming };
  const ids = (list: unknown): string[] => Array.isArray(list) ? [...new Set(list.filter((item): item is string => typeof item === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(item)))].slice(0, 32) : [];
  const defaultModelId = typeof raw.defaultModelId === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(raw.defaultModelId) ? raw.defaultModelId : undefined;
  const activePresetIds = Array.isArray(incoming.activePresetIds)
    ? normalizePresetIds(incoming.activePresetIds)
    : incoming.activePresetId !== undefined
      ? [isPresetId(incoming.activePresetId) ? incoming.activePresetId : "default"]
      : Array.isArray(current.activePresetIds)
        ? normalizePresetIds(current.activePresetIds)
        : [isPresetId(current.activePresetId) ? current.activePresetId : "default"];
  return {
    activePresetId: activePresetIds[0] ?? "default",
    activePresetIds,
    activePersonaId: typeof raw.activePersonaId === "string" && /^u_[0-9a-f]{12}$/.test(raw.activePersonaId) ? raw.activePersonaId : null,
    globalWorldbooks: ids(raw.globalWorldbooks),
    ...(defaultModelId ? { defaultModelId } : {}),
  };
}
