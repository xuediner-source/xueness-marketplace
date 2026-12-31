/** What the host lends the plugin, and the shapes the parts of the plugin hand each other. */
import type { Element } from "./lines.ts";

export type Dict = Record<string, unknown>;
export const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);

/** A refusal with a code and the words for it in both languages. */
export class GeodesicError extends Error {
  readonly status: number;
  readonly code: string;
  readonly zh: string;
  readonly en: string;
  constructor(status: number, code: string, zh: string, en: string) { super(en); this.name = "GeodesicError"; this.status = status; this.code = code; this.zh = zh; this.en = en; }
}

export interface Box { x: number; y: number; w: number; h: number }
export interface Win { id: string; title: string; app: string; bounds: Box; focused: boolean; minimized?: boolean; /** The program behind it, where the system says. */ exe?: string }
/** What to call the program: its own name, unless that is only the window's title again. */
export const programOf = (win: Pick<Win, "app" | "title" | "exe">): string => win.exe && (!win.app || win.app === win.title || win.title.endsWith(win.app)) ? win.exe : win.app;
/** One element as the computer-use plugin reads it. */
export interface Node {
  depth: number; role: string; label?: string; enabled?: boolean; point?: { x: number; y: number }; box?: Box; ref?: string; rid?: string;
  focused?: boolean; actions?: string[]; value?: string; toggle?: string; selected?: boolean; expanded?: boolean; password?: boolean;
}
export interface Look { window: Win; nodes: Node[]; truncated: boolean; dialog?: Win }
export interface Picture { pngBase64: string; width: number; height: number; bounds?: Box; blankFrame?: boolean }

/**
 * This computer, lent by the host. Input goes through the computer-use plugin, with its own limits (never a password field,
 * no typing into a terminal, nothing that runs as administrator); only this port may also work browser windows.
 */
export interface Desktop {
  readonly platform: string;
  /** Why nothing can be done here, or null. */
  problem(): { code: string; message: string } | null;
  windows(signal?: AbortSignal): Promise<Win[]>;
  look(windowId: string, signal?: AbortSignal): Promise<Look>;
  /** The screens there are; absent on a host that only shows windows. */
  displays?(signal?: AbortSignal): Promise<Display[]>;
  picture(options: { windowId?: string; displayId?: string; region?: { x: number; y: number; width: number; height: number } }, signal?: AbortSignal): Promise<Picture>;
  input(action: Dict, signal?: AbortSignal): Promise<Dict>;
  open(app: string, signal?: AbortSignal): Promise<{ name: string; windows: Win[] }>;
  /** Opens an https or mailto link, or one of the person's folders, with the program that belongs to it. */
  openLink(target: string): Promise<boolean>;
  /** Opens the system's own voice typing over the field that has the keyboard; absent where there is none. */
  dictate?(): Promise<void>;
  /** Xueness steps out of the way, so the window behind it is in front. */
  aside(): Promise<void>;
  /** The notice on the screen: who works the computer, and whether the person is waited for. */
  enter(phase: "look" | "act"): Promise<void>;
  leave(phase: "look" | "act"): void;
  end(): void;
  /** What the browser that opens links here is called, where the system says it. */
  browser?(): Promise<string | null>;
  /** The keys that bring the page up from any window, or null. */
  shortcut?(): string | null;
}

export interface ModelRow { providerId: string; model: string | null; name: string; source?: string; /** It takes pictures; null when nobody has said. */ image: boolean | null }
export interface ModelChoice { providerId: string; model: string | null }
export interface Message { role: "system" | "user" | "assistant"; content: string; /** PNG pictures, base64. */ images?: string[] }
export interface AskOptions { signal: AbortSignal; maxOutputTokens: number; /** Where the model lets one choose how long it thinks: rather short. */ quick?: boolean; onText(text: string): void }
/** What is done this moment, for the notice on the screen; `x` and `y` are a place of the screen. */
export interface Step { verb: "look" | "think" | "press" | "type" | "key" | "open" | "scroll" | "drag" | "wait"; name?: string; x?: number; y?: number }

export interface HostPorts {
  desktop(): Desktop | null;
  models(): ModelRow[];
  /** One request without tools, its words handed on as they come. Absent where real model calls are not allowed. */
  ask?(model: ModelChoice | null, messages: Message[], options: AskOptions): Promise<{ text: string; finish: string | null }>;
}
export interface GeodesicOptions extends HostPorts { stateDir: string; enabled(): boolean; installed(): boolean }

/** A screen, in the same points as the frames of the windows. */
export interface Display { id: string; bounds: { x: number; y: number; w: number; h: number }; primary?: boolean }

/** What the model is shown this turn, and what the gate looks things up in. */
export interface Screen {
  window: Win;
  /** The window that owns this one, when it is a dialog. */
  dialogOf: string | null;
  elements: readonly Element[];
  truncated: boolean;
  /** Size of the picture, and how many points of the window one of its pixels is. */
  width: number; height: number; scaleX: number; scaleY: number;
  /** Where the picture's corner lies, in points of the window: not at its own corner when the picture shows the whole screen. */
  originX: number; originY: number;
  /** The screen the picture shows all of; null for a picture of the window alone. */
  display: Display | null;
  picture: Picture | null;
  others: readonly Win[];
  at: number;
}
