/**
 * What a ComfyUI prints that stays when Xueness closes. It writes into a file: a pipe would have no reader any more, and
 * the next line it prints would fail, in the middle of a picture.
 */
import { closeSync, openSync, readSync, statSync, truncateSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

const POLL_MS = 300, CHUNK = 64 * 1024, TOO_LONG = 32 * 1024 * 1024;

export class RunLog {
  private readonly path: string;
  private readonly line: (text: string) => void;
  private decoder = new StringDecoder("utf8");
  private at = 0;
  private rest = "";
  private timer: NodeJS.Timeout | null = null;

  constructor(path: string, line: (text: string) => void) { this.path = path; this.line = line; }

  /** A handle for the new process, on an empty file. Whoever opened it closes it once the process has its own. */
  handle(): number { closeSync(openSync(this.path, "w")); this.at = 0; return openSync(this.path, "a"); }
  /** Goes on reading; `recent`: only the end of what an earlier run left. */
  follow(recent = false): void {
    if (recent) try { this.at = Math.max(0, statSync(this.path).size - CHUNK / 4); } catch { this.at = 0; }
    this.timer ??= setInterval(() => { this.drain(); }, POLL_MS).unref();
    this.drain();
  }
  drain(): void {
    let file: number | null = null;
    try {
      const { size } = statSync(this.path);
      if (size < this.at) this.at = 0;
      if (size === this.at) return;
      file = openSync(this.path, "r");
      const bytes = Buffer.alloc(CHUNK);
      for (let read = 1; read > 0 && this.at < size;) { read = readSync(file, bytes, 0, CHUNK, this.at); this.at += read; this.feed(this.decoder.write(bytes.subarray(0, read))); }
      if (size > TOO_LONG) { truncateSync(this.path, 0); this.at = 0; }
    } catch { /* read again next time */ } finally { if (file !== null) closeSync(file); }
  }
  private feed(text: string): void { const lines = (this.rest + text).split(/\r?\n|\r/u); this.rest = lines.pop() ?? ""; for (const line of lines) this.line(line); }
  close(): void { if (this.timer) { clearInterval(this.timer); this.drain(); } this.timer = null; if (this.rest) this.line(this.rest); this.rest = ""; }
}
