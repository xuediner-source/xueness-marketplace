/**
 * Node extensions ("custom nodes") from ComfyUI's public registry. They are Python programs that run with the user's
 * rights, so nothing is installed without the user's explicit yes to one named, exact version, and only into an
 * installation Xueness can start itself.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Installation } from "./locate.ts";
import { ComfyError, isDict, type Dict } from "./types.ts";

const REGISTRY = "https://api.comfy.org", FILES = "https://cdn.comfy.org/", MAX_ZIP = 200 * 1024 * 1024, PIP_MS = 20 * 60_000;
const PACK_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/iu, VERSION = /^[0-9][0-9A-Za-z.+-]{0,40}$/u;

export interface Pack {
  id: string;
  name: string;
  author: string;
  description: string;
  repository: string;
  licence: string;
  version: string;
  downloads: number;
  stars: number;
  /** Python packages it adds to ComfyUI's Python. */
  packages: string[];
  /** The registry's own warning about this version. */
  flagged: boolean;
}

const str = (value: unknown, max = 300): string => typeof value === "string" ? value.slice(0, max) : "";
async function registry(path: string, fetcher: typeof fetch): Promise<Dict | null> {
  let response: Response;
  try { response = await fetcher(REGISTRY + path, { signal: AbortSignal.timeout(20_000), redirect: "error" }); }
  catch { throw new ComfyError(502, "registry_offline", "连不上 ComfyUI 的扩展登记处", "ComfyUI's extension registry could not be reached"); }
  if (response.status === 404) return null;
  if (!response.ok) throw new ComfyError(502, "registry_offline", "ComfyUI 的扩展登记处暂时用不了", "ComfyUI's extension registry is not available right now");
  const body: unknown = await response.json().catch(() => null);
  return isDict(body) ? body : null;
}
/** The registry stores a licence as text or as a small JSON note about it. */
function licence(value: unknown): string {
  const raw = str(value);
  try { const parsed: unknown = JSON.parse(raw); if (isDict(parsed)) return str(parsed.text, 60).split("\n")[0]! || str(parsed.file, 60); } catch { /* plain text */ }
  return raw.split("\n")[0]!.slice(0, 60);
}

/** Which extension provides a node type; null when the registry does not know it. */
export async function findPack(classType: string, fetcher: typeof fetch = fetch): Promise<Pack | null> {
  const body = await registry(`/comfy-nodes/${encodeURIComponent(classType)}/node`, fetcher);
  if (!body || !PACK_ID.test(str(body.id))) return null;
  const latest = isDict(body.latest_version) ? body.latest_version : {}, publisher = isDict(body.publisher) ? body.publisher : {};
  return {
    id: str(body.id), name: str(body.name) || str(body.id), author: str(publisher.name) || str(publisher.id), description: str(body.description, 500), repository: /^https:\/\/github\.com\//u.test(str(body.repository)) ? str(body.repository) : "",
    licence: licence(body.license), version: str(latest.version, 40), downloads: Number(body.downloads) || 0, stars: Number(body.github_stars) || 0,
    packages: Array.isArray(latest.dependencies) ? latest.dependencies.map((item) => str(item, 100)).filter(Boolean).slice(0, 60) : [], flagged: /flagged|banned/iu.test(str(latest.status)) || /banned/iu.test(str(body.status)),
  };
}

const run = (file: string, args: string[], cwd: string, log: (line: string) => void, timeout: number): Promise<void> => new Promise((done, failed) => {
  const child = execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, PYTHONUTF8: "1", PIP_DISABLE_PIP_VERSION_CHECK: "1" } }, (error) => { if (error) failed(error); else done(); });
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (chunk: Buffer | string) => { for (const line of String(chunk).split(/\r?\n/u)) if (line.trim()) log(line); });
});

/** Unpacks with Python's own safeguards against paths that lead out of the folder. */
const UNPACK = "import sys,zipfile,pathlib\n"
  + "root=pathlib.Path(sys.argv[2]).resolve()\n"
  + "with zipfile.ZipFile(sys.argv[1]) as z:\n"
  + "    for i in z.infolist():\n"
  + "        p=(root/i.filename).resolve()\n"
  + "        if root!=p and root not in p.parents: raise SystemExit('unsafe path in archive')\n"
  + "    z.extractall(root)\n";

/** Install one exact version. ComfyUI has to be started again before its nodes appear. */
export async function installPack(id: string, version: string, installation: Installation, log: (line: string) => void, fetcher: typeof fetch = fetch): Promise<void> {
  if (!PACK_ID.test(id) || !VERSION.test(version)) throw new ComfyError(400, "bad_pack", "扩展名称或版本不对", "The extension name or version is not valid");
  if (!installation.python) throw new ComfyError(409, "no_python", "这个 ComfyUI 要用它自己的管理器安装扩展", "Install extensions for this ComfyUI with its own manager");
  const record = await registry(`/nodes/${encodeURIComponent(id)}/install?version=${encodeURIComponent(version)}`, fetcher), url = str(record?.downloadUrl, 500);
  if (!record || !url.startsWith(FILES) || str(record.version, 40) !== version) throw new ComfyError(404, "pack_gone", "登记处没有这个版本", "The registry does not have this version");
  const folder = join(installation.data, "custom_nodes"), target = join(folder, id), temp = join(folder, `.xueness-${randomUUID()}`);
  if (existsSync(target)) throw new ComfyError(409, "pack_exists", "这个扩展已经装过了，重新启动 ComfyUI 看看", "This extension is already there; restart ComfyUI");
  const response = await fetcher(url, { signal: AbortSignal.timeout(300_000), redirect: "error" });
  if (!response.ok) throw new ComfyError(502, "network", "扩展没有下载成功", "The extension could not be downloaded");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_ZIP) throw new ComfyError(413, "pack_too_large", "扩展包太大", "The extension is too large");
  log(`downloaded ${id} ${version}, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
  mkdirSync(temp, { recursive: true });
  try {
    const zip = join(temp, "pack.zip"), content = join(temp, "content");
    writeFileSync(zip, bytes);
    mkdirSync(content);
    await run(installation.python, ["-I", "-c", UNPACK, zip, content], temp, log, 120_000);
    const requirements = join(content, "requirements.txt");
    if (existsSync(requirements)) await run(installation.python, ["-s", "-m", "pip", "install", "--no-input", "-r", requirements], content, log, PIP_MS);
    if (readdirSync(content).length === 0) throw new Error("the archive is empty");
    renameSync(content, target);
  } catch (error) {
    log(`failed: ${error instanceof Error ? error.message : String(error)}`);
    throw error instanceof ComfyError ? error : new ComfyError(502, "pack_failed", "扩展没有装成功，没有留下任何文件，日志里有原因", "The extension was not installed and left nothing behind; its log says why");
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
