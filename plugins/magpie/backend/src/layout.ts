/**
 * The plugin-owned magpie instance: a private directory under the state root
 * holding magpie's configuration (`XDG_CONFIG_HOME`), its cache
 * (`XDG_CACHE_HOME`), the persisted identity of this instance and the last
 * model list.
 *
 * Nothing here ever points at the user's own magpie, Claude Code or Codex
 * folders: magpie only sees the directories below `<stateDir>/magpie`.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { profileIdFor, type Model } from "./models.ts";

const DEFAULT_GATEWAY_PORT = 43425;
const DEFAULT_WEB_PORT = 43430;
const RUNTIME_FILE = "runtime.json";
/** The user's own magpie offers other models than ours, so each keeps its own list. */
const MODELS_FILES = { own: "models.json", system: "models-system.json" } as const;
const KEY_PATTERN = /^[A-Za-z0-9._~-]{16,128}$/u;

export interface Layout {
  /** `<stateDir>/magpie`: everything this plugin keeps. */
  readonly root: string;
  /** `XDG_CONFIG_HOME` for magpie (its data lives in `<config>/magpie`). */
  readonly config: string;
  /** `XDG_CACHE_HOME` for magpie. */
  readonly cache: string;
  /** `XDG_STATE_HOME` for magpie plugins and bridges. */
  readonly state: string;
  /** The bundled program, its licence and `upstream.json`. */
  readonly assets: string;
  /** The bundled magpie program (`magpie.exe` on Windows). */
  readonly binary: string;
  readonly env: NodeJS.ProcessEnv;
}

export function magpieLayout(stateDir: string, env: NodeJS.ProcessEnv = process.env, assets?: string): Layout {
  const root = join(stateDir, "magpie");
  const assetDir = assets ?? resolve(import.meta.dirname, "..", "assets");
  const binary = join(assetDir, process.platform === "win32" ? "magpie.exe" : "magpie");
  return { root, config: join(root, "config"), cache: join(root, "cache"), state: join(root, "state"), assets: assetDir, binary, env };
}

export interface Runtime {
  readonly apiVersion: 1;
  readonly gatewayPort: number;
  readonly webPort: number;
  readonly webKey: string;
  /**
   * Plugin 1.2 and older kept account discovery here (`accountDiscovery: false`) and forced it off with
   * MAGPIE_NO_ACCOUNTS, which also locked magpie's own Settings › Privacy. An "off" left here is moved
   * into magpie's own setting at the next start (`Supervisor.moveLegacyDiscovery`).
   */
  readonly legacyDiscoveryOff?: true;
}

function port(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : null;
}

function configuredPort(raw: string | undefined, fallback: number): number {
  return port(Number.parseInt(raw ?? "", 10)) ?? fallback;
}

function freshRuntime(env: NodeJS.ProcessEnv): Runtime {
  return {
    apiVersion: 1,
    gatewayPort: configuredPort(env["XUENESS_MAGPIE_PORT"], DEFAULT_GATEWAY_PORT),
    webPort: configuredPort(env["XUENESS_MAGPIE_WEB_PORT"], DEFAULT_WEB_PORT),
    webKey: randomBytes(16).toString("hex"),
  };
}

/** The persisted identity of this instance, or a fresh one on first run or after a corrupt file. */
export function readRuntime(layout: Layout): Runtime {
  try {
    const value = JSON.parse(readFileSync(join(layout.root, RUNTIME_FILE), "utf8")) as Record<string, unknown>;
    const gatewayPort = port(value["gatewayPort"]);
    const webPort = port(value["webPort"]);
    const webKey = value["webKey"];
    if (gatewayPort !== null && webPort !== null && gatewayPort !== webPort
      && typeof webKey === "string" && KEY_PATTERN.test(webKey)) {
      return { apiVersion: 1, gatewayPort, webPort, webKey, ...(value["accountDiscovery"] === false ? { legacyDiscoveryOff: true } : {}) };
    }
  } catch { /* first run, or a corrupt file: start from a fresh identity */ }
  return freshRuntime(layout.env);
}

function writeAtomic(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text, { encoding: "utf8", mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/** Whether the plugin's own magpie has ever run here (its ports, or its settings from an earlier version). */
export function hasOwnInstance(layout: Layout): boolean {
  return existsSync(join(layout.root, RUNTIME_FILE)) || existsSync(join(layout.config, "magpie", "settings.json"));
}

export function ensureLayout(layout: Layout): void {
  for (const dir of [layout.root, layout.config, layout.cache, layout.state]) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function writeRuntime(layout: Layout, runtime: Runtime): void {
  ensureLayout(layout);
  const { legacyDiscoveryOff, ...rest } = runtime;
  // An "off" not yet moved into magpie stays in the file in its old form, so it is moved at a later start.
  const saved = legacyDiscoveryOff ? { ...rest, accountDiscovery: false } : rest;
  writeAtomic(join(layout.root, RUNTIME_FILE), `${JSON.stringify(saved, null, 2)}\n`);
}

/**
 * Whether magpie reads agents' sign-ins and serves subscriptions: magpie's own saved setting
 * (Settings › Privacy › Subscription accounts, `magpie accounts discovery on|off`), which the console,
 * the CLI and the panel's switch all change. No settings file yet means on (magpie's default);
 * null when the file can't be read or parsed, so the caller keeps what it knew.
 */
export function readAccountDiscovery(layout: Layout): boolean | null {
  try {
    const value: unknown = JSON.parse(readFileSync(join(layout.config, "magpie", "settings.json"), "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return (value as Record<string, unknown>)["noAccountDiscovery"] !== true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? true : null;
  }
}

/** The version pinned in `upstream.json`, which the packaging step copies next to the program. */
export function bundledVersion(layout: Layout): string {
  try {
    const value = JSON.parse(readFileSync(join(layout.assets, "upstream.json"), "utf8")) as Record<string, unknown>;
    return typeof value["version"] === "string" ? value["version"] : "unknown";
  } catch { return "unknown"; }
}

/** The last model list magpie answered, or an empty list when none was kept. */
export function readModelsCache(layout: Layout, source: keyof typeof MODELS_FILES = "own"): Model[] {
  try {
    const value = JSON.parse(readFileSync(join(layout.root, MODELS_FILES[source]), "utf8")) as Record<string, unknown>;
    const rows = value["models"];
    // Older caches predate `profileId`; it is always derived from the real id.
    return Array.isArray(rows) ? rows.filter(isModel).map((row) => ({ ...row, profileId: profileIdFor(row.id) })) : [];
  } catch { return []; }
}

export function writeModelsCache(layout: Layout, models: readonly Model[], source: keyof typeof MODELS_FILES = "own"): void {
  ensureLayout(layout);
  writeAtomic(join(layout.root, MODELS_FILES[source]), `${JSON.stringify({ updatedAt: new Date().toISOString(), models }, null, 2)}\n`);
}

function isModel(value: unknown): value is Model {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row["id"] === "string" && typeof row["name"] === "string" && typeof row["group"] === "boolean";
}
