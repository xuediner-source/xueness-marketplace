/**
 * Jailed state storage under `<stateDir>/colab/` (0o700 directories, 0o600 files).
 *
 * Refuses symlinks/reparse points and writes atomically via mkstemp + fsync + replace. It holds the plugin
 * settings, the deployment records, the dedicated SSH key and (for the own-OAuth-client sign-in) the refresh
 * token. Access tokens and runtime proxy tokens are never written to disk.
 */
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { isLink, mkstemp, protectPrivateFile, readRegularBytes, realish, replaceFile, writeAll } from "@xueness/sessions";
import {
  ColabError, DEPLOYMENT_ID_PATTERN, validateEngine, validateModelId, validatePort, validateStopTarget,
  type ColabSettings, type DeploymentRecord, type Dict,
} from "./types.ts";

const SETTINGS_FILE = "settings.json";
const DEPLOYMENTS_FILE = "deployments.json";
const OAUTH_TOKEN_FILE = "oauth-token.json";

export interface ColabPaths {
  readonly root: string;
  readonly settingsPath: string;
  readonly deploymentsPath: string;
  readonly oauthTokenPath: string;
  readonly sshKeyPath: string;
  readonly sshPubKeyPath: string;
}

/** The refresh token of the own OAuth client sign-in. */
export interface StoredOAuthToken {
  readonly refreshToken: string;
  readonly scope: string | null;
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
    const session = validateStopTarget(typeof raw["session"] === "string" ? raw["session"] : "");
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
    this.paths = {
      root,
      settingsPath: join(root, SETTINGS_FILE),
      deploymentsPath: join(root, DEPLOYMENTS_FILE),
      oauthTokenPath: join(root, OAUTH_TOKEN_FILE),
      sshKeyPath: join(root, "id_ed25519"),
      sshPubKeyPath: join(root, "id_ed25519.pub"),
    };
  }

  ensureRootDir(): string {
    ensurePrivateDir(this.paths.root, "colab state directory");
    return this.paths.root;
  }

  readSettings(): ColabSettings {
    if (this.cachedSettings) return { ...this.cachedSettings };
    const raw = readJsonFile(this.paths.settingsPath, "settings.json");
    const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
    this.cachedSettings = isObject(raw)
      ? { oauthClientId: text(raw["oauthClientId"]), oauthClientSecret: text(raw["oauthClientSecret"]), adcDisabled: raw["adcDisabled"] === true }
      : { oauthClientId: null, oauthClientSecret: null, adcDisabled: false };
    return { ...this.cachedSettings };
  }

  writeSettings(next: ColabSettings): ColabSettings {
    const text = (value: string | null): string | null => (value && value.trim() !== "" ? value.trim() : null);
    const saved: ColabSettings = {
      oauthClientId: text(next.oauthClientId), oauthClientSecret: text(next.oauthClientSecret), adcDisabled: next.adcDisabled === true,
    };
    this.ensureRootDir();
    writeJsonAtomic(this.paths.settingsPath, saved, "settings.json");
    this.cachedSettings = saved;
    return { ...saved };
  }

  readOAuthToken(): StoredOAuthToken | null {
    const raw = readJsonFile(this.paths.oauthTokenPath, "oauth-token.json");
    if (!isObject(raw) || typeof raw["refreshToken"] !== "string" || raw["refreshToken"] === "") return null;
    return { refreshToken: raw["refreshToken"], scope: typeof raw["scope"] === "string" ? raw["scope"] : null };
  }

  writeOAuthToken(token: StoredOAuthToken): void {
    this.ensureRootDir();
    writeJsonAtomic(this.paths.oauthTokenPath, { refreshToken: token.refreshToken, scope: token.scope }, "oauth-token.json");
  }

  deleteOAuthToken(): void {
    assertNotLink(this.paths.oauthTokenPath, "oauth-token.json");
    if (existsSync(this.paths.oauthTokenPath)) unlinkSync(this.paths.oauthTokenPath);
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

  /** Remove every deployment on one runtime; returns the removed records. */
  removeDeploymentsOfSession(session: string): DeploymentRecord[] {
    const all = this.listDeployments();
    const removed = all.filter((item) => item.session === session);
    if (removed.length > 0) this.saveDeployments(all.filter((item) => item.session !== session));
    return removed;
  }
}
