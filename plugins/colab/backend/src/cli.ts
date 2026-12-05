/**
 * Official Google Colab CLI (`google-colab-cli >= 0.8.1`) runner & output parsers.
 *
 * Security invariants:
 * - Always spawns via `spawn(..., { shell: false })` with argv arrays only.
 * - Always creates `<stateDir>/colab/config/` before `--config` (Discussion #271).
 * - Closes stdin on non-interactive calls and detects OAuth prompts instead of hanging.
 * - Output parsers ignore `[colab]` auto-update/notice banner lines.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { killTree, trackChild } from "@xueness/engine-tools";
import type { ColabStore } from "./store.ts";
import {
  ColabError, INSTALL_COMMANDS, MIN_COLAB_VERSION, isVersionAtLeast, redactSecrets,
  validateAuthMode, validateGpu, validateSessionName, validateStopTarget, validateTpu,
  type ColabAuthMode, type ColabAuthStatus, type ColabCliInfo, type ColabGpu,
  type ColabSessionInfo, type ColabTpu, type ColabUsage,
} from "./types.ts";

const DEFAULT_TIMEOUT_MS = 45_000;
const NEW_SESSION_TIMEOUT_MS = 180_000;
const EXEC_GRACE_MS = 30_000;
const MAX_CAPTURE_BYTES = 512 * 1024;
const OAUTH_PROMPT_RE = /To authorize colab-cli|Enter the authorization code/iu;
const SESSION_LINE_RE = /^\[([^\]]+)\]\s+(\S+)\s+\|\s+Hardware:\s*([^|]+?)\s*\|\s+Shape:\s*([^|]+?)\s*\|\s+Variant:\s*([^|\r\n]+?)(?:\s*\|\s+Status:\s*(.+))?$/u;

export interface CliResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
}

export interface RunCommandOptions {
  timeoutMs?: number;
  stdinText?: string;
  signal?: AbortSignal;
}

function isExecutableFile(filePath: string): boolean {
  try {
    if (!filePath || filePath.includes("\0") || !statSync(filePath).isFile()) return false;
    accessSync(filePath, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function validateCustomBinaryPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\0\r\n]/u.test(trimmed)) throw new ColabError(400, "Colab CLI 路径包含非法字符", "invalid_binary_path");
  if (!isAbsolute(trimmed)) throw new ColabError(400, "自定义 Colab CLI 路径必须是绝对路径", "invalid_binary_path");
  if (!isExecutableFile(trimmed)) throw new ColabError(400, `找不到可执行的 Colab CLI：${trimmed}`, "binary_not_executable");
  return trimmed;
}

function findInPath(name: string, env: NodeJS.ProcessEnv): string | null {
  const rawPath = env["PATH"] ?? env["Path"] ?? "";
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of rawPath.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, `${name}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function discoverSystemBinary(name: string, envKey: string, fallbacks: readonly string[], env: NodeJS.ProcessEnv): string | null {
  const override = env[envKey]?.trim();
  if (override && isExecutableFile(override)) return override;
  const fromPath = findInPath(name, env);
  if (fromPath) return fromPath;
  return fallbacks.find(isExecutableFile) ?? null;
}

function pythonLibraryColabCandidates(home: string): string[] {
  const base = join(home, "Library", "Python");
  if (!existsSync(base)) return [];
  try {
    return readdirSync(base).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((ver) => join(base, ver, "bin", "colab"));
  } catch {
    return [];
  }
}

export function discoverColabBinary(customPath: string | null, env: NodeJS.ProcessEnv): string | null {
  const envOverride = env["XUENESS_COLAB_BIN"]?.trim();
  if (envOverride && isExecutableFile(envOverride)) return envOverride;
  if (customPath && isExecutableFile(customPath)) return customPath;
  const fromPath = findInPath("colab", env);
  if (fromPath) return fromPath;
  const home = env["HOME"] || homedir();
  const candidates = [join(home, ".local", "bin", "colab"), "/opt/homebrew/bin/colab", "/usr/local/bin/colab", ...pythonLibraryColabCandidates(home)];
  return candidates.find(isExecutableFile) ?? null;
}

export const discoverSshBinary = (env: NodeJS.ProcessEnv): string | null =>
  discoverSystemBinary("ssh", "XUENESS_SSH_BIN", ["/usr/bin/ssh", "/opt/homebrew/bin/ssh", "/usr/local/bin/ssh"], env);

export const discoverSshKeygenBinary = (env: NodeJS.ProcessEnv): string | null =>
  discoverSystemBinary("ssh-keygen", "XUENESS_SSH_KEYGEN_BIN", ["/usr/bin/ssh-keygen", "/opt/homebrew/bin/ssh-keygen", "/usr/local/bin/ssh-keygen"], env);

function cleanLines(stdout: string): string[] {
  return stdout.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("[colab]"));
}

export function parseVersionOutput(stdout: string): string | null {
  for (const line of cleanLines(stdout)) {
    const labeled = /^Version:\s*([0-9][0-9A-Za-z.+-]*)/iu.exec(line);
    if (labeled?.[1]) return labeled[1];
    const bare = /(\d+\.\d+\.\d+(?:[A-Za-z0-9.+-]*)?)/u.exec(line);
    if (bare?.[1]) return bare[1];
  }
  return null;
}

export function parseWhoamiOutput(stdout: string): Omit<ColabAuthStatus, "pending"> {
  let provider: string | null = null, email: string | null = null, expiresIn: string | null = null;
  for (const line of cleanLines(stdout)) {
    provider = /^Auth provider:\s*(.+)$/iu.exec(line)?.[1]?.trim() ?? provider;
    email = /^Email:\s*(.+)$/iu.exec(line)?.[1]?.trim() ?? email;
    expiresIn = /^Expires in:\s*(.+)$/iu.exec(line)?.[1]?.trim() ?? expiresIn;
  }
  return { authenticated: Boolean(provider || email), provider, email, expiresIn };
}

export function parseSessionsOutput(stdout: string): ColabSessionInfo[] {
  const sessions: ColabSessionInfo[] = [];
  for (const line of cleanLines(stdout)) {
    if (line.startsWith("Last Execution:")) continue;
    const match = SESSION_LINE_RE.exec(line);
    if (!match) continue;
    sessions.push({
      name: (match[1] ?? "").trim(),
      endpoint: (match[2] ?? "").trim(),
      hardware: (match[3] ?? "").trim(),
      shape: (match[4] ?? "").trim(),
      variant: (match[5] ?? "").trim(),
      status: (match[6] ?? "READY").trim(),
    });
  }
  return sessions;
}

export function parseUsageOutput(stdout: string): ColabUsage | null {
  let balance: number | null = null, ratePerHour: number | null = null, activeAssignments: number | null = null;
  for (const line of cleanLines(stdout)) {
    const b = /^Current balance:\s*([0-9]+(?:\.[0-9]+)?)/iu.exec(line)?.[1];
    if (b) balance = Number(b);
    const r = /^Usage rate:\s*([0-9]+(?:\.[0-9]+)?)/iu.exec(line)?.[1];
    if (r) ratePerHour = Number(r);
    const a = /^Active assignments:\s*(\d+)/iu.exec(line)?.[1];
    if (a) activeAssignments = Number(a);
  }
  return balance === null && ratePerHour === null && activeAssignments === null ? null : { balance, ratePerHour, activeAssignments };
}

export function parseUrlOutput(stdout: string): string | null {
  for (const line of cleanLines(stdout)) {
    const hit = /(https:\/\/[^\s]+)/u.exec(line)?.[1];
    if (hit) return hit;
  }
  return null;
}

export function spawnArgv(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  options: RunCommandOptions = {},
): Promise<CliResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const hasStdin = options.stdinText !== undefined;
    const child = spawn(file, [...args], {
      cwd, env, shell: false, stdio: [hasStdin ? "pipe" : "ignore", "pipe", "pipe"],
      detached: process.platform !== "win32", windowsHide: true,
    });
    const untrack = trackChild(child);
    let outLen = 0, errLen = 0, timedOut = false, cancelled = false, settled = false;
    const outChunks: Buffer[] = [], errChunks: Buffer[] = [];
    let killTimer: NodeJS.Timeout | null = null;
    const terminate = (): void => {
      killTree(child, "SIGTERM");
      killTimer = setTimeout(() => killTree(child, "SIGKILL"), 2500);
      killTimer.unref();
    };
    const onAbort = (): void => { cancelled = true; terminate(); };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
    timer.unref();
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener("abort", onAbort, { once: true });

    const done = (code: number | null, signal: NodeJS.Signals | null, err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
      untrack();
      if (err) return void reject(err);
      resolve({
        exitCode: code, signal, timedOut, cancelled,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      if (outLen < MAX_CAPTURE_BYTES) { outChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - outLen)); outLen += chunk.length; }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (errLen < MAX_CAPTURE_BYTES) { errChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - errLen)); errLen += chunk.length; }
    });
    child.on("error", (error) => done(null, null, error));
    child.on("close", (code, signal) => done(code, signal));
    if (hasStdin && child.stdin) {
      child.stdin.on("error", () => { /* ignore EPIPE if child exits early */ });
      child.stdin.end(options.stdinText, "utf8");
    }
  });
}

