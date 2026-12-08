/**
 * Minimal RFC 6455 WebSocket client built on `node:net` / `node:tls` (Node's global WebSocket cannot set request
 * headers, which Colab's runtime proxy needs).
 *
 * Supports custom request headers (no Origin is ever added), client masking, text and binary messages, fragmented
 * messages, ping -> pong, the close handshake, a maximum message size and an abort signal. Error messages never
 * contain the request URL, so a query-string token cannot leak through them.
 */
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const DEFAULT_MAX_MESSAGE = 64 * 1024 * 1024;
const MAX_HANDSHAKE_BYTES = 64 * 1024;

export interface WsOptions {
  /** `ws://` or `wss://` URL, query string included. */
  url: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  maxMessageBytes?: number;
  connectTimeoutMs?: number;
}

export interface WsEvents {
  message: [data: Buffer, isBinary: boolean];
  close: [code: number, reason: string];
  error: [error: Error];
}

export class WsClient extends EventEmitter {
  private socket: Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentSize = 0;
  private fragmentBinary = false;
  private closeSent = false;
  private closed = false;
  private readonly maxMessage: number;

  private readonly options: WsOptions;

  private constructor(options: WsOptions) {
    super();
    this.options = options;
    this.maxMessage = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE;
  }

  /** Open the connection; resolves after a valid `101 Switching Protocols` answer. */
  static connect(options: WsOptions): Promise<WsClient> {
    const client = new WsClient(options);
    return client.open().then(() => client);
  }

  get isOpen(): boolean { return this.socket !== null && !this.closed && !this.closeSent; }

