/**
 * Jailed state storage under `<stateDir>/colab/` (0o700 directories, 0o600 files).
 *
 * Refuses symlinks/reparse points, writes atomically via mkstemp + fsync + replace,
 * always creates `config/` before invoking `colab --config <path>` (preventing
 * google-colab-cli Discussion #271), and never exposes Colab runtime proxy tokens
 * stored in `config/sessions.json`.
 */
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { isLink, mkstemp, protectPrivateFile, readRegularBytes, realish, replaceFile, writeAll } from "@xueness/sessions";
import {
  ColabError, DEPLOYMENT_ID_PATTERN, validateAuthMode, validateEngine, validateModelId, validatePort, validateSessionName,
  type ColabSettings, type DeploymentRecord, type Dict,
} from "./types.ts";

const SETTINGS_FILE = "settings.json";
const DEPLOYMENTS_FILE = "deployments.json";

export interface ColabPaths {
  readonly root: string;
  readonly configDir: string;
  readonly sessionsConfigPath: string;
  readonly settingsPath: string;
  readonly deploymentsPath: string;
  readonly sshKeyPath: string;
  readonly sshPubKeyPath: string;
}

export interface StoredSessionMeta {
  readonly name: string;
  readonly endpoint: string | null;
  readonly url: string | null;
  readonly variant: string | null;
  readonly accelerator: string | null;
  readonly machineShape: string | null;
}

function assertNotLink(path: string, label: string): void {
  if (isLink(path)) {
    throw new ColabError(500, `${label} 不能是符号链接`, "unsafe_symlink");
  }
}

function ensurePrivateDir(dir: string, label: string): void {
  assertNotLink(dir, label);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  assertNotLink(dir, label);
  try { chmodSync(dir, 0o700); } catch { /* Windows relies on host ACLs */ }
}

function readJsonFile(path: string, label: string): unknown | null {
  assertNotLink(path, label);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readRegularBytes(path).toString("utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return null;
  }
}

