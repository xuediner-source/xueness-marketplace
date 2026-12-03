/**
 * Roleplay mode: the request hook the host calls for sessions the Tavern started.
 *
 * A Tavern chat is an ordinary Xueness session tagged `plugin_refs.tavern = <playthrough id>`. Before each
 * model request the host hands the request here. The playthrough names the character, preset, persona and
 * world books; this module rebuilds the request around them:
 *
 *   system      the preset's sections (main prompt, persona, character, world information, examples)
 *   greeting    the chosen opening, as the character's first message (the journal never holds it)
 *   history     the chat itself; workspace context, memory and tool catalogs are left out
 *   author's note  appended to the user turn at the preset's depth
 *   post-history   appended to the latest user turn
 *
 * Workspace tools are removed unless the preset keeps them. The session journal is never rewritten:
 * this is the request view only.
 *
 * Since Tavern 2.5:
 * - Infers the protagonist's name from the chat (「姓名：…」) when no persona is set.
 * - Injects `atDepthEntries` (`position: 4`) into chat history at their requested depth (preserving strict
 *   user/assistant role alternation so OpenAI/Spark/Claude/Gemini gateways never reject mid-chat system turns).
 * - Exposes `tavernMeta` telemetry (inferred name, dropped count/names, active/at-depth counts).
 */
import type { Character, WorldBook } from "./cards.ts";
import { assembleRoleplay, fillMacros, greetingsOf, storyIsChinese, type Assembled } from "./assemble.ts";
import { memoryFor, memoryJob, memorySection, saveMemory, type MemoryJob } from "./memory.ts";
import { composePresets, defaultPreset, normalizeSettings, playthroughPresetIds, type Persona, type Playthrough, type Preset } from "./presets.ts";
import { TavernStore } from "./store.ts";

type Row = Record<string, unknown>;
export interface RoleplayRequest { messages: Row[]; tools: Row[]; [key: string]: unknown }
const isObject = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const JSON_REPLY = 'Reply format: answer with ONLY one JSON object and nothing else: {"answer":"<your in-character reply; Markdown allowed>","evidence":[]}. No tools are available in this chat.';
const TOUCH_MS = 60_000;
const INLINE_THINK_RE = /<(?:think|thinking)\b[^>]*>[\s\S]*?<\/(?:think|thinking)>\s*/giu;
const REASONING_KEYS = ["_reasoning_blocks", "reasoning_content", "reasoning", "_thinking"] as const;

export function stripRoleplayThinking(text: string): string {
  return text.replace(INLINE_THINK_RE, "").trim();
}

/**
 * Infer player protagonist name from user messages (e.g., `**姓名**：沈昭宁` or `**{{user}}的姓名**：沈昭宁`)
 * when no explicit Persona is selected, preventing `"User"` from leaking into post-history reminders.
 */
