/** The bots, and everything that happens around them. One instance per state directory. */
import { carried, forget, recall, remember } from "./memory.ts";
import { LINES, MODES } from "./drop.ts";
import { portrait } from "./picture.ts";
import { botPrompt, isNothing } from "./prompt.ts";
import { refusal, rulesFor } from "./rights.ts";
import { Routines } from "./routines.ts";
import { newId, Store, wholeRights } from "./store.ts";
import { type Bot, type Dict, EnsembleError, type EnsembleOptions, type EventKind, type Happening, isDict, type Memory, type ModelChoice, type Routine, type RunState, type Skill, type Talk, type ToolRow } from "./types.ts";

const MOST_BOTS = 40, MOST_SKILLS = 20, MOST_EVENTS = 400, MOST_TALKS = 3000, LIVE_MS = 25_000, LOOK_MS = 700, SHOWN_TALKS = 300;
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
/** One line of what was said, without its marks. */
const short = (value: string): string => [...value.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/^[#>\-*\s|]+/gm, " ").replace(/[*_`]+|\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim()].slice(0, 90).join("");
const wrong = (code: string, zh: string, en: string): EnsembleError => new EnsembleError(400, code, zh, en);
const within = (value: unknown, count: number): number => Number.isInteger(value) && Number(value) >= 0 && Number(value) < count ? Number(value) : 0;
/** The bot a conversation belongs to, by the tag it was started with. */
export const refOf = (session: Dict): string | null => { const refs = session.plugin_refs; return isDict(refs) && typeof refs.ensemble === "string" ? refs.ensemble : null; };
/** The last thing the bot said. */
export function lastWords(session: Dict): string {
  const rows = Array.isArray(session.messages) ? session.messages.filter(isDict) : [];
  for (let at = rows.length - 1; at >= 0; at -= 1) { const row = rows[at]!; if (row.role === "user") break; if (row.role === "assistant" && typeof row.content === "string" && row.content.trim()) return row.content.trim(); }
  return "";
}

export class Ensemble {
  readonly store: Store;
  readonly routines: Routines;
  readonly options: EnsembleOptions;
  private revision = 1;
  private closed = false;
  private pulse = "";
  /** Conversations a bot has with another one, and who asked. */
  private readonly asking = new Map<string, string>();
  constructor(options: EnsembleOptions) {
    this.options = options; this.store = new Store(options.stateDir);
    this.routines = new Routines({ store: this.store, host: options, folderOf: (bot) => this.folderOf(bot), now: () => this.now(), changed: () => this.changed(), note: (...what) => this.note(...what) });
    this.routines.start(() => !this.closed && options.enabled() && options.installed());
  }
  now(): number { return Math.floor((this.options.now?.() ?? Date.now()) / 1000); }
  changed(): void { this.revision += 1; }
  private note(botId: string, kind: EventKind, words: string, talk: string | null, state?: RunState): void {
    const row: Happening = { id: newId().slice(0, 12), at: this.now(), botId, kind, text: [...words].slice(0, 200).join(""), talk, ...(state ? { state } : {}) };
    this.store.state.events = [...this.store.state.events, row].slice(-MOST_EVENTS);
  }
  private keep(): void { this.store.save(); this.changed(); }

  // ── Bots ──────────────────────────────────────────────────────────────────
  private skills(value: unknown): Skill[] {
    if (!Array.isArray(value)) throw wrong("bad_skills", "技能的格式不对。", "The skills are not valid.");
    if (value.length > MOST_SKILLS) throw wrong("many_skills", `一个机器人最多 ${MOST_SKILLS} 个技能。`, `A bot has at most ${MOST_SKILLS} skills.`);
    const seen = new Set<string>();
    return value.map((row) => {
      const data = isDict(row) ? row : {}, title = text(data.title), instructions = text(data.instructions), slug = text(data.slug).toLowerCase() || title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `skill-${newId().slice(0, 6)}`;
      if (!title || !instructions) throw wrong("empty_skill", "技能要有名字和做法。", "A skill needs a name and what to do.");
      if ([...title].length > 60 || instructions.length > 6000 || text(data.summary).length > 300) throw wrong("long_skill", "技能太长：名字 60 字、说明 300 字、做法 6000 字符以内。", "That skill is too long: 60 characters for the name, 300 for the summary, 6,000 for what to do.");
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) throw wrong("bad_slug", "技能的短名只能用小写字母、数字和连字符。", "A skill's short name uses lower-case letters, digits and hyphens.");
      if (seen.has(slug)) throw wrong("same_slug", `有两个技能都叫 ${slug}。`, `Two skills are called ${slug}.`);
      seen.add(slug);
      return { slug, title, summary: text(data.summary), instructions };
    });
  }
  private choice(value: unknown): ModelChoice | null {
    if (!isDict(value) || typeof value.providerId !== "string") return null;
    const model = typeof value.model === "string" ? value.model : null;
    if (!this.options.models().some((row) => row.providerId === value.providerId && row.model === model)) throw wrong("no_such_model", "这个模型已经不在了，换一个。", "That model is gone; choose another.");
    return { providerId: value.providerId, model };
  }
  saveBot(input: unknown, id?: string): Bot {
    const data = isDict(input) ? input : {}, old = id ? this.store.bot(id) : null, { bots } = this.store.state;
    const name = data.name === undefined && old ? old.name : text(data.name), summary = data.summary === undefined && old ? old.summary : text(data.summary), instructions = data.instructions === undefined && old ? old.instructions : text(data.instructions);
    if (!name) throw wrong("no_name", "给它起个名字。", "Give it a name.");
    if ([...name].length > 40) throw wrong("long_name", "名字最多 40 个字。", "Keep the name to 40 characters.");
    if ([...summary].length > 200) throw wrong("long_summary", "一句话介绍最多 200 个字。", "Keep the summary to 200 characters.");
    if (instructions.length > 12_000) throw wrong("long_instructions", "说明最多 12000 个字符。", "Keep the instructions to 12,000 characters.");
    // Bots are asked by name, so a name belongs to one of them.
    if (bots.some((bot) => bot !== old && bot.name.toLowerCase() === name.toLowerCase())) throw wrong("same_name", "已经有一个同名的机器人。", "Another bot already has this name.");
    if (!old && bots.length >= MOST_BOTS) throw new EnsembleError(409, "too_many", `最多 ${MOST_BOTS} 个机器人。`, `At most ${MOST_BOTS} bots.`);
    const look = isDict(data.look) ? { field: within(data.look.field, MODES.length), line: within(data.look.line, LINES.length) } : old?.look ?? { field: (bots.length * 3) % MODES.length, line: (4 + bots.length * 3) % LINES.length };
    const next = {
      name, summary, instructions, look, model: data.model === undefined ? old?.model ?? null : this.choice(data.model), folder: data.folder === undefined ? old?.folder ?? null : text(data.folder) || null,
      skills: data.skills === undefined ? old?.skills ?? [] : this.skills(data.skills), rights: data.rights === undefined ? old?.rights ?? wholeRights(null) : wholeRights({ ...(old?.rights ?? {}), ...(isDict(data.rights) ? data.rights : {}) }),
      servers: data.servers === undefined ? old?.servers ?? null : Array.isArray(data.servers) ? data.servers.filter((row): row is string => typeof row === "string").slice(0, 100) : null, paused: typeof data.paused === "boolean" ? data.paused : old?.paused ?? false, updatedAt: this.now(),
    };
    const bot: Bot = old ?? { id: newId(), createdAt: this.now(), home: null, main: null, last: null, ...next };
    if (next.folder && next.folder !== old?.folder) this.options.permitted(next.folder);
    if (old) Object.assign(old, next); else { bots.push(bot); this.note(bot.id, "made", name, null); }
    this.keep();
    return bot;
  }
  removeBot(id: string): void {
    const bot = this.store.bot(id), { state } = this.store;
    state.bots = state.bots.filter((row) => row !== bot); state.routines = state.routines.filter((row) => row.botId !== id); state.events = state.events.filter((row) => row.botId !== id); state.talks = state.talks.filter((row) => row.botId !== id);
    this.store.forgetBot(id); this.keep();
  }
  /** Where a bot works. A folder of its own is made once, and never one that is there already. */
  folderOf(bot: Bot): string { if (bot.folder) return this.options.permitted(bot.folder); if (!bot.home) { bot.home = this.options.home(bot.name); this.keep(); } return bot.home; }
  picture(id: string): Buffer { const bot = this.store.bot(id); return portrait(bot.look); }

  // ── Conversations ─────────────────────────────────────────────────────────
  private async begin(bot: Bot, words: string, extra: Partial<Talk> = {}, title: string | null = null): Promise<string> {
    if (!this.options.canRun) throw new EnsembleError(409, "no_model", "这里还不能调用模型。先添加一个模型。", "No model can be called here yet. Add one first.");
    const id = await this.options.create({ botId: bot.id, text: words, root: this.folderOf(bot), title, model: bot.model });
    this.store.state.talks = [...this.store.state.talks, { id, botId: bot.id, routineId: null, from: null, at: this.now(), ...extra }].slice(-MOST_TALKS); this.keep();
    return id;
  }
  /** Starts a conversation; it runs on by itself. */
  async talk(botId: string, words: unknown): Promise<{ id: string; model: ModelChoice | null }> {
    const bot = this.store.bot(botId), message = text(words);
    if (!message) throw wrong("empty", "写一句要它做什么。", "Write what it should do.");
    const id = await this.begin(bot, message); bot.main = id; bot.last = { text: short(message), at: this.now() }; this.keep();
    void this.options.run(id, { rights: bot.rights, model: bot.model }).catch(() => undefined).finally(() => this.changed());
    return { id, model: bot.model };
  }
  /** Makes one of its conversations the main one: the one the list of bots opens. */
  choose(talkId: string): void { const talk = this.talkOf(talkId), bot = this.store.bot(talk.botId); if (bot.main !== talkId) { bot.main = talkId; bot.last = null; this.keep(); } }
  /** After an answer that came too late for the run it belonged to: the conversation goes on from there. */
  resume(talkId: string): void {
    const talk = this.talkOf(talkId), bot = this.store.bot(talk.botId);
    if (!this.options.busy(talkId)) void this.options.run(talkId, { rights: bot.rights, model: bot.model }).catch(() => undefined).finally(() => this.changed());
  }
  private talkOf(id: string): Talk { const found = this.store.state.talks.find((row) => row.id === id); if (!found) throw new EnsembleError(404, "no_talk", "没有这个对话。", "There is no such conversation."); return found; }
  /** One bot asks another and waits for its answer. The other works with its own rights, and never asks on. */
  async ask(talkId: string, name: unknown, words: unknown): Promise<{ bot: string; talk: string; answer: string; state: string }> {
    const from = this.botOf(talkId), wanted = text(name).toLowerCase(), message = text(words), other = this.store.state.bots.find((bot) => bot.name.toLowerCase() === wanted);
    if (this.asking.has(talkId)) throw new EnsembleError(409, "asked", "你自己正在回答别的机器人，不能再去问。", "You are answering another bot; you cannot ask one yourself.");
    if (!other || other === from) throw new EnsembleError(404, "no_bot", "没有这个名字的机器人。", `There is no other bot called "${text(name)}". Bots: ${this.store.state.bots.filter((bot) => bot !== from).map((bot) => bot.name).join(", ") || "none"}.`);
    if (!message) throw wrong("empty", "写下要问什么。", "Write what to ask.");
    const id = await this.begin(other, message, { from: talkId }); this.asking.set(id, from?.name ?? "");
    this.note(from?.id ?? other.id, "asked", other.name, id); this.keep();
    try { const end = await this.options.run(id, { rights: other.rights, model: other.model }); return { bot: other.name, talk: id, answer: end.text, state: end.state }; } finally { this.asking.delete(id); this.changed(); }
  }
  private botOf(talkId: string): Bot | null { const talk = this.store.state.talks.find((row) => row.id === talkId); return this.store.state.bots.find((bot) => bot.id === talk?.botId) ?? null; }

  // ── What the host asks about a conversation ───────────────────────────────
  owner(session: Dict): Bot | null { const ref = refOf(session); return ref ? this.store.state.bots.find((bot) => bot.id === ref) ?? null : null; }
  instructions(session: Dict): string | null {
    const bot = this.owner(session), id = String(session.id ?? "");
    if (!bot) return null;
    const { bots, routines } = this.store.state;
    return botPrompt({ bot, memory: this.store.memory(bot.id), routines: routines.filter((row) => row.botId === bot.id), others: bot.rights.helpers === "never" ? [] : bots.filter((row) => row !== bot), firing: this.routines.firing.get(id) ?? null, askedBy: this.asking.get(id) ?? null });
  }
  refuses(session: Dict, tool: ToolRow): string | null {
    const bot = this.owner(session);
    if (tool.owner === "ensemble") {
      if (!bot) return "This tool works only in a conversation with one of the person's bots.";
      return tool.name === "bot_ask" && (bot.rights.helpers === "never" || this.asking.has(String(session.id))) ? "The person set that this bot does not ask other bots." : tool.name === "bot_skill" && !bot.skills.length ? "This bot has no skills of its own." : null;
    }
    const why = bot ? refusal(bot, tool) : null;
    return why === "never" ? `The person set that ${bot!.name} does not use ${tool.name}. Say so if the task needs it; do not look for another way.` : why === "server" ? `The person did not give ${bot!.name} this connector.` : null;
  }
  rules(session: Dict, tools: readonly ToolRow[]): { allow: string[]; ask: string[]; disallow: string[] } | null { const bot = this.owner(session); return bot ? rulesFor(bot, tools) : null; }
  speaker(session: Dict): Dict | null {
    const bot = this.owner(session);
    return bot ? { plugin: "ensemble", panel: "ensemble", chat: false, look: "bot", assistant: { name: bot.name, avatarUrl: `/api/ensemble/bots/${bot.id}/portrait/${bot.look.field}-${bot.look.line}` }, user: null, opening: null } : null;
  }
  /** A run of this conversation ended by itself. */
  ran(session: Dict): void {
    const bot = this.owner(session), id = String(session.id ?? "");
    if (!bot || !id) return;
    const { talks } = this.store.state, known = talks.find((row) => row.id === id);
    // A branch of a conversation, or one started somewhere else with this bot's tag.
    if (!known) this.store.state.talks = [...talks, { id, botId: bot.id, routineId: null, from: null, at: this.now() }].slice(-MOST_TALKS);
    const said = lastWords(session), talk = known ?? { from: null, routineId: null };
    // Picked up where it is spoken in: the conversation the person last talked in is the main one.
    if (!bot.main && !talk.from) bot.main = id;
    if (bot.main === id && said && !isNothing(said)) bot.last = { text: short(said), at: this.now() };
    if (!this.routines.firing.has(id) && !this.asking.has(id) && !this.routines.answered(id, said)) this.note(bot.id, "answered", text(session.title) || text(session.task), id);
    this.keep();
  }

  // ── What its tools do ─────────────────────────────────────────────────────
  rememberFor(session: { id: string; ref: string }, input: unknown): { memory: Memory; replaced: boolean } { const bot = this.store.bot(session.ref), out = remember(this.store, bot.id, input, "bot", session.id, this.now()); this.note(bot.id, "remembered", out.memory.text, session.id); this.keep(); return out; }
  recallFor(ref: string, query: unknown): Memory[] { const list = this.store.memory(this.store.bot(ref).id); return text(query) ? recall(list, text(query)) : carried(list).shown; }
  forgetFor(ref: string, id: unknown): Memory { const gone = forget(this.store, this.store.bot(ref).id, id); this.changed(); return gone; }
  editMemory(botId: string, input: unknown): void { this.store.bot(botId); remember(this.store, botId, input, "person", null, this.now()); this.changed(); }
  skill(ref: string, slug: unknown): Skill {
    const bot = this.store.bot(ref), found = bot.skills.find((row) => row.slug === text(slug).replace(/^\//, ""));
    if (!found) throw new EnsembleError(404, "no_skill", "没有这个技能。", `No such skill. Skills: ${bot.skills.map((row) => row.slug).join(", ") || "none"}.`);
    return found;
  }

  // ── The page ──────────────────────────────────────────────────────────────
  /** What runs and waits in the conversations counts as a change too, also one that came while nobody was asking. */
  private feel(): void { const pulse = this.options.pulse(new Set(this.store.state.talks.map((row) => row.id))); if (pulse !== this.pulse) { this.pulse = pulse; this.changed(); } }
  async view(): Promise<Dict> {
    this.feel();
    const { bots, routines, talks, events } = this.store.state, revision = this.revision, ids = new Set(talks.map((row) => row.id)), { options } = this;
    const [rows, waiting] = await Promise.all([options.talks(ids), options.waiting(ids)]), byId = new Map(talks.map((row) => [row.id, row]));
    const listed = rows.sort((a, b) => b.updatedAt < a.updatedAt ? -1 : 1).slice(0, SHOWN_TALKS).map((row) => { const talk = byId.get(row.id)!; return { ...row, botId: talk.botId, routineId: talk.routineId, from: talk.from, running: options.busy(row.id) }; });
    const nameOf = new Map(rows.map((row) => [row.id, row.title])), here = new Set(rows.map((row) => row.id));
    // A main conversation that was archived gives way to the newest one the person had.
    for (const bot of bots) if (bot.main && !here.has(bot.main) && !options.busy(bot.main)) { bot.main = listed.find((row) => row.botId === bot.id && !row.from && !row.routineId)?.id ?? null; bot.last = null; this.store.save(); }
    return {
      revision, canRun: options.canRun && options.hasModel(), bots: bots.map((bot) => ({ ...bot, memories: this.store.memory(bot.id).length })), routines: routines.map((row: Routine) => ({ ...row, running: row.runs.at(-1)?.state === "running" })), talks: listed,
      waiting: waiting.map((row) => ({ ...row, botId: byId.get(row.talk)?.botId ?? "", title: nameOf.get(row.talk) ?? "" })), events: [...events].reverse().slice(0, 120), models: options.models(), servers: options.servers(), folders: options.folders(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }
  async live(since: number): Promise<Dict> {
    const until = Date.now() + LIVE_MS; this.feel();
    while (!this.closed && this.revision <= since && Date.now() < until) { await new Promise((done) => setTimeout(done, LOOK_MS).unref()); this.feel(); }
    return this.view();
  }
  close(): void { this.closed = true; this.routines.close(); this.changed(); }
}
