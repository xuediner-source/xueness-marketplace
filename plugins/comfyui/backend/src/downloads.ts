/**
 * Large downloads: model files and the official Windows build. Each needs the user's confirmation first (the panel
 * shows source, size, licence and free space). A broken download goes on where it stopped, and a file only gets its
 * real name after its SHA-256 matches, so ComfyUI never sees half a model.
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { once } from "node:events";
import { ComfyError, GB, text, type Dict, type Text } from "./types.ts";
import { askSite, noHeaders, publicAddress, type HeadersFor } from "./web.ts";

export type DownloadState = "waiting" | "running" | "checking" | "done" | "failed" | "cancelled";
export interface DownloadItem {
  name: string; url: string; bytes: number; sha256: string; target: string; folder: string;
  /** A last look at the finished part file, after its SHA-256 matched. When it throws, the file is removed. */
  check?(path: string): Promise<void>;
}
export interface Download extends DownloadItem {
  id: string;
  state: DownloadState;
  received: number;
  /** Bytes per second over the last moments. */
  speed: number;
  problem: { code: string; text: Text } | null;
}

/** Where files may come from: the sites of the built-in lists, of the official templates and of the LoRA market. */
const HOSTS: readonly RegExp[] = [/^huggingface\.co$/u, /(?:^|\.)hf\.co$/u, /^cdn-lfs[\w-]*\.huggingface\.co$/u, /^github\.com$/u, /^(?:objects|release-assets)\.githubusercontent\.com$/u, /^cdn\.comfy\.org$/u, /^civitai\.com$/u, /^(?:www\.)?modelscope\.cn$/u];
export const allowedSource = (url: string): boolean => publicAddress(url) !== null && HOSTS.some((host) => host.test(new URL(url).hostname));
/** Leave the disk some room: a full system disk breaks more than a download. */
const SPARE = 2 * GB;
export function freeSpace(path: string): number | null {
  for (let at = resolve(path); ; at = dirname(at)) {
    try { const stat = statfsSync(at); return stat.bavail * stat.bsize; } catch { if (dirname(at) === at) return null; }
  }
}
/** The same without holding anything up: the drive may be asleep. */
export async function roomOn(path: string): Promise<number | null> {
  for (let at = resolve(path); ; at = dirname(at)) {
    try { const stat = await statfs(at); return stat.bavail * stat.bsize; } catch { if (dirname(at) === at) return null; }
  }
}
export const inside = (root: string, path: string): boolean => { const tail = relative(resolve(root), resolve(path)); return tail !== "" && !tail.startsWith("..") && !isAbsolute(tail); };

