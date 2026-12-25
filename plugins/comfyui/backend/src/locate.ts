/**
 * Finds ComfyUI on this computer. Only well-known places are looked at, one level deep, and nothing is changed:
 * an installation the user made stays theirs. Any other folder can be chosen by hand.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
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
const isFile = (path: string): boolean => { try { return lstatSync(path).isFile() || existsSync(path) && !lstatSync(path).isDirectory(); } catch { return false; } };
const isFolder = (path: string): boolean => { try { return lstatSync(realpathSync(path)).isDirectory(); } catch { return false; } };
const children = (path: string): string[] => { try { return readdirSync(path); } catch { return []; } };
const readJson = (path: string): unknown => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };

/** main.py next to the parts only ComfyUI has. */
const isApp = (path: string): boolean => isFile(join(path, "main.py")) && isFile(join(path, "folder_paths.py")) && isFile(join(path, "execution.py"));

function readVersion(app: string): string | null {
  try { return /__version__\s*=\s*["']([0-9][^"']{0,30})["']/u.exec(readFileSync(join(app, "comfyui_version.py"), "utf8"))?.[1] ?? null; } catch { return null; }
}

function venvPython(folder: string): string | null {
  const names = windows ? ["Scripts/python.exe", "python.exe", "base/python.exe"] : ["bin/python3", "bin/python"];
  return names.map((name) => join(folder, name)).find(isFile) ?? null;
}
function findPython(root: string, app: string, data: string): string | null {
  const embedded = [join(root, "python_embeded", "python.exe"), join(dirname(app), "python_embeded", "python.exe")].find(isFile);
  if (embedded) return embedded;
  for (const place of new Set([data, app, root])) for (const name of [".venv", "venv", "env"]) { const found = venvPython(join(place, name)); if (found) return found; }
  return null;
}

/** Read a folder the user points at: the program itself, or a folder that contains it. */
export function inspect(folder: string, managedRoot?: string): Installation | null {
  if (!isAbsolute(folder) || !isFolder(folder)) return null;
  const root = resolve(folder);
  const nested = [root, join(root, "ComfyUI"), ...children(root).filter((name) => /^comfyui/iu.test(name)).flatMap((name) => [join(root, name), join(root, name, "ComfyUI")])];
  const app = nested.find(isApp);
  if (!app) return null;
  const portable = isFile(join(dirname(app), "python_embeded", "python.exe")), home = portable ? dirname(app) : app;
  const kind: InstallKind = managedRoot && home.startsWith(resolve(managedRoot)) ? "managed" : portable ? "portable" : "folder";
  return { root: home, kind, app, python: findPython(home, app, app), data: app, modelRoots: [], version: readVersion(app) };
}

/** Installations of Comfy Desktop, which keeps a list of them. */
function desktopInstalls(env: NodeJS.ProcessEnv, home: string): Installation[] {
  const roaming = env.APPDATA ?? join(home, "AppData", "Roaming"), local = env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  const lists = windows ? [join(roaming, "comfyui-desktop-2")] : process.platform === "darwin" ? [join(home, "Library", "Application Support", "comfyui-desktop-2")] : [join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "comfyui-desktop-2")];
  const out: Installation[] = [];
  const shared = [join(local, "Comfy-Desktop", "ComfyUI-Shared", "models"), join(home, "ComfyUI-Shared", "models")].filter(isFolder);
  for (const list of lists) {
    const raw = readJson(join(list, "installations.json")), rows = Array.isArray(raw) ? raw : isDict(raw) && Array.isArray(raw.installations) ? raw.installations : [];
    for (const row of rows.filter(isDict)) {
      if (typeof row.installPath !== "string") continue;
      const found = inspect(row.installPath);
      if (!found) continue;
      const python = venvPython(join(row.installPath, "venv")) ?? found.python, dirs = Array.isArray(row.modelDirs) ? row.modelDirs.filter((item): item is string => typeof item === "string") : [];
      out.push({ ...found, root: resolve(row.installPath), kind: "desktop", python, modelRoots: [...new Set([...dirs, ...(row.useSharedModels === false ? [] : shared)])] });
    }
  }
  // The first Comfy Desktop kept the program inside the application and the user's data in a folder of their choice.
  const legacy = readJson(join(windows ? roaming : join(home, "Library", "Application Support"), "ComfyUI", "config.json"));
  if (isDict(legacy) && typeof legacy.basePath === "string" && isFolder(legacy.basePath)) {
    const apps = windows ? ["ComfyUI", "@comfyorgcomfyui-electron"].map((name) => join(local, "Programs", name, "resources", "ComfyUI")) : ["/Applications/ComfyUI.app/Contents/Resources/ComfyUI"];
    const app = apps.find(isApp);
    if (app) out.push({ root: resolve(legacy.basePath), kind: "desktop", app, data: resolve(legacy.basePath), python: findPython(legacy.basePath, app, legacy.basePath), modelRoots: [], version: readVersion(app) });
  }
  return out;
}

/** Folders worth a look; names beginning with "ComfyUI" inside them are inspected. */
function likelyPlaces(env: NodeJS.ProcessEnv, home: string): string[] {
  const places = [home, join(home, "Desktop"), join(home, "Downloads"), join(home, "Documents"), join(home, "Documents", "comfy"), join(home, "comfy"), join(home, "AI")];
  if (windows) for (const letter of "CDEFGH") for (const name of ["", "AI", "Tools"]) places.push(join(`${letter}:\\`, name));
  else places.push("/opt", join(env.XDG_DATA_HOME ?? join(home, ".local", "share")));
  return places;
}

export function discover(env: NodeJS.ProcessEnv, managedRoot: string, chosen: string | null): Installation[] {
  const home = (windows ? env.USERPROFILE : env.HOME) || homedir(), found = new Map<string, Installation>();
  const keep = (item: Installation | null): void => { if (item) { const key = windows ? item.app.toLowerCase() : item.app; if (!found.has(key)) found.set(key, item); } };
  if (chosen) keep(inspect(chosen, managedRoot));
  keep(inspect(managedRoot, managedRoot));
  for (const item of desktopInstalls(env, home)) keep(item);
  for (const place of likelyPlaces(env, home)) for (const name of children(place).filter((item) => /^comfyui/iu.test(item))) keep(inspect(join(place, name), managedRoot));
  return [...found.values()].slice(0, 20);
}

export const describeInstall = (item: Installation): Record<string, unknown> => ({ root: item.root, kind: item.kind, name: basename(item.root), version: item.version, startable: item.python !== null, data: item.data });