export class ColabCli {
  private readonly store: ColabStore;
  private readonly env: NodeJS.ProcessEnv;

  constructor(store: ColabStore, env: NodeJS.ProcessEnv) {
    this.store = store;
    this.env = env;
  }

  resolveColabBinary(): string | null { return discoverColabBinary(this.store.readSettings().colabBinary, this.env); }

  requireColabBinary(): string {
    const bin = this.resolveColabBinary();
    if (!bin) throw new ColabError(503, "未检测到 google-colab-cli，请先安装后再操作", "cli_not_installed");
    return bin;
  }

  authMode(): ColabAuthMode { return validateAuthMode(this.store.readSettings().authMode); }

  private async runColab(subArgs: readonly string[], options: RunCommandOptions = {}): Promise<CliResult> {
    const bin = this.requireColabBinary();
    const cwd = this.store.ensureRootDir();
    const args = subArgs[0] === "version"
      ? [...subArgs]
      : ["--config", this.store.ensureConfigDir(), "--auth", this.authMode(), ...subArgs];
    try {
      return await spawnArgv(bin, args, this.env, cwd, options);
    } catch (error) {
      throw new ColabError(503, `执行 colab CLI 失败：${redactSecrets(error instanceof Error ? error.message : String(error))}`, "cli_spawn_failed");
    }
  }

