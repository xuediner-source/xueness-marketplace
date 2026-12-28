/** What Ensemble keeps, and what the host lends it. */
export type Dict = Record<string, unknown>;
export const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);

/** A refusal said in both languages. */
export class EnsembleError extends Error {
  readonly status: number;
  readonly code: string;
  readonly zh: string;
  readonly en: string;
  constructor(status: number, code: string, zh: string, en: string) { super(en); this.name = "EnsembleError"; this.status = status; this.code = code; this.zh = zh; this.en = en; }
}

/** The kinds of things a bot may do, each with how freely it does them. */
export const AREAS = ["files", "commands", "web", "browser", "computer", "connectors", "helpers"] as const;
export type Area = (typeof AREAS)[number];
/** `free`: without asking. `ask`: Xueness asks as it always does. `never`: not at all, whatever the conversation allows. */
export type Right = "free" | "ask" | "never";
export type Rights = Record<Area, Right>;
/** What each area may be set to. Commands, the computer and connectors reach the outside world, so they are never free. */
export const LEVELS: Readonly<Record<Area, readonly Right[]>> = Object.freeze({
  files: ["free", "ask", "never"], commands: ["ask", "never"], web: ["free", "ask", "never"], browser: ["ask", "never"], computer: ["ask", "never"], connectors: ["ask", "never"], helpers: ["ask", "never"],
});
export const FIRST_RIGHTS: Readonly<Rights> = Object.freeze({ files: "ask", commands: "ask", web: "free", browser: "never", computer: "never", connectors: "ask", helpers: "never" });

export interface Look { field: number; line: number }
export interface ModelChoice { providerId: string; model: string | null }
export interface Skill { slug: string; title: string; summary: string; instructions: string }
export interface Bot {
  id: string; name: string; summary: string; instructions: string; look: Look; model: ModelChoice | null;
  /** A folder the person chose; null is one of its own. */
  folder: string | null;
  /** The one of its own, made when it first needs it and kept under the name it had then. */
  home: string | null;
  skills: Skill[]; rights: Rights;
  /** It may have Geodesic work the window in front of the person. Off until the person says so. */
  geodesic: boolean;
  /** Connectors it may use, by id; null is all of them. */
  servers: string[] | null;
  /** The conversation that goes on with the person; the others are beside it. */
  main: string | null;
  /** The last words in it, for the list of bots. */
  last: { text: string; at: number } | null;
  /** Its routines rest; conversations go on. */
  paused: boolean; createdAt: number; updatedAt: number;
}

export type RunState = "running" | "done" | "quiet" | "waiting" | "failed" | "stopped" | "skipped" | "missed";
export interface RoutineRun { id: string; at: number; endedAt: number | null; talk: string | null; state: RunState; text: string; byHand: boolean }
export interface Routine {
  id: string; botId: string; title: string; instruction: string; cron: string; timeZone: string; enabled: boolean;
  /** In the bot's main conversation, or in a new one each time. */
  keep: "same" | "new";
  /** Only speaks up when there is something to say. */
  quiet: boolean;
  talk: string | null; nextAt: number | null; failures: number; runs: RoutineRun[]; createdBy: "person" | "bot"; createdAt: number;
}

export interface Talk { id: string; botId: string; routineId: string | null; from: string | null; at: number }
export interface Memory { id: string; text: string; kind: "job" | "person" | "state"; pinned: boolean; createdAt: number; updatedAt: number; talk: string | null; by: "bot" | "person" }
/** Something that could not be read when Xueness started: how many of what, and where it is kept as it was. `saved`: an earlier copy took its place. */
export interface Lost { id: string; kind: "file" | "bots" | "routines" | "talks" | "memories"; count: number; file: string; saved: boolean; at: number }
/** A conversation in the list whose file is gone or cannot be read. */
export interface Broken { id: string; why: "gone" | "damaged" }
export type EventKind = "made" | "answered" | "routine" | "routine-off" | "remembered" | "let-go" | "asked" | "screen" | "changed";
export interface Happening { id: string; at: number; botId: string; kind: EventKind; text: string; talk: string | null; state?: RunState }
export interface State { version: 1; bots: Bot[]; routines: Routine[]; talks: Talk[]; events: Happening[] }

export interface ModelRow { providerId: string; model: string | null; name: string; source?: string }
export interface ServerRow { id: string; name: string }
export interface ToolRow { name: string; owner: string; gate: string }
/** A conversation as the list of conversations knows it. */
export interface TalkRow { id: string; title: string; status: string; updatedAt: string }
/** Something a conversation waits for: an answer to "may I?", or to a question. */
export interface Waiting { talk: string; /** `screen`: Geodesic asks, while it works for this bot. */ kind: "approval" | "question" | "screen"; callId: string; tool: string; permission: string; subject: string; canRemember: boolean; live: boolean }
/** How a run ended, and the bot's last words in it. */
export interface RunEnd { state: "done" | "waiting" | "failed" | "stopped"; text: string }

/** Geodesic, lent by the host while it is on. Whatever it asks goes to the person. */
export interface ScreenPort {
  work(text: string, by: string, signal: AbortSignal): Promise<{ ending: string; text: string }>;
  question(): { id: number; why?: string; what: string } | null;
  answer(id: number, yes: boolean): void;
}

export interface HostPorts {
  /** Null while Geodesic is off or not installed. */
  screen?(): ScreenPort | null;
  /** Which of these conversations cannot be opened any more. */
  broken?(ids: readonly string[]): Broken[];
  /** Real model calls are allowed here. */
  canRun: boolean;
  /** There is a model to call, a saved one or one given to this start of Xueness. */
  hasModel(): boolean;
  models(): ModelRow[];
  servers(): ServerRow[];
  /** Folders the person works in, offered for a bot. */
  folders(): string[];
  /** Checks a folder the person chose; throws when it is not permitted. */
  permitted(path: string): string;
  /** Makes a new folder for a bot of this name. */
  home(name: string): string;
  /** The next time a five-field schedule fires after `after`, in seconds. Throws when the schedule or the zone is wrong. */
  nextRun(cron: string, timeZone: string, after: number): number;
  create(input: { botId: string; text: string; root: string; title: string | null; model: ModelChoice | null }): Promise<string>;
  /** Adds the next message; false when the conversation cannot take one now. */
  send(talk: string, text: string): Promise<boolean>;
  run(talk: string, input: { rights: Rights; model: ModelChoice | null }): Promise<RunEnd>;
  stop(talk: string): Promise<void>;
  busy(talk: string): boolean;
  /** It is held up by a question to the person. */
  waits(talk: string): boolean;
  talks(ids: ReadonlySet<string>): Promise<TalkRow[]>;
  waiting(ids: ReadonlySet<string>): Promise<Waiting[]>;
  /** Changes whenever one of these conversations starts, ends or waits; cheap. */
  pulse(ids: ReadonlySet<string>): string;
}
export interface EnsembleOptions extends HostPorts { stateDir: string; enabled(): boolean; installed(): boolean; now?(): number }
