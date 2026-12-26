/**
 * Finds ComfyUI on this computer. Only well-known places are looked at, one level deep, and nothing is changed:
 * an installation the user made stays theirs. Any other folder can be chosen by hand.
 *
 * Every look is asynchronous: a drive that sleeps or is gone answers after seconds, and nothing else may wait for it.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { isDict } from "./types.ts";

export type InstallKind = "managed" | "portable" | "desktop" | "folder";
export interface Installation {
  /** Its folder, which is also its id. */
  root: string;
  kind: InstallKind;
  /** The program folder with main.py. */
  app: string;
  python: string | null;
  /** Where models, custom_nodes, input and output live. */
  data: string;
  /** More model folders this installation is used with. */
  modelRoots: string[];
  version: string | null;
}

const windows = process.platform === "win32";
const isFile = (path: string): Promise<boolean> => stat(path).then((row) => row.isFile(), () => false);
const isFolder = (path: string): Promise<boolean> => stat(path).then((row) => row.isDirectory(), () => false);
const children = (path: string): Promise<string[]> => readdir(path).catch(() => []);
const readJson = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; } };
/** The first of these paths that passes, asked in order. */
async function first(paths: readonly string[], check: (path: string) => Promise<boolean>): Promise<string | null> { for (const path of paths) if (await check(path)) return path; return null; }

/** main.py next to the parts only ComfyUI has. */
const isApp = async (path: string): Promise<boolean> => { for (const name of ["main.py", "folder_paths.py", "execution.py"]) if (!await isFile(join(path, name))) return false; return true; };

async function readVersion(app: string): Promise<string | null> {
  try { return /__version__\s*=\s*["']([0-9][^"']{0,30})["']/u.exec(await readFile(join(app, "comfyui_version.py"), "utf8"))?.[1] ?? null; } catch { return null; }
}

function venvPython(folder: string): Promise<string | null> {
  const names = windows ? ["Scripts/python.exe", "python.exe", "base/python.exe"] : ["bin/python3", "bin/python"];
  return first(names.map((name) => join(folder, name)), isFile);
}
async function findPython(root: string, app: string, data: string): Promise<string | null> {
  const embedded = await first([join(root, "python_embeded", "python.exe"), join(dirname(app), "python_embeded", "python.exe")], isFile);
  if (embedded) return embedded;
  for (const place of new Set([data, app, root])) for (const name of [".venv", "venv", "env"]) { const found = await venvPython(join(place, name)); if (found) return found; }
  return null;
}

/** Read a folder the user points at: the program itself, or a folder that contains it. */
export async function inspect(folder: string, managedRoot?: string): Promise<Installation | null> {
  if (!isAbsolute(folder) || !await isFolder(folder)) return null;
  const root = resolve(folder);
  const nested = [root, join(root, "ComfyUI"), ...(await children(root)).filter((name) => /^comfyui/iu.test(name)).flatMap((name) => [join(root, name), join(root, name, "ComfyUI")])];
  const app = await first(nested, isApp);
  if (!app) return null;
  const portable = await isFile(join(dirname(app), "python_embeded", "python.exe")), home = portable ? dirname(app) : app;
  const kind: InstallKind = managedRoot && home.startsWith(resolve(managedRoot)) ? "managed" : portable ? "portable" : "folder";
  return { root: home, kind, app, python: await findPython(home, app, app), data: app, modelRoots: [], version: await readVersion(app) };
}

/** Installations of Comfy Desktop, which keeps a list of them. */
async function desktopInstalls(env: NodeJS.ProcessEnv, home: string): Promise<Installation[]> {
  const roaming = env.APPDATA ?? join(home, "AppData", "Roaming"), local = env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  const lists = windows ? [join(roaming, "comfyui-desktop-2")] : process.platform === "darwin" ? [join(home, "Library", "Application Support", "comfyui-desktop-2")] : [join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "comfyui-desktop-2")];
  const out: Installation[] = [];
  const shared: string[] = [];
  for (const path of [join(local, "Comfy-Desktop", "ComfyUI-Shared", "models"), join(home, "ComfyUI-Shared", "models")]) if (await isFolder(path)) shared.push(path);
  for (const list of lists) {
    const raw = await readJson(join(list, "installations.json")), rows = Array.isArray(raw) ? raw : isDict(raw) && Array.isArray(raw.installations) ? raw.installations : [];
    for (const row of rows.filter(isDict)) {
      if (typeof row.installPath !== "string") continue;
      const found = await inspect(row.installPath);
      if (!found) continue;
      const python = await venvPython(join(row.installPath, "venv")) ?? found.python, dirs = Array.isArray(row.modelDirs) ? row.modelDirs.filter((item): item is string => typeof item === "string") : [];
      out.push({ ...found, root: resolve(row.installPath), kind: "desktop", python, modelRoots: [...new Set([...dirs, ...(row.useSharedModels === false ? [] : shared)])] });
    }
  }
  // The first Comfy Desktop kept the program inside the application and the user's data in a folder of their choice.
  const legacy = await readJson(join(windows ? roaming : join(home, "Library", "Application Support"), "ComfyUI", "config.json"));
  if (isDict(legacy) && typeof legacy.basePath === "string" && await isFolder(legacy.basePath)) {
    const apps = windows ? ["ComfyUI", "@comfyorgcomfyui-electron"].map((name) => join(local, "Programs", name, "resources", "ComfyUI")) : ["/Applications/ComfyUI.app/Contents/Resources/ComfyUI"];
    const app = await first(apps, isApp);
    if (app) out.push({ root: resolve(legacy.basePath), kind: "desktop", app, data: resolve(legacy.basePath), python: await findPython(legacy.basePath, app, legacy.basePath), modelRoots: [], version: await readVersion(app) });
  }
  return out;
}

/** Folders worth a look, by the drive they are on; names beginning with "ComfyUI" inside them are inspected. */
export function likelyPlaces(env: NodeJS.ProcessEnv): Map<string, string[]> {
  const home = (windows ? env.USERPROFILE : env.HOME) || homedir();
  const places = new Map([["home", [home, join(home, "Desktop"), join(home, "Downloads"), join(home, "Documents"), join(home, "Documents", "comfy"), join(home, "comfy"), join(home, "AI")]]]);
  if (windows) for (const letter of "CDEFGH") places.set(letter, ["", "AI", "Tools"].map((name) => join(`${letter}:\\`, name)));
  else places.set("system", ["/opt", join(env.XDG_DATA_HOME ?? join(home, ".local", "share"))]);
  return places;
}
export async function searchPlaces(places: readonly string[], managedRoot: string, drive = false): Promise<Installation[]> {
  const out: Installation[] = [];
  // A drive that is not there may take as long to say so for every folder.
  if (drive && !await isFolder(places[0]!)) return out;
  for (const place of places) for (const name of (await children(place)).filter((item) => /^comfyui/iu.test(item))) { const found = await inspect(join(place, name), managedRoot); if (found) out.push(found); }
  return out;
}
/** The one made here and those of Comfy Desktop. */
export async function knownInstalls(env: NodeJS.ProcessEnv, managedRoot: string): Promise<Installation[]> {
  const own = await inspect(managedRoot, managedRoot);
  return [...own ? [own] : [], ...await desktopInstalls(env, (windows ? env.USERPROFILE : env.HOME) || homedir())];
}
export const sameApp = (item: Installation): string => windows ? item.app.toLowerCase() : item.app;

export const describeInstall = (item: Installation): Record<string, unknown> => ({ root: item.root, kind: item.kind, name: basename(item.root), version: item.version, startable: item.python !== null, data: item.data });