function writeJsonAtomic(path: string, payload: unknown, label: string): void {
  const dir = dirname(path);
  ensurePrivateDir(dir, `${label} parent`);
  assertNotLink(path, label);
  const temporary = mkstemp(dir, ".colab-");
  let fd: number | null = temporary.fd;
  try {
    protectPrivateFile(fd);
    writeAll(fd, Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8"));
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    replaceFile(temporary.path, path);
  } finally {
    if (fd !== null) closeSync(fd);
    if (existsSync(temporary.path)) {
      try { unlinkSync(temporary.path); } catch { /* ignore cleanup error */ }
    }
  }
}

function isObject(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeDeployment(raw: unknown): DeploymentRecord | null {
  if (!isObject(raw)) return null;
  try {
    const id = typeof raw["id"] === "string" ? raw["id"].trim() : "";
    if (!DEPLOYMENT_ID_PATTERN.test(id)) return null;
    const session = validateSessionName(typeof raw["session"] === "string" ? raw["session"] : "");
    const engine = validateEngine(typeof raw["engine"] === "string" ? raw["engine"] : "");
    const model = validateModelId(typeof raw["model"] === "string" ? raw["model"] : "");
    const remotePort = validatePort(Number(raw["remotePort"]), "remotePort");
    const localPort = validatePort(Number(raw["localPort"]), "localPort");
    const rawModels = Array.isArray(raw["models"])
      ? raw["models"].filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : [];
    const contextWindow = typeof raw["contextWindow"] === "number" && Number.isInteger(raw["contextWindow"]) && raw["contextWindow"] >= 1024
      ? raw["contextWindow"]
      : 32768;
    const name = typeof raw["name"] === "string" && raw["name"].trim() !== "" ? raw["name"].trim() : `${model} (${session})`;
    const hardware = typeof raw["hardware"] === "string" && raw["hardware"].trim() !== "" ? raw["hardware"].trim() : "GPU";
    const lastProbeAt = typeof raw["lastProbeAt"] === "string" ? raw["lastProbeAt"] : null;
    const latencyMs = typeof raw["latencyMs"] === "number" && Number.isFinite(raw["latencyMs"]) ? Math.round(raw["latencyMs"]) : null;
    const lastError = typeof raw["lastError"] === "string" ? raw["lastError"] : null;
    const createdAt = typeof raw["createdAt"] === "string" ? raw["createdAt"] : new Date().toISOString();
    return {
      id,
      profileId: `colab.${id}`,
      name,
      session,
      engine,
      model,
      models: rawModels.length > 0 ? rawModels : [model],
      hardware,
      remotePort,
      localPort,
      contextWindow,
      lastProbeAt,
      latencyMs,
      lastError,
      createdAt,
    };
  } catch {
    return null;
  }
}

export class ColabStore {
  readonly paths: ColabPaths;
  private cachedDeployments: DeploymentRecord[] | null = null;
  private cachedSettings: ColabSettings | null = null;

  constructor(stateDir: string) {
    const base = realish(stateDir);
    const root = join(base, "colab");
    const configDir = join(root, "config");
    this.paths = {
      root,
      configDir,
      sessionsConfigPath: join(configDir, "sessions.json"),
      settingsPath: join(root, SETTINGS_FILE),
      deploymentsPath: join(root, DEPLOYMENTS_FILE),
      sshKeyPath: join(root, "id_ed25519"),
      sshPubKeyPath: join(root, "id_ed25519.pub"),
    };
  }

  /** Create `<stateDir>/colab/` and `<stateDir>/colab/config/` (0o700) before any `colab --config` call. */
  ensureConfigDir(): string {
    ensurePrivateDir(this.paths.root, "colab state directory");
    ensurePrivateDir(this.paths.configDir, "colab config directory");
    assertNotLink(this.paths.sessionsConfigPath, "colab sessions.json");
    return this.paths.sessionsConfigPath;
  }

  ensureRootDir(): string {
    ensurePrivateDir(this.paths.root, "colab state directory");
    return this.paths.root;
  }

  readSettings(): ColabSettings {
    if (this.cachedSettings) return { ...this.cachedSettings };
    const raw = readJsonFile(this.paths.settingsPath, "settings.json");
    let colabBinary: string | null = null;
    let authMode: ColabSettings["authMode"] = "oauth2";
    if (isObject(raw)) {
      if (typeof raw["colabBinary"] === "string" && raw["colabBinary"].trim() !== "") {
        colabBinary = raw["colabBinary"].trim();
      }
      if (typeof raw["authMode"] === "string") {
        try { authMode = validateAuthMode(raw["authMode"]); } catch { authMode = "oauth2"; }
      }
    }
    this.cachedSettings = { colabBinary, authMode };
    return { ...this.cachedSettings };
  }

  writeSettings(next: ColabSettings): ColabSettings {
    const saved: ColabSettings = {
      colabBinary: next.colabBinary && next.colabBinary.trim() !== "" ? next.colabBinary.trim() : null,
      authMode: validateAuthMode(next.authMode),
    };
    this.ensureRootDir();
    writeJsonAtomic(this.paths.settingsPath, saved, "settings.json");
    this.cachedSettings = saved;
    return { ...saved };
  }

  listDeployments(): DeploymentRecord[] {
    if (this.cachedDeployments === null) {
      const raw = readJsonFile(this.paths.deploymentsPath, "deployments.json");
      const rows = isObject(raw) && Array.isArray(raw["deployments"]) ? raw["deployments"] : [];
      this.cachedDeployments = rows.map(sanitizeDeployment).filter((item): item is DeploymentRecord => item !== null);
    }
    return this.cachedDeployments.map((item) => ({ ...item, models: [...item.models] }));
  }

  getDeployment(id: string): DeploymentRecord | null {
    return this.listDeployments().find((item) => item.id === id) ?? null;
  }

  saveDeployments(records: DeploymentRecord[]): void {
    const clean = records.map((item) => ({ ...item, profileId: `colab.${item.id}`, models: [...item.models] }));
    this.ensureRootDir();
    writeJsonAtomic(this.paths.deploymentsPath, { apiVersion: 1, deployments: clean }, "deployments.json");
    this.cachedDeployments = clean;
  }

  upsertDeployment(record: DeploymentRecord): DeploymentRecord {
    const all = this.listDeployments();
    const index = all.findIndex((item) => item.id === record.id);
    if (index >= 0) all[index] = record;
    else all.unshift(record);
    this.saveDeployments(all);
    return { ...record, models: [...record.models] };
  }

  removeDeployment(id: string): DeploymentRecord | null {
    const all = this.listDeployments();
    const found = all.find((item) => item.id === id) ?? null;
    if (!found) return null;
    this.saveDeployments(all.filter((item) => item.id !== id));
    return found;
  }

  /**
   * Read ONLY safe metadata from `config/sessions.json` (never returns or logs `token`!).
   * Used to verify a session exists before opening `colab ssh --proxy-mode` (avoiding stray CPU VM creation)
   * and to attach Colab browser URLs when available.
   */
  readLocalSessionMeta(): Map<string, StoredSessionMeta> {
    const map = new Map<string, StoredSessionMeta>();
    const raw = readJsonFile(this.paths.sessionsConfigPath, "sessions.json");
    if (!isObject(raw)) return map;
    for (const [key, entry] of Object.entries(raw)) {
      if (!isObject(entry)) continue;
      const name = typeof entry["name"] === "string" && entry["name"].trim() !== "" ? entry["name"].trim() : key;
      const endpoint = typeof entry["endpoint"] === "string" && entry["endpoint"].trim() !== "" ? entry["endpoint"].trim() : null;
      const rawUrl = typeof entry["url"] === "string" && /^https:\/\/[^\s]+$/u.test(entry["url"].trim()) ? entry["url"].trim() : null;
      const variant = typeof entry["variant"] === "string" ? entry["variant"] : null;
      const accelerator = typeof entry["accelerator"] === "string" ? entry["accelerator"] : null;
      const machineShape = typeof entry["machine_shape"] === "string" ? entry["machine_shape"] : null;
      map.set(name, { name, endpoint, url: rawUrl, variant, accelerator, machineShape });
    }
    return map;
  }

  hasLocalSession(name: string): boolean {
    return this.readLocalSessionMeta().has(name);
  }
}