export async function digest(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024, signal })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export class Downloads {
  private readonly list: Download[] = [];
  private readonly aborts = new Map<string, AbortController>();
  private readonly changed: () => void;
  private readonly fetcher: typeof fetch;
  private readonly headers: HeadersFor;
  private busy = false;
  private closed = false;
  onDone: (item: Download) => void = () => undefined;

  /** `headers`: the user's own key for a site, told only when it asks. */
  constructor(changed: () => void, fetcher: typeof fetch = fetch, headers: HeadersFor = noHeaders) { this.changed = changed; this.fetcher = fetcher; this.headers = headers; }

  view(): Dict[] { return this.list.map(({ url, target, sha256: _sha, check: _check, ...row }) => ({ ...row, target, source: new URL(url).hostname })); }
  get running(): boolean { return this.list.some((row) => ["waiting", "running", "checking"].includes(row.state)); }

  /** Queue files one after another. Refused as a whole when the disk cannot hold them. */
  add(items: readonly DownloadItem[]): Download[] {
    const fresh = items.filter((item) => !this.list.some((row) => row.target === item.target && ["waiting", "running", "checking"].includes(row.state)) && !existsSync(item.target));
    for (const item of fresh) if (!allowedSource(item.url)) throw new ComfyError(400, "bad_source", `不从这个地址下载：${item.url.slice(0, 120)}`, `Files are not downloaded from this address: ${item.url.slice(0, 120)}`);
    const need = fresh.reduce((sum, item) => sum + Math.max(0, item.bytes - partSize(item.target)), 0), room = fresh[0] ? freeSpace(fresh[0].target) : null;
    if (room !== null && need + SPARE > room) throw new ComfyError(507, "disk_full", `磁盘空间不够：要 ${(need / GB).toFixed(1)} GB，只剩 ${(room / GB).toFixed(1)} GB`, `Not enough disk space: ${(need / GB).toFixed(1)} GB needed, ${(room / GB).toFixed(1)} GB free`, { need, room });
    const rows = fresh.map((item): Download => ({ ...item, id: randomUUID(), state: "waiting", received: partSize(item.target), speed: 0, problem: null }));
    for (const row of rows) { const old = this.list.findIndex((item) => item.target === row.target); if (old >= 0) this.list.splice(old, 1); this.list.push(row); }
    void this.work();
    this.changed();
    return rows;
  }
  cancel(id: string): void {
    const row = this.list.find((item) => item.id === id);
    if (!row) throw new ComfyError(404, "unknown_download", "没有这个下载", "There is no such download");
    if (row.state === "waiting") row.state = "cancelled";
    this.aborts.get(id)?.abort();
    this.changed();
  }
  /** Forget a finished entry; a cancelled one also gives its space back. */
  clear(id: string): void {
    const at = this.list.findIndex((item) => item.id === id), row = this.list[at];
    if (!row || ["waiting", "running", "checking"].includes(row.state)) return;
    if (row.state === "cancelled") rmSync(`${row.target}.part`, { force: true });
    this.list.splice(at, 1);
    this.changed();
  }
  close(): void { this.closed = true; for (const abort of this.aborts.values()) abort.abort(); }

  private async work(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { for (let row = this.next(); row; row = this.next()) await this.run(row); } finally { this.busy = false; }
  }
  private next(): Download | undefined { return this.closed ? undefined : this.list.find((row) => row.state === "waiting"); }

  private async run(row: Download): Promise<void> {
    const abort = new AbortController();
    this.aborts.set(row.id, abort);
    const fail = (code: string, zh: string, en: string): void => { row.state = "failed"; row.problem = { code, text: text(zh, en) }; };
    row.state = "running"; row.problem = null;
    try {
      mkdirSync(dirname(row.target), { recursive: true });
      for (let attempt = 0; ; attempt += 1) {
        try { await this.fetchRest(row, abort.signal); break; }
        catch (error) {
          if (abort.signal.aborted || error instanceof ComfyError || attempt >= 4) throw error;
          await new Promise((done) => { setTimeout(done, 1000 * 2 ** attempt); });
        }
      }
      row.state = "checking"; row.speed = 0;
      this.changed();
      if (row.sha256 && await digest(`${row.target}.part`, abort.signal) !== row.sha256) {
        rmSync(`${row.target}.part`, { force: true });
        row.received = 0;
        fail("bad_checksum", "文件内容和官方的不一致，已经删掉。请再下载一次", "The file does not match the official one and was removed. Download it again");
      } else {
        try { await row.check?.(`${row.target}.part`); } catch (error) { rmSync(`${row.target}.part`, { force: true }); row.received = 0; throw error; }
        if (abort.signal.aborted) throw new Error("cancelled");
        renameSync(`${row.target}.part`, row.target);
        row.state = "done"; row.received = row.bytes;
        this.onDone(row);
      }
    } catch (error) {
      if (abort.signal.aborted) row.state = "cancelled";
      else if (error instanceof ComfyError) fail(error.code, error.text.zh, error.text.en);
      else if (["ENOSPC", "EDQUOT"].includes((error as NodeJS.ErrnoException).code ?? "")) fail("disk_full", "磁盘满了，下载停在这里，腾出空间后可以继续", "The disk is full; free some space and go on from here");
      else if (["EACCES", "EPERM", "EROFS"].includes((error as NodeJS.ErrnoException).code ?? "")) fail("no_permission", "没有权限写进这个文件夹", "This folder cannot be written to");
      else fail("network", "网络断了，已经下载的部分会保留，可以继续", "The connection broke; what was downloaded is kept and you can go on");
    } finally { this.aborts.delete(row.id); row.speed = 0; this.changed(); }
  }

  private async fetchRest(row: Download, signal: AbortSignal): Promise<void> {
    const part = `${row.target}.part`;
    let from = partSize(row.target);
    if (from > row.bytes && row.bytes > 0) { rmSync(part, { force: true }); from = 0; }
    row.received = from;
    if (from === row.bytes && from > 0) return;
    const response = await this.follow(row, { signal, ...(from > 0 ? { headers: { range: `bytes=${from}-` } } : {}) });
    if (response.status === 401 || response.status === 403) throw new ComfyError(403, "needs_account", "这个文件要先在它的网页上登录并同意条款，请用浏览器下载后放进模型文件夹", "This file needs an account that accepted its terms. Download it in a browser and put it in the model folder");
    if (response.status === 404) throw new ComfyError(404, "file_gone", "网上已经没有这个文件", "The file is no longer online");
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const resumed = response.status === 206;
    if (!resumed) { from = 0; row.received = 0; }
    if (!row.bytes) row.bytes = from + Number(response.headers.get("content-length") ?? 0);
    const file = createWriteStream(part, { flags: resumed ? "a" : "w" });
    // One listener for the whole file: a new one for every pause would pile up over a long download.
    const broken = once(file, "error").then(([error]) => { throw error; });
    broken.catch(() => undefined);
    let mark = Date.now(), counted = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (!file.write(chunk)) await Promise.race([once(file, "drain"), broken]);
        row.received += chunk.byteLength; counted += chunk.byteLength;
        const now = Date.now();
        if (now - mark >= 700) { row.speed = Math.round(counted / ((now - mark) / 1000)); mark = now; counted = 0; this.changed(); }
      }
    } finally { await new Promise<void>((done, failed) => { file.once("error", failed); file.end(() => { done(); }); }); }
    if (row.bytes && row.received < row.bytes) throw new Error("the connection ended early");
  }
  /**
   * Redirects are followed by hand. Sites change where they store files whenever they like, so a file that is checked
   * against a digest afterwards may come from wherever its site sends us; any other one only from known storage.
   */
  private async follow({ url, sha256, check }: Download, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    for (let hop = 0, at = url; hop < 6; hop += 1) {
      if (!(hop > 0 && (sha256 || check) ? publicAddress(at) : allowedSource(at))) throw new ComfyError(400, "bad_source", "下载地址转到了不认识的网站，已经停下", "The download was sent on to an unknown site, so it was stopped");
      const response = await askSite(this.fetcher, at, { ...init, redirect: "manual" }, this.headers), next = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !next) return response;
      await response.body?.cancel();
      at = new URL(next, at).href;
    }
    throw new Error("too many redirects");
  }
}
const partSize = (target: string): number => { try { return statSync(`${target}.part`).size; } catch { return 0; } };
export const joinInside = (root: string, ...parts: string[]): string => {
  const path = join(root, ...parts);
  if (!inside(root, path)) throw new ComfyError(400, "bad_path", "文件路径不在模型文件夹里", "The path is outside the model folder");
  return path;
};