  private assertOk(result: CliResult, context: string): void {
    const combined = `${result.stderr}\n${result.stdout}`;
    if (result.cancelled) throw new ColabError(499, `${context}已取消`, "cancelled");
    if (OAUTH_PROMPT_RE.test(combined)) throw new ColabError(401, "尚未完成 Google Colab 授权，请先点击登录 Google Colab", "auth_required");
    if (result.timedOut) throw new ColabError(504, `${context}超时`, "cli_timeout");
    if (result.exitCode !== 0) {
      const detail = redactSecrets(result.stderr.trim() || result.stdout.trim() || `退出码 ${result.exitCode ?? "?"}`).slice(0, 400);
      throw new ColabError(502, `${context}失败：${detail}`, "cli_failed");
    }
  }

  async inspectCli(signal?: AbortSignal): Promise<ColabCliInfo> {
    const binary = this.resolveColabBinary();
    const sshAvailable = discoverSshBinary(this.env) !== null;
    const sshKeygenAvailable = discoverSshKeygenBinary(this.env) !== null;
    if (!binary) {
      return { installed: false, version: null, binary: null, minVersionOk: false, sshAvailable, sshKeygenAvailable, installCommands: { ...INSTALL_COMMANDS } };
    }
    let version: string | null = null;
    try {
      const res = await spawnArgv(binary, ["version"], this.env, this.store.ensureRootDir(), { timeoutMs: 10_000, ...(signal ? { signal } : {}) });
      if (res.exitCode === 0) version = parseVersionOutput(res.stdout);
    } catch { /* keep null version */ }
    return {
      installed: true, version, binary, minVersionOk: isVersionAtLeast(version, MIN_COLAB_VERSION),
      sshAvailable, sshKeygenAvailable, installCommands: { ...INSTALL_COMMANDS },
    };
  }

