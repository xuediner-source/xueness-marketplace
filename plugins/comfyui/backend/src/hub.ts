/**
 * What Hugging Face says about a repository and its files at this moment. Repositories get renamed, files are uploaded
 * again under the same name, licences change: a number written into the studio would be wrong sooner or later.
 */
import { ComfyError, isDict, type Dict } from "./types.ts";

export interface HubRepo {
  /** Its present name; an old one is sent on to it. */
  id: string;
  gated: boolean;
  licence: { name: string; url: string };
  /** The models it was made from, as its page says. */
  bases: string[];
  created: string;
}
export interface HubFile { path: string; bytes: number; sha256: string }
/** `gated`: only for accounts that accepted its terms, so not even the size is told. */
export type HubFiles = HubFile[] | "gated" | "gone";

const API = "https://huggingface.co/api/models/", PATIENCE_MS = 15_000, LIST_MS = 6000, REST_MS = 5 * 60_000, KEEP_MS = 10 * 60_000, KEEP = 300;
const str = (value: unknown): string => typeof value === "string" ? value : "";
const strings = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((row): row is string => typeof row === "string" && row !== "");
const isRepo = (value: string): boolean => /^[\w-][\w.-]*\/[\w-][\w.-]*$/u.test(value);

/** A file's address taken apart; null for anything else than a file on Hugging Face. */
export function hubAddress(url: string): { repo: string; branch: string; path: string } | null {
  const found = /^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)\/(?:resolve|blob)\/([\w.-]+)\/([^?#]+)/u.exec(url);
  if (!found) return null;
  try { return { repo: found[1]!, branch: found[2]!, path: decodeURIComponent(found[3]!) }; } catch { return null; }
}
export const hubFileUrl = (repo: string, branch: string, path: string): string => `https://huggingface.co/${repo}/resolve/${branch}/${path.split("/").map(encodeURIComponent).join("/")}`;

function readFile(row: Dict): HubFile[] {
  const lfs = isDict(row.lfs) ? row.lfs : {}, bytes = Number(lfs.size ?? row.size), sha256 = str(lfs.oid).toLowerCase();
  return typeof row.path === "string" && row.type !== "directory" && bytes > 0 ? [{ path: row.path, bytes, sha256: /^[\da-f]{64}$/u.test(sha256) ? sha256 : "" }] : [];
}
function licenceOf(id: string, card: Dict): HubRepo["licence"] {
  const link = str(card.license_link), page = `https://huggingface.co/${id}`;
  return { name: str(card.license_name) || strings(card.license)[0] || "", url: /^https:\/\//u.test(link) ? link : /^[\w./-]+$/u.test(link) && !link.includes("..") ? `${page}/blob/main/${link.replace(/^\/+/u, "")}` : page };
}

export class Hub {
  private readonly fetcher: typeof fetch;
  private readonly known = new Map<string, { at: number; value: Promise<unknown> }>();
  private listAway = 0;
  constructor(fetcher: typeof fetch) { this.fetcher = fetcher; }

  /** One question at a time per thing, remembered for some minutes; a failed one is asked again. */
  private once<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const now = Date.now(), known = this.known.get(key);
    if (known && now - known.at < KEEP_MS) return known.value as Promise<T>;
    const value = ask();
    this.known.delete(key); this.known.set(key, { at: now, value });
    while (this.known.size > KEEP) this.known.delete(this.known.keys().next().value!);
    value.catch(() => { if (this.known.get(key)?.value === value) this.known.delete(key); });
    return value;
  }
  private async send(path: string, init: RequestInit = {}, patience = PATIENCE_MS): Promise<Response> {
    let response: Response;
    try { response = await this.fetcher(API + path, { ...init, signal: AbortSignal.timeout(patience) }); } catch { throw offline(); }
    if (response.status === 429 || response.status >= 500) { await response.body?.cancel(); throw offline(); }
    return response;
  }

  /** Null: there is none, or it is private. */
  repo(id: string): Promise<HubRepo | null> {
    return this.once(`repo ${id}`, async () => {
      if (!isRepo(id)) return null;
      const response = await this.send(id);
      if (!response.ok) { await response.body?.cancel(); return null; }
      const raw: unknown = await response.json().catch(() => null);
      if (!isDict(raw)) throw offline();
      const card = isDict(raw.cardData) ? raw.cardData : {}, name = isRepo(str(raw.id)) ? str(raw.id) : id;
      const tagged = strings(raw.tags).flatMap((tag) => /^base_model:(?:[a-z]+:)?([^:]+\/[^:]+)$/u.exec(tag)?.[1] ?? []);
      return { id: name, gated: Boolean(raw.gated), licence: licenceOf(name, card), bases: [...new Set([...strings(card.base_model), ...tagged])].filter(isRepo), created: str(raw.createdAt) };
    });
  }
  /** What lies in one folder of a repository; nothing when it is gone or only for accounts. Null: the site is away. A page asks this in passing, so a site that was away is left alone for some minutes. */
  async list(repo: string, branch: string, folder: string): Promise<HubFile[] | null> {
    if (Date.now() - this.listAway < REST_MS) return null;
    try { return await this.folder(repo, branch, folder); } catch { this.listAway = Date.now(); return null; }
  }
  private folder(repo: string, branch: string, folder: string): Promise<HubFile[]> {
    return this.once(`list ${repo} ${branch} ${folder}`, async () => {
      if (!isRepo(repo)) return [];
      const response = await this.send(`${repo}/tree/${branch}${folder ? `/${folder.split("/").map(encodeURIComponent).join("/")}` : ""}`, {}, LIST_MS);
      if (!response.ok) { await response.body?.cancel(); return []; }
      const raw: unknown = await response.json().catch(() => null);
      return Array.isArray(raw) ? raw.filter(isDict).flatMap(readFile) : [];
    });
  }
  /** Size and checksum of these files; one that is not there is missing from the answer. */
  files(repo: string, branch: string, paths: readonly string[]): Promise<HubFiles> {
    return this.once(`files ${repo} ${branch} ${[...paths].sort().join("\n")}`, async () => {
      if (!isRepo(repo)) return "gone";
      const response = await this.send(`${repo}/paths-info/${branch}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paths, expand: false }) });
      if (!response.ok) { await response.body?.cancel(); return response.headers.get("x-error-code") === "GatedRepo" ? "gated" : "gone"; }
      const raw: unknown = await response.json().catch(() => null);
      if (!Array.isArray(raw)) throw offline();
      return raw.filter(isDict).flatMap(readFile);
    });
  }
}
const offline = (): ComfyError => new ComfyError(502, "hub_offline", "连不上 Hugging Face，稍后再试", "Hugging Face cannot be reached; try again later");
