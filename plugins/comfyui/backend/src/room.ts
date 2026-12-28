/**
 * One graphics card for two kinds of models. A text model on this computer and the models that draw rarely fit onto it
 * together, so they take turns: ComfyUI lets go before words are written, and the text model before anything is drawn.
 * Where there is room for both, nobody is sent away. The host knows the model servers; an older one says nothing about
 * them, and then everything stays as it was.
 */
import type { TextModel } from "./store.ts";
import type { Studio } from "./studio.ts";
import { ComfyError, GB, text, type Text } from "./types.ts";

export interface LocalHold { name: string; server: string; bytes: number | null; yields: boolean }
/** What the host knows of the model servers on this computer (its providers plugin, local-room.ts). */
export interface LocalPort {
  holds(): Promise<LocalHold[]>;
  release(): Promise<{ released: string[]; stayed: LocalHold[] }>;
  near(model: TextModel | null): Promise<{ name: string; server: string; bytes: number | null; loaded: boolean; closed: boolean } | null>;
  open(model: TextModel | null): Promise<boolean>;
}

/** GB beside the models themselves, and how much more than its file a text model takes with its memory of the conversation. */
const SLACK = 1.5, CONTEXT = 1.15, LOOK_MS = 300, SETTLE_MS = 500, REST_MS = 5 * 60_000;
const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
const named = (rows: readonly LocalHold[]): string => [...new Set(rows.map((row) => row.name))].join("、");

export class Room {
  private readonly studio: Studio;
  private readonly port: () => LocalPort | undefined;
  /** What everybody waits for right now. */
  doing: Text | null = null;
  /** Models that could not be sent away before the last drawing. */
  stayed: LocalHold[] = [];
  /** Questions to a text model on this computer that are not answered yet. */
  private speaking = 0;
  /** A text model had to go for ComfyUI, so ComfyUI goes as well when it has nothing left to do. */
  private owed = false;
  private resting: NodeJS.Timeout | null = null;
  constructor(studio: Studio, port: () => LocalPort | undefined) { this.studio = studio; this.port = port; }

  private say(doing: Text | null): void { this.doing = doing; this.studio.changed(); }
  private get over(): boolean { return this.studio.closed || this.studio.thoughts.signal?.aborted === true; }
  /** Whether a text model of this size finds room beside what ComfyUI holds. */
  private async beside(bytes: number | null): Promise<boolean> {
    const { client } = this.studio.engine;
    if (!client) return true;
    const open = (await client.probe())?.device?.vramOpen ?? null;
    return bytes !== null && open !== null && open / GB > bytes / GB * CONTEXT + SLACK;
  }

  /** Makes room for a question to a text model, opens its server when it is closed, and gives back what ends it. */
  async forWords(model: TextModel | null): Promise<() => void> {
    const local = this.port(), near = local ? await local.near(model).catch(() => null) : null;
    if (!local || !near) return () => undefined;
    const { studio } = this;
    try {
      if (!near.loaded) {
        if (!await this.beside(near.bytes)) {
          if (studio.jobs.active().length) this.say(text("等手上的画完，再请文本模型上场", "Waiting for the drawing to end before the text model comes on"));
          while (studio.jobs.active().length && !this.over) await pause(LOOK_MS);
          if (studio.engine.client && !this.over) { await studio.engine.client.freeMemory().catch(() => undefined); await pause(SETTLE_MS); }
        }
        this.say(near.closed ? text(`正在打开 ${near.server}`, `Opening ${near.server}`) : text(`正在请「${near.name}」上场`, `Getting "${near.name}" ready`));
        if (!this.over && !await local.open(model)) throw new ComfyError(409, "local_closed", `${near.server} 没有开着，也没能替你打开，先把它启动`, `${near.server} is closed and could not be opened; start it first`);
      }
    } finally { this.say(null); }
    this.speaking += 1;
    let ended = false;
    return () => { if (!ended) { ended = true; this.speaking -= 1; } };
  }

  /** Makes room for a drawing. `need`: GB it takes when its models stay on the card; null when nobody knows. */
  async forPictures(need: number | null): Promise<void> {
    const local = this.port();
    if (!local) return;
    if (this.resting) { clearTimeout(this.resting); this.resting = null; }
    if (this.speaking) this.say(text("等文本模型说完再画", "Waiting for the text model to finish"));
    while (this.speaking && !this.studio.closed) await pause(LOOK_MS);
    const holds = await local.holds().catch((): LocalHold[] => []), { vram } = await this.studio.machine(), held = holds.every((row) => row.bytes !== null) ? holds.reduce((sum, row) => sum + row.bytes!, 0) / GB * CONTEXT : null;
    if (!holds.length || vram !== null && need !== null && held !== null && held + need + SLACK <= vram) { this.stayed = []; this.say(null); return; }
    this.say(text(`正在请「${named(holds)}」让出显存`, `Asking "${named(holds)}" to make room`));
    try { const { released, stayed } = await local.release(); this.stayed = stayed; this.owed ||= released.length > 0; } catch { this.stayed = holds; } finally { this.say(null); }
  }

  /** ComfyUI goes when a text model had to go for it and nothing is left to draw: at once after a chat, which needs that model again, otherwise after a while. */
  rest(now: boolean): void {
    if (!this.owed || this.studio.jobs.active().length) return;
    const go = (): void => { this.resting = null; if (!this.owed || this.studio.closed || this.studio.jobs.active().length) return; this.owed = false; void this.studio.engine.client?.freeMemory().catch(() => undefined); };
    if (now) { go(); return; }
    this.resting ??= setTimeout(go, REST_MS);
    this.resting.unref();
  }
  close(): void { if (this.resting) clearTimeout(this.resting); }
  view(): { doing: Text | null; stayed: string[] } { return { doing: this.doing, stayed: [...new Set(this.stayed.map((row) => `${row.name}（${row.server}）`))] }; }
}