  async whoami(signal?: AbortSignal): Promise<Omit<ColabAuthStatus, "pending">> {
    if (!this.resolveColabBinary()) return { authenticated: false, provider: null, email: null, expiresIn: null };
    const res = await this.runColab(["whoami"], { timeoutMs: 15_000, ...(signal ? { signal } : {}) });
    if (res.cancelled || res.timedOut || OAUTH_PROMPT_RE.test(res.stderr) || OAUTH_PROMPT_RE.test(res.stdout) || res.exitCode !== 0) {
      return { authenticated: false, provider: null, email: null, expiresIn: null };
    }
    return parseWhoamiOutput(res.stdout);
  }

  async logout(): Promise<void> {
    this.assertOk(await this.runColab(["logout"], { timeoutMs: 20_000 }), "退出 Colab 登录");
  }

  async sessions(signal?: AbortSignal): Promise<ColabSessionInfo[]> {
    const res = await this.runColab(["sessions"], { timeoutMs: 30_000, ...(signal ? { signal } : {}) });
    this.assertOk(res, "获取 Colab 运行时列表");
    const meta = this.store.readLocalSessionMeta();
    return parseSessionsOutput(res.stdout).map((item) => {
      const url = meta.get(item.name)?.url;
      return url && url.startsWith("https://colab.research.google.com/") ? { ...item, url } : item;
    });
  }

  async status(sessionName: string, signal?: AbortSignal): Promise<ColabSessionInfo | null> {
    const name = validateSessionName(sessionName);
    const res = await this.runColab(["status", "-s", name], { timeoutMs: 30_000, ...(signal ? { signal } : {}) });
    this.assertOk(res, `查询运行时 ${name} 状态`);
    return parseSessionsOutput(res.stdout)[0] ?? null;
  }

  async createSession(input: { name: string; gpu?: ColabGpu | null; tpu?: ColabTpu | null; highMem?: boolean }, signal?: AbortSignal): Promise<void> {
    const name = validateSessionName(input.name);
    if (input.gpu && input.tpu) throw new ColabError(400, "不能同时指定 GPU 和 TPU", "invalid_hardware");
    const args = ["new", "-s", name];
    if (input.gpu) args.push("--gpu", validateGpu(input.gpu));
    if (input.tpu) args.push("--tpu", validateTpu(input.tpu));
    if (input.highMem) args.push("--high-mem");
    this.assertOk(await this.runColab(args, { timeoutMs: NEW_SESSION_TIMEOUT_MS, ...(signal ? { signal } : {}) }), `创建运行时 ${name}`);
  }

  async stopSession(target: string, signal?: AbortSignal): Promise<void> {
    const safeTarget = validateStopTarget(target);
    this.assertOk(await this.runColab(["stop", "-s", safeTarget], { timeoutMs: 45_000, ...(signal ? { signal } : {}) }), `停止运行时 ${safeTarget}`);
  }

  async usage(signal?: AbortSignal): Promise<ColabUsage | null> {
    const res = await this.runColab(["usage"], { timeoutMs: 20_000, ...(signal ? { signal } : {}) });
    return res.exitCode !== 0 || OAUTH_PROMPT_RE.test(res.stderr) ? null : parseUsageOutput(res.stdout);
  }

  async url(sessionName: string, signal?: AbortSignal): Promise<string | null> {
    const name = validateSessionName(sessionName);
    const res = await this.runColab(["url", "-s", name], { timeoutMs: 15_000, ...(signal ? { signal } : {}) });
    return res.exitCode === 0 ? parseUrlOutput(res.stdout) : null;
  }

  async execPython(sessionName: string, script: string, timeoutSec = 600, signal?: AbortSignal): Promise<CliResult> {
    const name = validateSessionName(sessionName);
    const clampedSec = Math.max(30, Math.min(3600, Math.trunc(timeoutSec)));
    const res = await this.runColab(["exec", "-s", name, "--timeout", String(clampedSec)], {
      timeoutMs: clampedSec * 1000 + EXEC_GRACE_MS, stdinText: script, ...(signal ? { signal } : {}),
    });
    this.assertOk(res, `在运行时 ${name} 上执行部署脚本`);
    return res;
  }
}
