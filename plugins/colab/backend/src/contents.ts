/**
 * File transfer through the runtime's Jupyter Contents API (`<proxy>/api/contents/<path>`, proxy token as in
 * `kernel.ts`; google-colab-cli, Apache-2.0, uses the same endpoint with `PUT` for upload and `GET content=1` for
 * download).
 *
 * Upload is chunked: `PUT` with `format: "base64"` and `chunk: 1..n`, the last chunk of a multi-chunk file sent as
 * `-1` (Jupyter's large-file convention; the CLI itself sends a single `chunk: 1`). Chunks are 8 MiB, the file is
 * read piece by piece and capped at 2 GiB. Missing parent folders are created first (a save into a missing folder
 * is an HTTP 500 on a real runtime). Paths are relative to the runtime's `/`. Download is capped at 200 MiB.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename, posix } from "node:path";
import { ColabError, redactSecrets } from "./types.ts";
import { proxyHeaders, proxyUrl, type ProxyTarget } from "./kernel.ts";

export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 300_000;

export interface TransferOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  chunkBytes?: number;
  maxBytes?: number;
}

/** Absolute POSIX path on the runtime. A relative path lives under `/content`; `..` segments are refused. */
export function normalizeRemotePath(input: string | undefined, fallbackName: string): string {
  const raw = (input ?? "").trim();
  if (/[\0\r\n]/u.test(raw)) throw new ColabError(400, "远端路径包含非法字符", "invalid_remote_path");
  const slashed = raw.replace(/\\/gu, "/");
  if (slashed.split("/").includes("..")) throw new ColabError(400, "远端路径不能包含 ..", "invalid_remote_path");
  const name = fallbackName.replace(/[\0\r\n\\/]/gu, "_");
  if (slashed === "") return `/content/${name}`;
  const absolute = posix.normalize(slashed.startsWith("/") ? slashed : `/content/${slashed}`);
  return absolute.endsWith("/") ? `${absolute}${name}` : absolute;
}

function contentsPath(remote: string): string {
  return `/api/contents/${remote.replace(/^\/+/u, "").split("/").map(encodeURIComponent).join("/")}`;
}

