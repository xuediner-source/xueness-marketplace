/**
 * The roleplay context of one request: the system prompt from the preset's sections, the greeting, the
 * author's note and the post-history instructions, with SillyTavern macros filled in. Pure: the caller
 * supplies the character, persona, preset, books and the recent chat text, and decides where each part goes.
 */
import { createHash } from "node:crypto";
import type { Character, WorldBook } from "./cards.ts";
import type { Persona, Preset, SectionId } from "./presets.ts";
import { activateWorldInfo, type Activated, type SourcedEntry } from "./worldinfo.ts";

export interface AssembleInput {
  character: Character; persona: Persona | null; userName: string; preset: Preset; books: readonly WorldBook[];
  greeting: number; history: readonly { role: string; content: string }[]; seed: string; now?: Date;
  /** The chat's story memory (`memory.ts`), placed after the card and before the roleplay rules. */
  memory?: { title: string; text: string } | null;
}
export interface AssembledSection { id: SectionId | "memory" | "rules"; title: string; text: string }

/** A story told in Chinese: the card's name, description or greeting is written in it. */
export const storyIsChinese = (character: Character, greeting: string): boolean => /[㐀-鿿]/u.test(`${character.name}\n${character.description}\n${greeting}`);
export interface Assembled {
  system: string; sections: AssembledSection[]; greeting: string; authorNote: { text: string; depth: number } | null; postHistory: string;
  /** The preset's roleplay rules in a few words, sent after the latest user message (after the post-history instructions). */
  reminder: string;
  activated: { name: string; source: string; reason: Activated["reason"]; key: string; position: "before" | "after"; content: string }[]; droppedEntries: number;
}

const MAX_SYSTEM_CHARS = 120_000;
const TITLES: Readonly<Record<SectionId, string>> = {
  main: "", persona: "{{user}}", description: "{{char}}", personality: "{{char}}'s personality", scenario: "Scenario",
  worldBefore: "World information", examples: "Example dialogue", worldAfter: "World information",
};

/** SillyTavern macros: {{char}} {{user}} (and <BOT> <USER>), {{persona}} {{description}} {{personality}} {{scenario}}, {{time}} {{date}} {{weekday}}, {{random:a,b}}, {{newline}}, {{trim}}, {{noop}}. */
export function fillMacros(text: string, values: { char: string; user: string; persona: string; description: string; personality: string; scenario: string }, seed: string, now = new Date()): string {
  let counter = 0;
  return text
    .replace(/\{\{char\}\}|<BOT>/gi, values.char).replace(/\{\{user\}\}|<USER>/gi, values.user)
    .replace(/\{\{persona\}\}/gi, values.persona).replace(/\{\{description\}\}/gi, values.description)
    .replace(/\{\{personality\}\}/gi, values.personality).replace(/\{\{scenario\}\}/gi, values.scenario)
    .replace(/\{\{time\}\}/gi, now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))
    .replace(/\{\{date\}\}/gi, now.toISOString().slice(0, 10))
    .replace(/\{\{weekday\}\}/gi, now.toLocaleDateString("en-GB", { weekday: "long" }))
    .replace(/\{\{random(?:::|:)([^}]*)\}\}/gi, (_whole, list: string) => {
      const options = list.split(list.includes("::") ? "::" : ",").map(item => item.trim()).filter(Boolean);
      if (!options.length) return "";
      const index = createHash("sha256").update(`${seed}\u0000random\u0000${counter++}`).digest().readUInt32BE(0) % options.length;
      return options[index]!;
    })
    .replace(/\{\{newline\}\}/gi, "\n").replace(/\{\{noop\}\}/gi, "").replace(/\s*\{\{trim\}\}\s*/gi, "");
}

/** The greetings of a card in order: the first message, then the alternates. */
export const greetingsOf = (character: Character): string[] => [character.firstMessage, ...character.alternateGreetings].filter(text => text.trim());