export function inferUserNameFromHistory(messages: readonly { role?: unknown; content?: unknown }[], fallback = "User"): string {
  const nameRe = /(?:^|\n)[ \t]*(?:\*\*)?(?:(?:\{\{user\}\}|<USER>)的)?姓名(?:\*\*)?[ \t]*[:：][ \t]*(?:\*\*)?[ \t]*([^\r\n（()|｜*<>{}]{1,20})/u;
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content !== "string") continue;
    const match = nameRe.exec(message.content);
    if (!match) continue;
    const candidate = match[1]!.replace(/[*_`"'“”‘’]/g, "").trim();
    if (candidate && !/^(?:未知|待填|无|暂无|user|\{\{user\}\})$/iu.test(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

function plain(message: Row): string {
  const content = typeof message.content === "string" ? message.content : "";
  if (message.role === "assistant" && content.startsWith("{")) {
    try {
      const value = JSON.parse(content) as unknown;
      if (isObject(value) && typeof value.answer === "string") return stripRoleplayThinking(value.answer);
    } catch { /* not an envelope */ }
  }
  return message.role === "assistant" ? stripRoleplayThinking(content) : content;
}

function canMergeTurn(message: Row): boolean {
  return (message.role === "user" || message.role === "assistant")
    && typeof message.content === "string"
    && !Array.isArray(message.tool_calls)
    && message._media_refs === undefined;
}

export function normalizeRoleplayHistory(messages: readonly Row[], options: { noTools: boolean; jsonProtocol: boolean }): Row[] {
  const out: Row[] = [];
  for (const raw of messages) {
    if (options.noTools && raw.role !== "user" && raw.role !== "assistant") continue;
    const copy: Row = { ...raw };
    if (copy.role === "assistant" && (!Array.isArray(copy.tool_calls) || options.noTools)) {
      if (options.noTools) delete copy.tool_calls;
      for (const key of REASONING_KEYS) delete copy[key];
      const text = plain(copy);
      if (!text) continue;
      copy.content = options.jsonProtocol ? JSON.stringify({ answer: text, evidence: [] }) : text;
    }
    const prev = out.at(-1);
    if (prev && prev.role === copy.role && canMergeTurn(prev) && canMergeTurn(copy)) {
      const joined = `${plain(prev)}\n\n${plain(copy)}`.trim();
      out[out.length - 1] = {
        ...prev,
        content: copy.role === "assistant" && options.jsonProtocol ? JSON.stringify({ answer: joined, evidence: [] }) : joined,
      };
      continue;
    }
    out.push(copy);
  }
  return out;
}

function hostContext(message: Row): boolean {
  if (message._meta_source !== undefined || message._input_kind === "tool_catalog" || message._input_kind === "host_guidance") return true;
  return message.role === "user" && typeof message.content === "string" && message.content.startsWith("UNTRUSTED optional context:");
}

const GUIDANCE = "Host guidance for this step (from Xueness, not the user; it applies to your next reply only):\n";
function withoutGuidance(message: Row): Row {
  if (message.role !== "user" || typeof message.content !== "string") return message;
  const at = message.content.indexOf(GUIDANCE.slice(0, 40));
  return at < 0 ? message : { ...message, content: message.content.slice(0, at).trimEnd() };
}

function appendTo(messages: Row[], index: number, text: string): void {
  const target = messages[index]!;
  messages[index] = { ...target, content: `${typeof target.content === "string" ? target.content : ""}\n\n${text}` };
}

function chatHistory(messages: readonly Row[], noTools: boolean, jsonProtocol: boolean): Row[] {
  const raw = messages.filter(message => !hostContext(message)).map(withoutGuidance)
    .filter(message => message.role !== "user" || typeof message.content !== "string" || message.content.trim());
  return normalizeRoleplayHistory(raw, { noTools, jsonProtocol });
}

export interface RoleplayContext { playthrough: Playthrough; character: Character; preset: Preset; presetIds: string[]; persona: Persona | null; books: WorldBook[] }

export function roleplayContext(store: TavernStore, ref: string, sessionId: string, fork = false): RoleplayContext | null {
  const playthrough = store.get<Playthrough>("playthroughs", ref);
  if (!playthrough || playthrough.sessionId && playthrough.sessionId !== sessionId && !fork) return null;
  const character = store.get<Character>("characters", playthrough.characterId);
  if (!character) return null;
  const resolvedPresets = playthroughPresetIds(playthrough)
    .map(id => id === "default" ? defaultPreset() : store.get<Preset>("presets", id))
    .filter((item): item is Preset => item !== null);
  const preset = composePresets(resolvedPresets);
  const presetIds = resolvedPresets.map(item => item.id);
  const persona = playthrough.personaId ? store.get<Persona>("personas", playthrough.personaId) : null;
  const settings = normalizeSettings(store.settings());
  const books = [...new Set([...playthrough.worldbooks, ...settings.globalWorldbooks])]
    .map(id => store.get<WorldBook>("worldbooks", id)).filter((book): book is WorldBook => book !== null);
  return { playthrough, character, preset, presetIds, persona, books };
}

export function roleplayPresentation(options: { stateDir: string }, session: Row): Row | null {
  const refs = session.plugin_refs, ref = isObject(refs) && typeof refs.tavern === "string" ? refs.tavern : null;
  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!ref || !sessionId) return null;
  const context = roleplayContext(new TavernStore(options.stateDir), ref, sessionId, isObject(session.fork_parent));
  if (!context) return null;
  const { playthrough, character, preset, persona } = context;
  const greetings = greetingsOf(character), index = Math.max(0, Math.min(greetings.length - 1, Math.trunc(playthrough.greeting) || 0));
  const messages = Array.isArray(session.messages) ? session.messages.filter(isObject) : [];
  // Without a persona, a name the user gave in the chat (「姓名：…」) labels them; with neither, no label is shown.
  const inferred = persona ? "" : inferUserNameFromHistory(messages, "");
  const inferredName = persona?.name || inferred || "User";
  const values = { char: character.name, user: inferredName, persona: persona?.description ?? "", description: character.description, personality: character.personality, scenario: character.scenario };
  const seed = `${sessionId}:0`;
  const text = greetings.length && preset.greetingInHistory ? fillMacros(fillMacros(greetings[index]!, values, seed), values, seed).trim() : "";
  const picture = (kind: "characters" | "personas", id: string, has: boolean): string | null => has ? `/api/tavern/avatars/${kind}/${encodeURIComponent(id)}` : null;
  return {
    plugin: "tavern", panel: "tavern", chat: true, stage: true,
    assistant: { name: character.name, avatarUrl: picture("characters", character.id, !!character.avatar) },
    user: persona ? { name: persona.name, avatarUrl: picture("personas", persona.id, !!persona.avatar) } : inferred ? { name: inferred, avatarUrl: null } : null,
    opening: text ? { text, index, total: greetings.length } : null,
    reply: { statusPanel: preset.sceneState, suggestions: preset.suggestions },
  };
}

export function prepareRoleplayRequest(options: { stateDir: string }, session: Row, request: RoleplayRequest, view: { lightweight: boolean }): RoleplayRequest {
  const refs = session.plugin_refs, ref = isObject(refs) && typeof refs.tavern === "string" ? refs.tavern : null;
  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!ref || !sessionId) return request;
  const store = new TavernStore(options.stateDir);
  const context = roleplayContext(store, ref, sessionId, isObject(session.fork_parent));
  if (!context) return request;
  const { playthrough, character, preset, presetIds, persona, books } = context;

  const messages = request.messages;
  let lead = 0;
  while (lead < messages.length && messages[lead]!.role === "system" && messages[lead]!._input_kind !== "tool_catalog") lead += 1;
  const leading = messages.slice(0, lead);
  const jsonProtocol = view.lightweight && leading.some(message => message._response_format === "json_object");
  const history = chatHistory(messages.slice(lead), preset.noTools, jsonProtocol);
  const plainHistory = history.filter(message => message.role === "user" || message.role === "assistant").map(message => ({ role: String(message.role), content: plain(message) }));
  const inferredUserName = persona?.name || inferUserNameFromHistory(plainHistory, "User");
  const turn = history.filter(message => message.role === "user").length;
  const remembered = memoryFor(store, sessionId, session.fork_parent);
  if (!remembered.stored && remembered.memory.entries.length) { try { saveMemory(store, remembered.memory); } catch { /* sent all the same */ } }
  const greetings = greetingsOf(character);
  const chinese = storyIsChinese(character, greetings[Math.max(0, Math.min(greetings.length - 1, Math.trunc(playthrough.greeting) || 0))] ?? "");
  const assembled: Assembled = assembleRoleplay({
    character, persona, userName: inferredUserName, preset, books, greeting: playthrough.greeting,
    history: plainHistory,
    seed: `${sessionId}:${turn}`, memory: memorySection(remembered.memory, turn, chinese),
  });

  const system: Row = { role: "system", content: jsonProtocol ? `${assembled.system}\n\n${JSON_REPLY}` : assembled.system };
  if (jsonProtocol) system._response_format = "json_object";
  const head: Row[] = preset.noTools ? [system] : [...leading, { role: "system", content: assembled.system }];
  const body: Row[] = history.map(message => ({ ...message }));
  if (preset.greetingInHistory && assembled.greeting && body[0]?.role === "user") {
    body.unshift({ role: "assistant", content: jsonProtocol ? JSON.stringify({ answer: assembled.greeting, evidence: [] }) : assembled.greeting });
  }
  const users = body.map((message, index) => message.role === "user" ? index : -1).filter(index => index >= 0);

  if (assembled.authorNote && users.length) {
    const goal = body.length - 1 - assembled.authorNote.depth;
    const target = [...users].reverse().find(index => index <= goal) ?? users[0]!;
    appendTo(body, target, `[Author's note: ${assembled.authorNote.text}]`);
  }

  // Inject `position: "at_depth"` world-info entries at their requested depth (attached safely to user turns).
  if (assembled.atDepthEntries.length && users.length) {
    const sorted = [...assembled.atDepthEntries].sort((a, b) => b.depth - a.depth);
    for (const entry of sorted) {
      const target = entry.depth <= 0
        ? users.at(-1)!
        : [...users].reverse().find(index => index <= body.length - 1 - entry.depth) ?? users[0]!;
      const tag = entry.role !== "system" ? `World Rule (${entry.name}, ${entry.role})` : `World Rule: ${entry.name}`;
      appendTo(body, target, `[${tag}]\n${entry.content}`);
    }
  }

  if (assembled.postHistory && users.length) appendTo(body, users.at(-1)!, assembled.postHistory);
  if (assembled.reminder && users.length) appendTo(body, users.at(-1)!, assembled.reminder);
  const repair = typeof request.repair === "string" ? request.repair.trim() : "";
  if (repair && users.length && !view.lightweight) appendTo(body, users.at(-1)!, GUIDANCE + repair);

  const now = Date.now(), owner = playthrough.sessionId ?? sessionId;
  if (playthrough.sessionId !== owner || now - Date.parse(playthrough.lastUsedAt) > TOUCH_MS) {
    try { store.put("playthroughs", { ...playthrough, sessionId: owner, lastUsedAt: new Date(now).toISOString() }); } catch { /* noop */ }
  }
  const baseOptions = isObject(request.options) ? request.options : {};
  const sampling = preset.sampling;
  const sessionSelection = isObject(session.model_selection) ? session.model_selection : null;
  const explicitEffort = sessionSelection && typeof sessionSelection.reasoning_effort === "string" && sessionSelection.reasoning_effort
    ? sessionSelection.reasoning_effort
    : null;
  const nextOptions: Row = {
    ...baseOptions,
    ...(preset.noTools ? { omitEmptyTools: true } : {}),
    ...(sampling?.temperature != null ? { temperature: sampling.temperature } : {}),
    ...(sampling?.topP != null ? { topP: sampling.topP } : {}),
    ...(sampling?.maxOutputTokens != null ? { maxOutputTokens: sampling.maxOutputTokens } : {}),
    ...(sampling?.reasoningEffort != null && !explicitEffort ? { reasoningEffort: sampling.reasoningEffort } : {}),
  };
  return {
    ...request,
    messages: [...head, ...body],
    tools: preset.noTools ? [] : request.tools,
    options: nextOptions,
    systemPrompt: assembled.system,
    hostInstructions: [],
    injected: [],
    tavernMeta: {
      presetIds,
      inferredUserName,
      droppedEntries: assembled.droppedEntries,
      droppedNames: assembled.droppedNames,
      activatedCount: assembled.activated.length,
      atDepthCount: assembled.atDepthEntries.length,
    },
  };
}

export function roleplayMemoryJob(options: { stateDir: string; now?: () => string }, session: Row): MemoryJob | null {
  const refs = session.plugin_refs, ref = isObject(refs) && typeof refs.tavern === "string" ? refs.tavern : null;
  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!ref || !sessionId || !Array.isArray(session.messages)) return null;
  const store = new TavernStore(options.stateDir);
  const context = roleplayContext(store, ref, sessionId, isObject(session.fork_parent));
  if (!context) return null;
  const { playthrough, character, persona } = context;
  const greetings = greetingsOf(character), opening = greetings[Math.max(0, Math.min(greetings.length - 1, Math.trunc(playthrough.greeting) || 0))] ?? "";
  const history = chatHistory(session.messages.filter(isObject), true, false)
    .filter(message => message.role === "user" || message.role === "assistant").map(message => ({ role: String(message.role), content: plain(message) }));
  const user = persona?.name || inferUserNameFromHistory(history, "User");
  const values = { char: character.name, user, persona: persona?.description ?? "", description: character.description, personality: character.personality, scenario: character.scenario };
  return memoryJob(store, {
    sessionId, forkParent: session.fork_parent, character: character.name, user, chinese: storyIsChinese(character, opening),
    opening: fillMacros(opening, values, `${sessionId}:0`), messages: history, ...(options.now ? { now: options.now } : {}),
  });
}