async function call(target: ProxyTarget, method: string, remote: string, query: Record<string, string>, body: unknown, options: TransferOptions): Promise<Response> {
  const impl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    return await impl(proxyUrl(target, contentsPath(remote), query), {
      method,
      headers: { ...proxyHeaders(target), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch (error) {
    if (options.signal?.aborted) throw new ColabError(499, "已取消", "cancelled");
    throw new ColabError(502, `无法连接 Colab 运行时：${redactSecrets(error instanceof Error ? error.message : String(error))}`.slice(0, 300), "runtime_unreachable");
  }
}

function httpFailure(status: number, what: string, detail = ""): ColabError {
  if (status === 401 || status === 403) return new ColabError(404, "运行时不可用或访问令牌已失效", "runtime_gone");
  if (status === 404) return new ColabError(404, `${what}：远端文件或目录不存在`, "remote_not_found");
  const why = detail ? `：${redactSecrets(detail).slice(0, 200)}` : "";
  return new ColabError(502, `${what}失败（运行时返回 HTTP ${status}${why}）`, "runtime_error");
}

/** The Jupyter error text (`{"message": ...}`) of a failed response, if any; consumes the body. */
async function failureDetail(response: Response): Promise<string> {
  try {
    const body = JSON.parse(await response.text()) as { message?: unknown };
    return typeof body.message === "string" ? body.message : "";
  } catch {
    return "";
  }
}

/** Create the missing folders above `remote`: Jupyter's Contents API does not create parent folders on save. */
async function ensureParents(target: ProxyTarget, remote: string, options: TransferOptions, depth = 0): Promise<void> {
  const parent = posix.dirname(remote);
  if (parent === "/" || parent === "." || depth > 32) return;
  const probe = await call(target, "GET", parent, { content: "0" }, undefined, options);
  if (probe.ok) { await probe.arrayBuffer().catch(() => undefined); return; }
  if (probe.status !== 404) throw httpFailure(probe.status, "检查远端目录", await failureDetail(probe));
  await probe.arrayBuffer().catch(() => undefined);
  await ensureParents(target, parent, options, depth + 1);
  const made = await call(target, "PUT", parent, {}, { type: "directory" }, options);
  if (made.status !== 200 && made.status !== 201) throw httpFailure(made.status, "创建远端目录", await failureDetail(made));
  await made.arrayBuffer().catch(() => undefined);
}

export async function uploadFile(target: ProxyTarget, localPath: string, remotePath: string, options: TransferOptions = {}): Promise<{ bytes: number; chunks: number }> {
  const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
  const chunkBytes = options.chunkBytes ?? UPLOAD_CHUNK_BYTES;
  const stat = statSync(localPath);
  if (!stat.isFile()) throw new ColabError(400, "只能上传普通文件", "not_a_file");
  if (stat.size > maxBytes) throw new ColabError(413, `文件超过 ${Math.round(maxBytes / 1024 ** 3)} GiB 上限，请先压缩或拆分`, "file_too_large");
  const total = Math.max(1, Math.ceil(stat.size / chunkBytes));
  const name = basename(remotePath);
  await ensureParents(target, remotePath, options);
  const fd = openSync(localPath, "r");
  try {
    const buffer = Buffer.alloc(Math.min(chunkBytes, Math.max(1, stat.size)));
    for (let index = 1; index <= total; index += 1) {
      if (options.signal?.aborted) throw new ColabError(499, "已取消", "cancelled");
      let filled = 0;
      while (filled < buffer.length) {
        const read = readSync(fd, buffer, filled, buffer.length - filled, (index - 1) * chunkBytes + filled);
        if (read === 0) break;
        filled += read;
      }
      const chunk = total > 1 && index === total ? -1 : index;
      const response = await call(target, "PUT", remotePath, {}, {
        name, path: remotePath.replace(/^\/+/u, ""), type: "file", format: "base64",
        content: buffer.subarray(0, filled).toString("base64"), chunk,
      }, options);
      if (response.status !== 200 && response.status !== 201) throw httpFailure(response.status, "上传文件", await failureDetail(response));
      await response.arrayBuffer();
    }
  } finally {
    closeSync(fd);
  }
  return { bytes: stat.size, chunks: total };
}

export async function downloadFile(target: ProxyTarget, remotePath: string, options: TransferOptions = {}): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const tooLarge = (): ColabError => new ColabError(413, `文件超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 下载上限，请先在运行时上压缩或拆分后再下载`, "file_too_large");
  const response = await call(target, "GET", remotePath, { content: "1", format: "base64", type: "file" }, undefined, options);
  if (response.status !== 200) {
    await response.arrayBuffer().catch(() => undefined);
    throw httpFailure(response.status, "下载文件");
  }
  // base64 inflates by 4/3; allow some JSON overhead on top.
  const wireLimit = Math.ceil(maxBytes * 4 / 3) + 64 * 1024;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > wireLimit) throw tooLarge();
  const chunks: Buffer[] = [];
  let received = 0;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > wireLimit) { await reader.cancel().catch(() => undefined); throw tooLarge(); }
      chunks.push(Buffer.from(value));
    }
  }
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>; } catch { throw new ColabError(502, "运行时返回了无法解析的文件内容", "runtime_error"); }
  if (parsed["type"] === "directory") throw new ColabError(400, "远端路径是目录，不是文件", "is_directory");
  const content = parsed["content"];
  const data = parsed["format"] === "base64" && typeof content === "string" ? Buffer.from(content, "base64")
    : typeof content === "string" ? Buffer.from(content, "utf8")
      : content === undefined || content === null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(content), "utf8");
  if (data.length > maxBytes) throw tooLarge();
  return data;
}
