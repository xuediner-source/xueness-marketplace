/**
 * The event connection to ComfyUI (`/ws`). It reconnects by itself with the same client id, so ComfyUI goes on
 * sending this plugin's events after a break; whoever listens is told, and reads the queue again to catch up.
 */
import { isDict, type Dict } from "./types.ts";

export interface LiveEvents {
  /** A JSON event: its type and data. */
  onEvent(type: string, data: Dict): void;
  /** A picture of the work in progress. */
  onPreview(preview: { jobId: string | null; nodeId: string | null; mime: string; bytes: Buffer }): void;
  onOpen(): void;
  onClose(): void;
}

const RETRY_MS = [500, 1000, 2000, 4000, 8000] as const;
/** A ComfyUI that is still loading takes the connection and says nothing; then another try is better than waiting on. */
const OPEN_MS = 10_000;
const PREVIEW = 1, PREVIEW_WITH_FACTS = 4, MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

/** Binary messages: a big-endian event number, then a picture, with a JSON block before it in the newer form. */
export function readPreview(bytes: Buffer): { jobId: string | null; nodeId: string | null; mime: string; bytes: Buffer } | null {
  if (bytes.length < 12 || bytes.length > MAX_PREVIEW_BYTES) return null;
  const kind = bytes.readUInt32BE(0);
  if (kind === PREVIEW) return { jobId: null, nodeId: null, mime: bytes.readUInt32BE(4) === 2 ? "image/png" : "image/jpeg", bytes: bytes.subarray(8) };
  if (kind !== PREVIEW_WITH_FACTS) return null;
  const length = bytes.readUInt32BE(4);
  if (8 + length > bytes.length) return null;
  try {
    const facts: unknown = JSON.parse(bytes.toString("utf8", 8, 8 + length));
    if (!isDict(facts)) return null;
    const name = (key: string): string | null => typeof facts[key] === "string" ? facts[key] as string : null;
    return { jobId: name("prompt_id"), nodeId: name("display_node_id") ?? name("node_id"), mime: name("image_type") === "image/png" ? "image/png" : "image/jpeg", bytes: bytes.subarray(8 + length) };
  } catch { return null; }
}

export class LiveSocket {
  private socket: WebSocket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private patience: NodeJS.Timeout | null = null;
  private attempt = 0;
  private wanted = false;
  private readonly port: number;
  private readonly clientId: string;
  private readonly events: LiveEvents;
  connected = false;

  constructor(port: number, clientId: string, events: LiveEvents) { this.port = port; this.clientId = clientId; this.events = events; }

  open(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.connect();
  }
  close(): void {
    this.wanted = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.patience) clearTimeout(this.patience);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    try { socket?.close(); } catch { /* already closing */ }
  }

  /** ComfyUI answers: do not wait for the next try. */
  nudge(): void { if (this.wanted && this.timer) { clearTimeout(this.timer); this.timer = null; this.attempt = 0; this.connect(); } }

  private connect(): void {
    const socket = new WebSocket(`ws://127.0.0.1:${this.port}/ws?clientId=${encodeURIComponent(this.clientId)}`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    const mine = (): boolean => this.socket === socket;
    const lost = (): void => {
      if (!mine()) return;
      if (this.patience) clearTimeout(this.patience);
      const had = this.connected;
      this.connected = false;
      this.socket = null;
      if (had) this.events.onClose();
      if (!this.wanted) return;
      const wait = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!;
      this.attempt += 1;
      this.timer = setTimeout(() => { this.timer = null; if (this.wanted) this.connect(); }, wait).unref();
    };
    this.patience = setTimeout(() => { if (mine() && !this.connected) { lost(); try { socket.close(); } catch { /* never opened */ } } }, OPEN_MS).unref();
    socket.addEventListener("open", () => {
      if (!mine()) return;
      if (this.patience) clearTimeout(this.patience);
      this.attempt = 0;
      this.connected = true;
      // Ask for previews that say which job and node they belong to. It must be the first message.
      socket.send(JSON.stringify({ type: "feature_flags", data: { supports_preview_metadata: true } }));
      this.events.onOpen();
    });
    socket.addEventListener("message", (event) => {
      if (!mine()) return;
      if (typeof event.data === "string") {
        let message: unknown;
        try { message = JSON.parse(event.data); } catch { return; }
        if (isDict(message) && typeof message.type === "string") this.events.onEvent(message.type, isDict(message.data) ? message.data : {});
      } else if (event.data instanceof ArrayBuffer) {
        const preview = readPreview(Buffer.from(event.data));
        if (preview) this.events.onPreview(preview);
      }
    });
    socket.addEventListener("error", () => { /* "close" follows and decides about trying again */ });
    socket.addEventListener("close", lost);
  }
}
