/**
 * Getting ComfyUI: the official Windows portable build, downloaded and unpacked into the plugin's own folder once the
 * user agrees. Size and SHA-256 come from the release itself. On other systems the panel points at the official ways.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { freeSpace, type DownloadItem } from "./downloads.ts";
import { ComfyError, GB, isDict, text, type Dict, type Text } from "./types.ts";

const RELEASE = "https://api.github.com/repos/Comfy-Org/ComfyUI/releases/latest";
export type Vendor = "nvidia" | "nvidia_legacy" | "amd" | "intel";
const ASSETS: Readonly<Record<Vendor, string>> = { nvidia: "ComfyUI_windows_portable_nvidia.7z", nvidia_legacy: "ComfyUI_windows_portable_nvidia_cu126.7z", amd: "ComfyUI_windows_portable_amd.7z", intel: "ComfyUI_windows_portable_intel.7z" };
export const isVendor = (value: unknown): value is Vendor => typeof value === "string" && Object.hasOwn(ASSETS, value);
/** Unpacked size next to the archive, from the official builds: about three and a half times. */
const UNPACKED = 3.5;

export const OFFICIAL = {
  desktop: "https://www.comfy.org/download", guide: "https://docs.comfy.org/installation/manual_install", portable: "https://github.com/Comfy-Org/ComfyUI/releases/latest",
} as const;
export const canInstall = (): boolean => process.platform === "win32";

/** GTX 10 series and older need the build with the older CUDA. */
export function vendorOf(gpu: string | null): Vendor | null {
  if (!gpu) return null;
  if (/\b(?:GTX\s?(?:9|10)\d\d|TITAN X|TITAN XP|Quadro [PM]\d{3,4}|Tesla [PM]\d+)\b/iu.test(gpu)) return "nvidia_legacy";
  if (/nvidia|geforce|rtx|gtx|quadro|tesla/iu.test(gpu)) return "nvidia";
  if (/\bamd\b|radeon|ryzen/iu.test(gpu)) return "amd";
  return /\bintel\b|\barc\b/iu.test(gpu) ? "intel" : null;
}

export interface Offer { vendor: Vendor; version: string; name: string; url: string; bytes: number; sha256: string; need: number; free: number | null; folder: string }

export async function offer(vendor: Vendor, folder: string, fetcher: typeof fetch = fetch): Promise<Offer> {
  let body: unknown;
  try {
    const response = await fetcher(RELEASE, { headers: { accept: "application/vnd.github+json", "user-agent": "xueness-comfyui-plugin" }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(String(response.status));
    body = await response.json();
  } catch { throw new ComfyError(502, "github_offline", "连不上 GitHub，暂时查不到官方版本", "GitHub could not be reached, so the official release is unknown for now"); }
  // GTX-class ARM machines get their own build under the same name.
  const wanted = vendor === "nvidia" && process.arch === "arm64" ? "ComfyUI_windows_portable_nvidia_arm64.7z" : ASSETS[vendor];
  const asset = isDict(body) && Array.isArray(body.assets) ? body.assets.filter(isDict).find((row) => row.name === wanted) : undefined;
  const sha256 = /^sha256:([0-9a-f]{64})$/u.exec(String(asset?.digest ?? ""))?.[1], bytes = Number(asset?.size);
  if (!asset || !sha256 || !(bytes > 0) || !String(asset.browser_download_url).startsWith("https://github.com/Comfy-Org/ComfyUI/releases/download/")) throw new ComfyError(502, "no_release", "官方这一版没有适合这张显卡的安装包", "The official release has no build for this graphics card");
  return { vendor, version: String((body as Dict).tag_name ?? ""), name: wanted, url: String(asset.browser_download_url), bytes, sha256, need: Math.round(bytes * (1 + UNPACKED)), free: freeSpace(folder), folder };
}

export function archiveItem(from: Offer): DownloadItem {
  if (from.free !== null && from.need + 2 * GB > from.free) throw new ComfyError(507, "disk_full", `磁盘空间不够：解开后约要 ${(from.need / GB).toFixed(0)} GB，只剩 ${(from.free / GB).toFixed(0)} GB`, `Not enough disk space: about ${(from.need / GB).toFixed(0)} GB once unpacked, ${(from.free / GB).toFixed(0)} GB free`);
  return { name: from.name, url: from.url, bytes: from.bytes, sha256: from.sha256, target: join(from.folder, from.name), folder: "engine" };
}

export interface UnpackState { state: "idle" | "unpacking" | "done" | "failed"; problem: Text | null }

/** Windows' own tar reads 7z. The new copy only takes the final name once it is complete. */
export async function unpack(archive: string, folder: string): Promise<string> {
  const temp = join(folder, ".unpacking"), target = join(folder, "ComfyUI_windows_portable");
  if (existsSync(target)) return target;
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  try {
    await new Promise<void>((done, failed) => { execFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", archive, "-C", temp], { windowsHide: true, timeout: 40 * 60_000, maxBuffer: 8 * 1024 * 1024 }, (error) => { if (error) failed(error); else done(); }); });
    const top = readdirSync(temp), inner = top.length === 1 ? join(temp, top[0]!) : temp;
    if (!existsSync(join(inner, "python_embeded", "python.exe")) || !existsSync(join(inner, "ComfyUI", "main.py"))) throw new Error("unexpected archive layout");
    renameSync(inner, target);
    rmSync(archive, { force: true });
    return target;
  } catch { throw new ComfyError(502, "unpack_failed", "解压没有成功。可以用 7-Zip 手动解开，再在「引擎」里选那个文件夹", "Unpacking failed. Unpack it with 7-Zip and choose the folder under Engine"); }
  finally { rmSync(temp, { recursive: true, force: true }); }
}
export const unpackFailure = (error: unknown): Text => error instanceof ComfyError ? error.text : text("解压没有成功", "Unpacking failed");