/** A card (or one of its world entries) that defines its own status panel. */
const STATUS_TEMPLATE = /<StatusBlocks>|状态栏|status (?:panel|bar)/iu;
/** Headings the chat view recognizes (core `roleplayReply.ts`); Chinese for a Chinese card. */
export const replyHeadings = (chinese: boolean) => chinese ? { status: "状态栏", options: "可选回复" } : { status: "Status panel", options: "Reply options" };

/**
 * The preset's roleplay rules, sent after the character so they stay close to the chat. They never replace
 * the card: a status panel the card defines is the one to keep, field for field.
 */
export function roleplayRules(preset: Preset, input: { user: string; chinese: boolean; cardPanel: boolean }): string {
  const { user } = input, heading = replyHeadings(input.chinese), rules: string[] = [];
  if (preset.continuity) rules.push(`Continuity: keep established names, ages, appearances, relationships, injuries, inventory, places and time consistent with the story so far, and never move time backward. Keep the narrative point of view the card's instructions set for ${user} (the character the user plays) in every reply; never switch between second and third person. ${user}'s latest message is authoritative for what ${user} says, does and where ${user} goes: never ignore, undo or replace it. Write only the other characters: never write words, decisions or actions for ${user}, and do not quote, restate, paraphrase or extend what ${user} said; show how the others react to it instead. When ${user} goes somewhere, continue the scene there from ${user}'s side unless ${user} asks for a cutaway. When ${user} names a character, keep that name.`);
  if (preset.sceneState) rules.push(input.cardPanel
    ? `Scene state: the status panel this character's instructions or world information define is authoritative. After the narrative, write it every reply exactly as the card defines it, keeping every section, heading, field, order and level of detail; do not add, rename, merge or drop parts. Where it reports what the world's factions do, give one line to every major faction or region the card's world information names, every reply, in the card's order and under the card's own top-level names (a faction with sub-groups is one line; mention the sub-groups inside it), not only those near the current scene. Any list of characters present names only those in the current scene with ${user} at this moment; drop anyone who stayed behind or left. The panel must match the current scene.`
    : `Scene state: after the narrative, add a short Markdown panel under a "## ${heading.status}" heading with the current time, place, weather, the characters present and notable items, one per line, from established facts only.`);
  if (preset.suggestions) rules.push(`Reply options: end every reply with a "### ${heading.options}" heading followed by exactly three numbered options under 40 characters each: distinct things ${user} could say or do next from ${user}'s current place and situation, in ${user}'s voice. Never choose for ${user}, and never write them from another character's point of view.`);
  return rules.join("\n\n");
}

/**
 * The same rules in a few words, placed after the latest user message on every request (where SillyTavern puts
 * post-history instructions), so they still hold deep into a long chat. Never a substitute for card text.
 */
export function roleplayReminder(preset: Preset, input: { user: string; chinese: boolean; cardPanel: boolean }): string {
  const { user } = input, heading = replyHeadings(input.chinese), parts: string[] = [];
  if (input.chinese) {
    if (preset.continuity) parts.push(`保持角色卡规定的叙述视角，不在第二人称和第三人称之间切换；只写其他角色，不替${user}说话、决定或行动，也不复述、扩写${user}的话；时间不倒退`);
    if (preset.sceneState) parts.push(input.cardPanel
      ? `正文后按角色卡的状态栏模板完整输出全部栏目；情报给卡片世界观中的每个主要势力各一行，不只写当前场景附近的；在场角色只列此刻与${user}在同一处的人`
      : `正文后附简短的“## ${heading.status}”`);
    if (preset.suggestions) parts.push(`最后给出“### ${heading.options}”三条`);
    return parts.length ? `【回复要求：${parts.join("；")}。】` : "";
  }
  if (preset.continuity) parts.push(`keep the card's point of view for ${user}; write only the other characters, never ${user}'s words or actions, and do not restate ${user}'s lines; time never goes back`);
  if (preset.sceneState) parts.push(input.cardPanel
    ? `after the narrative, the card's full status panel with every section; a line for every major faction the card's world names; present characters only those with ${user} now`
    : `after the narrative, a short "## ${heading.status}"`);
  if (preset.suggestions) parts.push(`end with "### ${heading.options}" and three options`);
  return parts.length ? `[Reply format: ${parts.join("; ")}.]` : "";
}