  private open(): Promise<void> {
    const { options } = this;
    return new Promise<void>((resolve, reject) => {
      let url: URL;
      try { url = new URL(options.url); } catch { return reject(new Error("invalid WebSocket URL")); }
      if (url.protocol !== "ws:" && url.protocol !== "wss:") return reject(new Error("WebSocket URL must be ws:// or wss://"));
      const secure = url.protocol === "wss:";
      const port = url.port ? Number(url.port) : secure ? 443 : 80;
      const host = url.hostname.replace(/^\[|\]$/gu, "");
      const key = randomBytes(16).toString("base64");
      const lines = [
        `GET ${url.pathname || "/"}${url.search} HTTP/1.1`,
        `Host: ${url.host}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
      ];
      for (const [name, value] of Object.entries(options.headers ?? {})) {
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(name) || /[\r\n\0]/u.test(value)) return reject(new Error("invalid WebSocket header"));
        if (/^(?:host|upgrade|connection|origin|sec-websocket-.*)$/iu.test(name)) continue;
        lines.push(`${name}: ${value}`);
      }
      const expected = createHash("sha1").update(key + GUID).digest("base64");
      let settled = false;
      let deferred = false;
      let head = Buffer.alloc(0);
      const fail = (error: Error): void => {
        if (settled) { this.emitError(error); return; }
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      };
      const socket: Socket = secure
        ? tlsConnect({ host, port, servername: /^[\d.]+$|:/u.test(host) ? undefined : host })
        : netConnect({ host, port });
      this.socket = socket;
      const timer = setTimeout(() => fail(new Error("WebSocket connect timed out")), options.connectTimeoutMs ?? 30_000);
      timer.unref();
      const onAbort = (): void => { fail(new Error("WebSocket aborted")); this.finish(1006, "aborted"); };
      if (options.signal?.aborted) return onAbort();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      socket.once(secure ? "secureConnect" : "connect", () => { socket.write(`${lines.join("\r\n")}\r\n\r\n`); });
      socket.on("error", (error) => fail(new Error(`WebSocket connection error: ${error.message}`)));
      socket.on("close", () => { this.finish(1006, "connection closed"); if (!settled) fail(new Error("WebSocket closed during handshake")); });
      socket.on("data", (chunk: Buffer) => {
        if (settled) {
          // While the bytes that came with the handshake wait for their deferred delivery, later chunks (a TLS
          // socket emits one per record, often in the same tick) queue behind them so the frame stream stays in order.
          if (deferred) this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
          else this.onData(chunk);
          return;
        }
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf("\r\n\r\n");
        if (end < 0) { if (head.length > MAX_HANDSHAKE_BYTES) fail(new Error("WebSocket handshake too large")); return; }
        const text = head.subarray(0, end).toString("latin1");
        const status = /^HTTP\/1\.1 (\d{3})/u.exec(text)?.[1];
        const accept = /^sec-websocket-accept:\s*(.+)$/imu.exec(text)?.[1]?.trim();
        if (status !== "101") return fail(new Error(`WebSocket upgrade refused (HTTP ${status ?? "?"})`));
        if (accept !== expected) return fail(new Error("WebSocket handshake failed (bad accept key)"));
        settled = true;
        clearTimeout(timer);
        resolve();
        const rest = head.subarray(end + 4);
        head = Buffer.alloc(0);
        // Bytes that arrived with the handshake (an SSH banner, say) are delivered after the caller had a chance to
        // attach its message listener.
        if (rest.length > 0) {
          deferred = true;
          this.buffer = Buffer.from(rest);
          setImmediate(() => { deferred = false; this.onData(Buffer.alloc(0)); });
        }
      });
    });
  }

  private emitError(error: Error): void { if (this.listenerCount("error") > 0) this.emit("error", error); }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    if (chunk.length > 0) this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      const b0 = this.buffer[0]!, b1 = this.buffer[1]!;
      const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      if ((b0 & 0x70) !== 0) return this.protocolError(1002, "reserved bits set");
      let length = b1 & 0x7f, offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2); offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(this.maxMessage)) return this.protocolError(1009, "message too big");
        length = Number(big); offset = 10;
      }
      const control = opcode >= 0x8;
      if (control && (!fin || length > 125)) return this.protocolError(1002, "bad control frame");
      if (length > this.maxMessage || this.fragmentSize + length > this.maxMessage) return this.protocolError(1009, "message too big");
      const maskLength = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLength + length) return;
      let payload = this.buffer.subarray(offset + maskLength, offset + maskLength + length);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const copy = Buffer.from(payload);
        for (let i = 0; i < copy.length; i += 1) copy[i] = copy[i]! ^ mask[i % 4]!;
        payload = copy;
      } else {
        payload = Buffer.from(payload);
      }
      this.buffer = this.buffer.subarray(offset + maskLength + length);
      if (!this.handleFrame(fin, opcode, payload)) return;
    }
  }

  /** Returns false when the connection ended and parsing must stop. */
  private handleFrame(fin: boolean, opcode: number, payload: Buffer): boolean {
    switch (opcode) {
      case 0x0: case 0x1: case 0x2: {
        if (opcode === 0x0 && this.fragments.length === 0) { this.protocolError(1002, "unexpected continuation"); return false; }
        if (opcode !== 0x0 && this.fragments.length > 0) { this.protocolError(1002, "interleaved data frames"); return false; }
        if (opcode !== 0x0) this.fragmentBinary = opcode === 0x2;
        this.fragments.push(payload);
        this.fragmentSize += payload.length;
        if (fin) {
          const data = this.fragments.length === 1 ? this.fragments[0]! : Buffer.concat(this.fragments);
          const binary = this.fragmentBinary;
          this.fragments = []; this.fragmentSize = 0;
          this.emit("message", data, binary);
        }
        return true;
      }
      case 0x8: {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
        if (!this.closeSent) this.sendFrame(0x8, payload.length >= 2 ? payload.subarray(0, 2) : Buffer.alloc(0));
        this.closeSent = true;
        this.finish(code, reason);
        return false;
      }
      case 0x9: this.sendFrame(0xa, payload); return true;
      case 0xa: return true;
      default: this.protocolError(1002, "unknown opcode"); return false;
    }
  }

  private protocolError(code: number, reason: string): void {
    this.emitError(new Error(`WebSocket protocol error: ${reason}`));
    this.close(code, reason);
    this.finish(code, reason);
  }

  private sendFrame(opcode: number, payload: Buffer): void {
    const socket = this.socket;
    if (!socket || socket.destroyed || !socket.writable) return;
    const mask = randomBytes(4);
    let header: Buffer;
    if (payload.length < 126) header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
    const body = Buffer.from(payload);
    for (let i = 0; i < body.length; i += 1) body[i] = body[i]! ^ mask[i % 4]!;
    socket.write(Buffer.concat([header, mask, body]));
  }

  sendText(text: string): void { if (this.isOpen) this.sendFrame(0x1, Buffer.from(text, "utf8")); }
  sendBinary(data: Uint8Array): void { if (this.isOpen) this.sendFrame(0x2, Buffer.from(data)); }
  ping(data: Uint8Array = new Uint8Array(0)): void { if (this.isOpen) this.sendFrame(0x9, Buffer.from(data).subarray(0, 125)); }

  /** Start the close handshake; the socket is destroyed after the peer answers or after a short grace period. */
  close(code = 1000, reason = ""): void {
    if (this.closed || this.closeSent) return;
    this.closeSent = true;
    const text = Buffer.from(reason, "utf8").subarray(0, 120);
    const body = Buffer.alloc(2 + text.length);
    body.writeUInt16BE(code, 0);
    text.copy(body, 2);
    this.sendFrame(0x8, body);
    const timer = setTimeout(() => this.finish(code, reason), 2000);
    timer.unref();
  }

  /** Drop the connection immediately. */
  terminate(): void { this.finish(1006, "terminated"); }

  private finish(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.socket?.destroy();
    this.emit("close", code, reason);
  }
}
