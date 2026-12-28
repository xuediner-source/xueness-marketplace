/** What a bot can do about itself in a conversation: remember, look up, use its skills, keep routines, ask another bot. */
import type { Ensemble } from "./service.ts";
import { type Dict, EnsembleError } from "./types.ts";

interface Env { session?: { id: string; ref: string | null }; signal?: AbortSignal }
interface Result { ok: boolean; output: string; data?: unknown; error?: { code: string; message: string } }
export interface AgentTool { name: string; description: string; inputSchema: Dict; subject?(input: Dict): string; run(input: Dict, env: Env): Promise<Result> }

const object = (properties: Dict, required: readonly string[] = []): Dict => ({ type: "object", properties, required, additionalProperties: false });
const words = (description: string, maxLength = 600): Dict => ({ type: "string", description, maxLength });

export function agentTools(ensemble: () => Ensemble | null): AgentTool[] {
  const tool = (name: string, description: string, inputSchema: Dict, work: (service: Ensemble, input: Dict, session: { id: string; ref: string }, signal: AbortSignal) => Promise<[string, unknown?]> | [string, unknown?], subject?: (input: Dict) => string): AgentTool => ({
    name, description, inputSchema, ...(subject ? { subject } : {}),
    async run(input, env) {
      const service = ensemble(), session = env.session;
      if (!service || !session?.ref) return { ok: false, output: "This tool works only in a conversation with one of the person's bots.", error: { code: "not_a_bot", message: "not a bot's conversation" } };
      try { const [output, data] = await work(service, input, { id: session.id, ref: session.ref }, env.signal ?? new AbortController().signal); return { ok: true, output, ...(data === undefined ? {} : { data }) }; }
      catch (error) { if (error instanceof EnsembleError) return { ok: false, output: error.en, error: { code: error.code, message: error.en } }; throw error; }
    },
  });
  return [
    tool("bot_remember", "Keep one short sentence for this bot's next conversations: how the person wants this job done, a fact you keep looking up, or where you left off. Give the id of an older memory to replace it. Never passwords or keys.",
      object({ text: words("The sentence to keep."), kind: { type: "string", enum: ["job", "person", "state"], description: "job: how this work is done; person: about the person; state: where you left off." }, id: words("The memory this replaces.", 40) }, ["text"]),
      (service, input, session) => { const { memory, replaced, gone } = service.rememberFor(session, input); return [`${replaced ? "Updated" : "Remembered"} [${memory.id}]: ${memory.text}${gone ? `\nThe list was full, so the oldest that is not pinned was let go: ${gone.text}` : ""}`]; }),
    tool("bot_recall", "Look something up among everything this bot remembers. Without a query, the pinned and newest memories.",
      object({ query: words("What it is about, in a few words.", 300) }),
      (service, input, session) => { const found = service.recallFor(session.ref, input.query); return [found.length ? found.map((row) => `- [${row.id}] ${row.text}`).join("\n") : "Nothing remembered about that."]; }),
    tool("bot_forget", "Drop one memory of this bot that is wrong or no longer true.", object({ id: words("Its id.", 40) }, ["id"]), (service, input, session) => [`Forgotten: ${service.forgetFor(session.ref, input.id).text}`]),
    tool("bot_skill", "Read one of this bot's own skills: what to do, step by step. Read it before starting work it fits.", object({ skill: words("Its short name.", 60) }, ["skill"]),
      (service, input, session) => { const skill = service.skill(session.ref, input.skill); return [`# ${skill.title}\n\n${skill.instructions}`]; }),
    tool("bot_routine", "Add, change, switch on or off, or remove work this bot does on a schedule. The person confirms every change. At most every 15 minutes. Each run gets the instruction as its message, so write it to stand on its own.",
      object({
        action: { type: "string", enum: ["add", "change", "remove"] }, id: words("The routine to change or remove.", 40), title: words("A short name.", 100), instruction: words("What to do each time.", 2000), cron: words("Five cron fields, such as 30 8 * * 1-5 for weekdays at 8:30.", 100), time_zone: words("An IANA time zone; the person's own when left out.", 60), enabled: { type: "boolean", description: "Switched on or off." },
        quiet: { type: "boolean", description: "Only speak up when there is something new to tell." }, conversation: { type: "string", enum: ["same", "new"], description: "All runs in one conversation (the usual), or a new one each time." },
      }, ["action"]),
      (service, input, session) => {
        if (input.action === "remove") return [`Removed the routine "${service.routines.remove(input.id, session.ref).title}".`];
        if (input.action === "change" && input.id === undefined) throw new EnsembleError(400, "no_id", "要改哪一个？", "Say which routine to change, by its id.");
        const row = service.routines.save({ ...(input.action === "change" ? { id: input.id } : {}), title: input.title, instruction: input.instruction, cron: input.cron, timeZone: input.time_zone, enabled: input.enabled, quiet: input.quiet, keep: input.conversation }, "bot", session.ref);
        return [`${input.action === "add" ? "Added" : "Changed"} the routine "${row.title}" [${row.id}]: ${row.cron} (${row.timeZone})${row.enabled ? `, next at ${new Date(row.nextAt! * 1000).toISOString()}` : ", switched off"}.`];
      },
      // The person agrees to all of it, so nothing is shortened here.
      (input) => ["routine:", input.action, [...new Set([input.id === undefined ? "" : ensemble()?.store.state.routines.find((row) => row.id === input.id)?.title ?? input.id, input.title])].filter(Boolean).join(" → "), input.cron, input.time_zone, input.enabled === false ? "off" : "", typeof input.instruction === "string" ? `| ${input.instruction}` : ""].filter(Boolean).join(" ")),
    tool("bot_ask", "Ask another of the person's bots and wait for its answer. It does not see this conversation, so write everything it needs. It works with its own permissions.",
      object({ bot: words("The bot's name.", 60), message: words("The whole question or task.", 4000) }, ["bot", "message"]),
      async (service, input, session) => {
        const out = await service.ask(session.id, input.bot, input.message);
        return [out.state === "done" ? `${out.bot} answered:\n\n${out.answer}` : out.state === "waiting" ? `${out.bot} waits for the person to allow something in its own conversation, so there is no answer yet. Go on without it and say so.` : `${out.bot} could not finish (${out.state}). ${out.answer}`.trim(), { talk: out.talk }];
      },
      (input) => `ask: ${String(input.bot ?? "")} | ${String(input.message ?? "")}`),
    tool("bot_geodesic", "Have Geodesic do something in the window in front of the person, with their mouse and keyboard: open a program or a page, click, type, read what is there. Waits until it has ended and says how. It asks the person before paying, sending, deleting or signing in, and never types passwords.",
      object({ request: words("What to do, in the person's language, in one plain sentence that stands on its own, with exact names and whole addresses.", 2000) }, ["request"]),
      async (service, input, session, signal) => {
        const { ending, text: end } = await service.screenFor(session, input.request, signal);
        return [({ done: `Done. ${end}`, answered: end, asks: `It stopped to ask the person: ${end}`, stopped: "The person stopped it. Do not start it again unless they ask.", stuck: `It stopped: the same step changed nothing on the screen, so it was not repeated (${end}). Try another, more specific way or tell the person.`, limit: "It used up its rounds before it was finished.", failed: `It did not work. ${end}` } as Record<string, string>)[ending]?.trim() || `${ending}. ${end}`.trim(), { ending }];
      },
      (input) => `screen: ${String(input.request ?? "")}`),
  ];
}