export function assembleRoleplay(input: AssembleInput): Assembled {
  const { character, preset, persona } = input;
  const user = (persona?.name || input.userName).trim().slice(0, 60) || "User";
  const raw = { char: character.name, user, persona: persona?.description ?? "", description: character.description, personality: character.personality, scenario: character.scenario };
  const fill = (text: string): string => fillMacros(fillMacros(text, raw, input.seed, input.now), raw, input.seed, input.now).trim();
  const greetings = greetingsOf(character);
  const greeting = fill(greetings[Math.max(0, Math.min(greetings.length - 1, Math.trunc(input.greeting) || 0))] ?? "");

  const sourced: SourcedEntry[] = [
    ...(preset.worldInfo.includeCharacterBook ? character.book.map(entry => ({ entry, source: character.name })) : []),
    ...input.books.flatMap(book => book.entries.map(entry => ({ entry, source: book.name }))),
  ];
  // Early in a chat the greeting is part of what the characters are talking about.
  const recent = input.history.slice(-preset.worldInfo.scanDepth).map(message => message.content);
  if (input.history.length < preset.worldInfo.scanDepth && greeting) recent.unshift(greeting);
  const world = activateWorldInfo(sourced, recent.join("\n"), preset.worldInfo, input.seed);
  const worldText = (items: readonly Activated[]): string => items.map(item => fill(item.entry.content)).join("\n\n");

  const main = preset.preferCardSystemPrompt && character.systemPrompt.trim()
    ? fill(character.systemPrompt.replace(/\{\{original\}\}/gi, preset.mainPrompt)) : fill(preset.mainPrompt);
  const bodies: Readonly<Record<SectionId, string>> = {
    main, persona: fill(persona?.description ?? ""), description: fill(character.description), personality: fill(character.personality),
    scenario: fill(character.scenario), worldBefore: worldText(world.before), examples: fill(character.exampleMessages.replace(/<START>/gi, "")), worldAfter: worldText(world.after),
  };
  const sections: AssembledSection[] = preset.sections.filter(section => section.enabled && bodies[section.id].trim())
    .map(section => ({ id: section.id, title: fill(TITLES[section.id]), text: bodies[section.id] }));
  const postHistory = fill(preset.preferCardPostHistory && character.postHistoryInstructions.trim()
    ? character.postHistoryInstructions.replace(/\{\{original\}\}/gi, preset.postHistory) : preset.postHistory);
  const note = fill(preset.authorNote.text);
  const chinese = storyIsChinese(character, greeting);
  const cardPanel = [...Object.values(bodies), postHistory, note, greeting].some(text => STATUS_TEMPLATE.test(text));
  const rules = roleplayRules(preset, { user, chinese, cardPanel }), reminder = roleplayReminder(preset, { user, chinese, cardPanel });
  const body = sections.map(section => section.title ? `## ${section.title}\n${section.text}` : section.text).join("\n\n");
  // The story memory and the rules come last and are never cut off by the size limit.
  const memory = input.memory?.text.trim() ? input.memory : null;
  const tail = [memory ? `## ${memory.title}\n${memory.text}` : "", rules ? `## Roleplay rules\n${rules}` : ""].filter(Boolean).join("\n\n");
  const system = tail ? `${body.slice(0, MAX_SYSTEM_CHARS - tail.length - 32)}\n\n${tail}`.trim() : body.slice(0, MAX_SYSTEM_CHARS);
  if (memory) sections.push({ id: "memory", title: memory.title, text: memory.text });
  if (rules) sections.push({ id: "rules", title: "Roleplay rules", text: rules });
  return {
    system, sections, greeting, postHistory, reminder, authorNote: note ? { text: note, depth: preset.authorNote.depth } : null,
    activated: [...world.before, ...world.after].map(item => ({ name: item.entry.comment || item.entry.keys[0] || item.entry.content.slice(0, 40), source: item.source, reason: item.reason, key: item.key, position: item.entry.position ?? "before", content: fill(item.entry.content).slice(0, 2000) })),
    droppedEntries: world.dropped,
  };
}
