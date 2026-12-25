/**
 * What a safetensors file holds, read from its header alone: the header names every tensor with its shape, so neither
 * the weights nor any code is ever touched. For files on this disk and for files that are still on a site.
 */
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { ComfyError, isDict, type Dict } from "./types.ts";
import { askSite, noHeaders, publicAddress, type HeadersFor } from "./web.ts";

const MAX_HEADER = 32 * 1024 * 1024, FIRST = 256 * 1024, MAX_HOPS = 5;
const notOne = (): ComfyError => new ComfyError(422, "not_safetensors", "这不是 safetensors 文件，不能装", "This is not a safetensors file and can not be installed");
const broken = (): ComfyError => new ComfyError(422, "broken_file", "这个文件坏了、不完整，或者藏了多余的内容", "This file is damaged, incomplete, or hides extra content");
const gone = (): ComfyError => new ComfyError(404, "file_gone", "这个文件已经不在了", "This file is no longer there");
const account = (): ComfyError => new ComfyError(403, "needs_account", "这个文件要登录网站才能下载", "The site only gives this file to signed-in accounts");

export interface Tensor { name: string; dtype: string; shape: number[] }
export interface Contents { tensors: Tensor[]; meta: Dict; /** SHA-256 of the header. */ digest: string; bytes: number }

interface Slice { bytes: Buffer; total: number }
type Reader = (from: number, length: number) => Promise<Slice>;

/** Header bytes and the length of the whole file. */
async function header(read: Reader): Promise<{ bytes: Buffer; json: Dict; total: number }> {
  const start = await read(0, FIRST);
  if (start.bytes.length < 10) throw notOne();
  const length = Number(start.bytes.readBigUInt64LE(0));
  // A pickle or a web page gives a nonsense length here.
  if (length < 2 || length > MAX_HEADER || start.bytes[8] !== 0x7b) throw notOne();
  const end = 8 + length;
  if (end > start.total) throw broken();
  const rest = end > start.bytes.length ? await read(start.bytes.length, end - start.bytes.length) : null;
  if (rest && rest.total !== start.total) throw broken();
  const bytes = Buffer.concat(rest ? [start.bytes, rest.bytes] : [start.bytes]).subarray(0, end);
  if (bytes.length !== end) throw broken();
  let json: unknown;
  try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8))); } catch { throw notOne(); }
  if (!isDict(json)) throw notOne();
  return { bytes, json, total: start.total };
}

const DTYPE_BITS: Readonly<Record<string, number>> = { F64: 64, F32: 32, F16: 16, BF16: 16, I64: 64, I32: 32, I16: 16, I8: 8, U8: 8, U16: 16, U32: 32, U64: 64, BOOL: 8, F8_E4M3: 8, F8_E5M2: 8 };
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Tensors must fill the file exactly, without gaps or overlaps: nothing can hide between or behind them. */
function tensorsOf(json: Dict, room: number): Tensor[] {
  const rows = Object.entries(json).filter(([name]) => name !== "__metadata__").map(([name, value]) => {
    const { dtype, shape, data_offsets: at } = isDict(value) ? value : {} as Dict;
    if (typeof dtype !== "string" || !Array.isArray(shape) || !shape.every(isCount) || !Array.isArray(at) || at.length !== 2 || !at.every(isCount)) throw broken();
    const [from, to] = at as [number, number], bits = DTYPE_BITS[dtype];
    if (to < from || (bits !== undefined && (to - from) * 8 !== shape.reduce((all, size) => all * size, bits))) throw broken();
    return { name, dtype, shape: shape as number[], from, to };
  }).sort((a, b) => a.from - b.from || a.to - b.to);
  let end = 0;
  for (const row of rows) { if (row.from !== end) throw broken(); end = row.to; }
  if (end !== room) throw broken();
  return rows.map(({ name, dtype, shape }) => ({ name, dtype, shape }));
}
async function contents(read: Reader): Promise<Contents> {
  const { bytes, json, total } = await header(read);
  return { tensors: tensorsOf(json, total - bytes.length), meta: isDict(json.__metadata__) ? json.__metadata__ : {}, digest: createHash("sha256").update(bytes).digest("hex"), bytes: total };
}

function address(url: string, from?: string): string {
  const at = publicAddress(url, from);
  if (!at) throw new ComfyError(422, "unsafe_address", "下载地址不安全，已停止", "The download address is not safe; stopped");
  return at;
}
async function fetchRange(url: string, from: number, length: number, fetcher: typeof fetch, signal: AbortSignal, headers: HeadersFor): Promise<Slice> {
  let at = address(url);
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const response = await askSite(fetcher, at, { headers: { range: `bytes=${from}-${from + length - 1}` }, redirect: "manual", signal }, headers), next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel().catch(() => {});
      at = address(next, at);
      if (/\/(?:login|signin|sign-in)(?:\/|$)/iu.test(new URL(at).pathname)) throw account();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) throw account();
      if (response.status === 404 || response.status === 410) throw gone();
      throw new ComfyError(502, "source_failed", `下载网站出错了（${response.status}），等一下再试`, `The download site failed (${response.status}); try again later`);
    }
    // A server without ranges sends the whole file: skip to the part wanted and hang up after it.
    const total = Number(response.status === 206 ? /\/(\d+)$/u.exec(response.headers.get("content-range") ?? "")?.[1] : response.headers.get("content-length"));
    const bytes = await take(response, response.status === 206 ? 0 : from, length);
    if (!Number.isSafeInteger(total) || total <= 0) throw new ComfyError(502, "source_failed", "下载网站没有说文件多大，没法检查", "The download site did not say how large the file is, so it can not be checked");
    return { bytes, total };
  }
  throw new ComfyError(502, "source_failed", "下载地址跳转太多次，已停止", "The download address redirected too many times; stopped");
}
async function take(response: Response, skip: number, length: number): Promise<Buffer> {
  const reader = response.body?.getReader(), chunks: Uint8Array[] = [];
  let had = 0;
  while (reader && had < skip + length) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); had += value.length; }
  await reader?.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(skip, skip + length);
}

export const readRemote = (url: string, fetcher: typeof fetch, signal: AbortSignal, headers: HeadersFor = noHeaders): Promise<Contents> => contents(async (from, length) => {
  try { return await fetchRange(url, from, length, fetcher, signal, headers); } catch (error) {
    if (error instanceof ComfyError || signal.aborted) throw error;
    throw new ComfyError(502, "source_failed", "连不上下载网站，检查网络后再试", "Could not reach the download site; check the network and try again");
  }
});

export async function readLocal(path: string): Promise<Contents> {
  const handle = await open(path, "r").catch(() => { throw gone(); });
  try {
    const { size } = await handle.stat();
    return await contents(async (from, length) => {
      const bytes = Buffer.alloc(Math.max(0, Math.min(length, size - from))), { bytesRead } = await handle.read(bytes, 0, bytes.length, from);
      return { bytes: bytes.subarray(0, bytesRead), total: size };
    });
  } finally { await handle.close(); }
}
