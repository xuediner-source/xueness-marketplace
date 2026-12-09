/**
 * Loopback-only OpenSSH port-forwarding tunnels to Google Colab runtimes, without the Colab CLI.
 *
 * How it connects: for every `ssh` process a one-shot bridge listens on `127.0.0.1:<random>`, accepts exactly one
 * connection (then stops listening) and pipes it to the runtime proxy's SSH endpoint
 * `wss://<proxy host>/colab/ssh?colab-runtime-proxy-token=...&colab-client-agent=colab-cli&colab-client-agent=ssh-mode-proxy`
 * with the headers `X-Colab-Ssh-Pubkey` and `X-Colab-Client-Agent` (and no Origin), as `colab ssh --proxy-mode` of
 * google-colab-cli (Apache-2.0) does. `ssh` connects to the bridge as `root@127.0.0.1`.
 *
 * Security & operational invariants:
 * - Dedicated Ed25519 key `<stateDir>/colab/id_ed25519` (0o600); Colab rejects ssh-rsa.
 * - The bridge only listens on loopback, serves one connection and refuses a second one; the proxy token is only
 *   sent to the validated runtime proxy host.
 * - `ssh` runs with `-F <null device>`, `IdentitiesOnly`, `ControlMaster=no`, `ControlPath=none`, `BatchMode`,
 *   `ExitOnForwardFailure`, forwards bind to `127.0.0.1` only.
 * - Every child is tracked via `trackChild` and torn down with `killTree`; closing a tunnel closes its bridge.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { delimiter, join } from "node:path";
import { killTree, trackChild } from "@xueness/engine-tools";
import { isLink } from "@xueness/sessions";
import { CLIENT_AGENT } from "./colab-api.ts";
import type { ColabStore } from "./store.ts";
import { ColabError, redactSecrets, validatePort, validateStopTarget, type ColabRuntimeConn, type TunnelState } from "./types.ts";
import { WsClient, type WsOptions } from "./ws.ts";

const TUNNEL_READY_TIMEOUT_MS = 65_000;
const TUNNEL_POLL_MS = 250;
const DEFAULT_PROBE_TIMEOUT_MS = 8_000;
const MAX_PROBE_BYTES = 512 * 1024;
const BRIDGE_IDLE_MS = 60_000;
const MAX_CAPTURE_BYTES = 512 * 1024;

export interface TunnelStatus {
  state: TunnelState;
  lastError: string | null;
  pid: number | null;
  localPort: number | null;
}

export interface ProbeResult {
  ok: boolean;
  models: string[];
  latencyMs: number | null;
  error: string | null;
}

export interface OpenTunnelOptions {
  deploymentId: string;
  /** Runtime endpoint id. */
  session: string;
  remotePort: number;
  localPort: number;
  force?: boolean;
  signal?: AbortSignal;
}

/** Resolves a runtime endpoint to fresh proxy credentials (throws when it is no longer assigned). */
export interface RuntimeResolver {
  resolve(endpoint: string, signal?: AbortSignal): Promise<ColabRuntimeConn>;
}

interface ActiveTunnel {
  deploymentId: string;
  session: string;
  localPort: number;
  remotePort: number;
  child: ChildProcess;
  bridge: SshBridge;
  untrack: () => void;
  state: TunnelState;
  lastError: string | null;
  stderrTail: string;
  closing: boolean;
}

/** Strict POSIX single-quoting for a remote shell command. */
export function posixQuote(token: string): string {
  return `'${token.replace(/'/gu, "'\\''")}'`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

// ---- local programs --------------------------------------------------------------------------------------------

function isExecutableFile(filePath: string): boolean {
  try {
    if (!filePath || filePath.includes("\0") || !statSync(filePath).isFile()) return false;
    accessSync(filePath, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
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

function discoverSystemBinary(name: string, envKey: string, env: NodeJS.ProcessEnv): string | null {
  const override = env[envKey]?.trim();
  if (override && isExecutableFile(override)) return override;
  const fromPath = findInPath(name, env);
  if (fromPath) return fromPath;
  const fallbacks = process.platform === "win32"
    ? [join(env["SystemRoot"] || env["SYSTEMROOT"] || "C:\\Windows", "System32", "OpenSSH", `${name}.exe`)]
    : [`/usr/bin/${name}`, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`];
  return fallbacks.find(isExecutableFile) ?? null;
}

export const discoverSshBinary = (env: NodeJS.ProcessEnv): string | null => discoverSystemBinary("ssh", "XUENESS_SSH_BIN", env);
export const discoverSshKeygenBinary = (env: NodeJS.ProcessEnv): string | null => discoverSystemBinary("ssh-keygen", "XUENESS_SSH_KEYGEN_BIN", env);

interface SpawnResult { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; cancelled: boolean }

function spawnArgv(
  file: string, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string,
  options: { timeoutMs: number; stdinText?: string; signal?: AbortSignal },
): Promise<SpawnResult> {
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
    const timer = setTimeout(() => { timedOut = true; terminate(); }, options.timeoutMs);
    timer.unref();
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener("abort", onAbort, { once: true });
    const done = (code: number | null, err?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
      untrack();
      if (err) return void reject(err);
      resolve({ exitCode: code, timedOut, cancelled, stdout: Buffer.concat(outChunks).toString("utf8"), stderr: Buffer.concat(errChunks).toString("utf8") });
    };
    child.stdout?.on("data", (chunk: Buffer) => { if (outLen < MAX_CAPTURE_BYTES) { outChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - outLen)); outLen += chunk.length; } });
    child.stderr?.on("data", (chunk: Buffer) => { if (errLen < MAX_CAPTURE_BYTES) { errChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - errLen)); errLen += chunk.length; } });
    child.on("error", (error) => done(null, error));
    child.on("close", (code) => done(code));
    if (hasStdin && child.stdin) {
      child.stdin.on("error", () => { /* EPIPE when the child exits early */ });
      child.stdin.end(options.stdinText, "utf8");
    }
  });
}

function canConnectLoopback(port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export function isLoopbackPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

export function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", (error) => reject(new ColabError(503, `无法分配本机回环端口：${error.message}`, "port_alloc_failed")));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new ColabError(503, "无法获取本机回环端口", "port_alloc_failed")));
        return;
      }
      const assigned = address.port;
      server.close(() => resolve(assigned));
    });
  });
}

// ---- the one-shot SSH bridge -----------------------------------------------------------------------------------

export interface SshBridgeOptions {
  /** Runtime proxy origin (validated by the caller), e.g. `https://<host>`. */
  proxyUrl: string;
  token: string;
  /** The `ssh-ed25519 ...` public key line. */
  publicKey: string;
  connect?: (options: WsOptions) => Promise<WsClient>;
  idleTimeoutMs?: number;
}

export interface SshBridge {
  /** Loopback port `ssh` must connect to. */
  readonly port: number;
  /** Resolves when the bridge has ended (connection finished or never made). */
  readonly done: Promise<void>;
  close(): void;
}

/**
 * Listen on `127.0.0.1:0` for exactly one connection and pipe it to the runtime's SSH WebSocket. The listener is
 * closed as soon as the first connection is accepted, so a second connection is refused; if nobody connects the
 * listener closes after the idle timeout.
 */
export async function openSshBridge(options: SshBridgeOptions): Promise<SshBridge> {
  const key = options.publicKey.trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n\0]*)?$/u.test(key)) throw new ColabError(500, "SSH 公钥格式无效", "bad_public_key");
  const target = new URL(options.proxyUrl);
  const wsUrl = new URL(`${target.origin}/colab/ssh`);
  wsUrl.protocol = target.protocol === "https:" ? "wss:" : "ws:";
  wsUrl.searchParams.append("colab-runtime-proxy-token", options.token);
  wsUrl.searchParams.append("colab-client-agent", CLIENT_AGENT);
  wsUrl.searchParams.append("colab-client-agent", "ssh-mode-proxy");
  const connect = options.connect ?? WsClient.connect;
  let ws: WsClient | null = null;
  let client: Socket | null = null;
  let accepted = false;
  let ended = false;
  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  const server: Server = createServer({ pauseOnConnect: true });
  const end = (): void => {
    if (ended) return;
    ended = true;
    clearTimeout(idle);
    server.close();
    client?.destroy();
    ws?.terminate();
    resolveDone();
  };
  const idle = setTimeout(() => { if (!accepted) end(); }, options.idleTimeoutMs ?? BRIDGE_IDLE_MS);
  idle.unref();
  server.on("connection", (socket) => {
    if (accepted || ended) { socket.destroy(); return; }
    accepted = true;
    clearTimeout(idle);
    server.close();
    client = socket;
    socket.on("error", end);
    socket.on("close", end);
    connect({ url: wsUrl.toString(), headers: { "X-Colab-Ssh-Pubkey": key, "X-Colab-Client-Agent": CLIENT_AGENT } }).then((socketWs) => {
      if (ended) { socketWs.terminate(); return; }
      ws = socketWs;
      socketWs.on("message", (data) => { if (!socket.destroyed) socket.write(data); });
      socketWs.on("close", end);
      socketWs.on("error", () => { /* close follows */ });
      socket.on("data", (chunk: Buffer) => socketWs.sendBinary(chunk));
      socket.resume();
    }, () => end());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  const port = (server.address() as { port: number }).port;
  return { port, done, close: end };
}

// ---- the tunnel manager ----------------------------------------------------------------------------------------

export class ColabTunnelManager {
  private readonly store: ColabStore;
  private readonly runtimes: RuntimeResolver;
  private readonly env: NodeJS.ProcessEnv;
  private readonly connect: ((options: WsOptions) => Promise<WsClient>) | undefined;
  private readonly tunnels = new Map<string, ActiveTunnel>();

  constructor(store: ColabStore, runtimes: RuntimeResolver, env: NodeJS.ProcessEnv, connect?: (options: WsOptions) => Promise<WsClient>) {
    this.store = store;
    this.runtimes = runtimes;
    this.env = env;
    this.connect = connect;
  }

  requireSshBinary(): string {
    const bin = discoverSshBinary(this.env);
    if (!bin) throw new ColabError(503, "未找到本机 ssh 命令（Windows 请启用 OpenSSH 客户端），无法建立安全隧道", "ssh_missing");
    return bin;
  }

  async ensureSshKey(signal?: AbortSignal): Promise<string> {
    this.store.ensureRootDir();
    const keyPath = this.store.paths.sshKeyPath;
    const pubPath = this.store.paths.sshPubKeyPath;
    if (isLink(keyPath) || isLink(pubPath)) throw new ColabError(500, "SSH 密钥路径不能是符号链接", "unsafe_symlink");
    if (existsSync(keyPath) && existsSync(pubPath)) {
      try { chmodSync(keyPath, 0o600); } catch { /* ignore on Windows */ }
      return keyPath;
    }
    const keygen = discoverSshKeygenBinary(this.env);
    if (!keygen) throw new ColabError(503, "未找到 ssh-keygen，无法生成 Ed25519 密钥", "ssh_keygen_missing");
    const res = await spawnArgv(keygen, ["-t", "ed25519", "-N", "", "-C", "xueness-colab", "-f", keyPath], this.env, this.store.paths.root,
      { timeoutMs: 20_000, ...(signal ? { signal } : {}) });
    if (res.exitCode !== 0 || !existsSync(keyPath)) {
      throw new ColabError(502, `生成 Ed25519 SSH 密钥失败：${redactSecrets(res.stderr.trim() || res.stdout.trim())}`, "ssh_keygen_failed");
    }
    try { chmodSync(keyPath, 0o600); } catch { /* ignore on Windows */ }
    return keyPath;
  }

  private publicKeyLine(): string {
    const line = readFileSync(this.store.paths.sshPubKeyPath, "utf8").split(/\r?\n/u)[0]?.trim() ?? "";
    if (!line) throw new ColabError(500, "SSH 公钥为空", "bad_public_key");
    return line;
  }

  private sshBaseArgs(keyPath: string, bridgePort: number): string[] {
    const nul = process.platform === "win32" ? "NUL" : "/dev/null";
    return [
      "-F", nul,
      "-p", String(bridgePort),
      "-o", "User=root",
      "-o", "HostKeyAlias=colab-runtime",
      "-o", "StrictHostKeyChecking=no",
      "-o", `UserKnownHostsFile=${nul}`,
      "-o", "BatchMode=yes",
      "-o", "IdentitiesOnly=yes",
      "-o", "ControlMaster=no",
      "-o", "ControlPath=none",
      "-o", "ExitOnForwardFailure=yes",
      "-o", "ConnectTimeout=60",
      "-o", "ServerAliveInterval=30",
      "-o", "ServerAliveCountMax=3",
      "-o", "LogLevel=ERROR",
      "-i", keyPath,
    ];
  }

  private async newBridge(endpoint: string, signal?: AbortSignal): Promise<SshBridge> {
    await this.ensureSshKey(signal);
    const conn = await this.runtimes.resolve(validateStopTarget(endpoint), signal);
    return openSshBridge({ proxyUrl: conn.url, token: conn.token, publicKey: this.publicKeyLine(), ...(this.connect ? { connect: this.connect } : {}) });
  }

  /** Stage an optional HuggingFace token over SSH stdin into a `0600` file, keeping it out of any exec code. */
  async writeRemoteSecretFile(endpoint: string, remotePath: string, secretValue: string, signal?: AbortSignal): Promise<void> {
    if (!/^\/tmp\/\.[A-Za-z0-9._-]{1,48}$/u.test(remotePath)) throw new ColabError(400, "非法的远端临时密钥路径", "invalid_secret_path");
    const sshBin = this.requireSshBinary();
    const keyPath = await this.ensureSshKey(signal);
    const bridge = await this.newBridge(endpoint, signal);
    try {
      const res = await spawnArgv(sshBin, [...this.sshBaseArgs(keyPath, bridge.port), "127.0.0.1", `umask 077 && cat > ${posixQuote(remotePath)}`],
        this.env, this.store.paths.root, { timeoutMs: 60_000, stdinText: `${secretValue.trim()}\n`, ...(signal ? { signal } : {}) });
      if (res.exitCode !== 0) throw new ColabError(502, `通过 SSH 安全传输 HF_TOKEN 失败：${redactSecrets(res.stderr.trim() || "SSH 写入失败")}`, "ssh_secret_failed");
    } finally {
      bridge.close();
    }
  }

  async open(options: OpenTunnelOptions): Promise<TunnelStatus> {
    const session = validateStopTarget(options.session);
    const remotePort = validatePort(options.remotePort, "remotePort");
    const localPort = validatePort(options.localPort, "localPort");
    await this.closeOne(options.deploymentId);

    const sshBin = this.requireSshBinary();
    const keyPath = await this.ensureSshKey(options.signal);
    // Fails with `session_not_found` when the runtime is gone, before anything is started.
    const bridge = await this.newBridge(session, options.signal);
    const args = [...this.sshBaseArgs(keyPath, bridge.port), "-N", "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, "127.0.0.1"];

    let child: ChildProcess;
    try {
      child = spawn(sshBin, args, {
        cwd: this.store.paths.root, env: this.env, shell: false, stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32", windowsHide: true,
      });
    } catch (error) {
      bridge.close();
      throw new ColabError(502, `无法启动 ssh：${redactSecrets(error instanceof Error ? error.message : String(error))}`, "tunnel_failed");
    }
    const untrack = trackChild(child);
    const entry: ActiveTunnel = {
      deploymentId: options.deploymentId, session, localPort, remotePort, child, bridge, untrack,
      state: "connecting", lastError: null, stderrTail: "", closing: false,
    };
    this.tunnels.set(options.deploymentId, entry);

    const capture = (chunk: Buffer): void => { entry.stderrTail = (entry.stderrTail + redactSecrets(chunk.toString("utf8"))).slice(-2048); };
    child.stderr?.on("data", capture);
    child.stdout?.on("data", capture);
    child.on("error", (error) => { entry.lastError = redactSecrets(error.message); entry.state = "error"; });
    child.on("close", (code, signal) => {
      entry.untrack();
      bridge.close();
      if (this.tunnels.get(options.deploymentId) === entry) {
        if (entry.closing) {
          this.tunnels.delete(options.deploymentId);
        } else {
          entry.state = code === 0 ? "disconnected" : "error";
          entry.lastError = entry.stderrTail.trim() || `SSH 隧道已断开（${signal ?? `退出码 ${code ?? "?"}`}）`;
        }
      }
    });

    const deadline = Date.now() + TUNNEL_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (options.signal?.aborted) {
        await this.closeOne(options.deploymentId);
        throw new ColabError(499, "建立 SSH 隧道已取消", "cancelled");
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        const msg = entry.stderrTail.trim() || entry.lastError || `SSH 隧道意外退出（退出码 ${child.exitCode ?? "?"}）`;
        this.tunnels.delete(options.deploymentId);
        bridge.close();
        throw new ColabError(502, `建立 SSH 隧道失败：${msg.slice(0, 400)}`, "tunnel_failed");
      }
      if (await canConnectLoopback(localPort, 300)) {
        entry.state = "connected";
        entry.lastError = null;
        return this.status(options.deploymentId);
      }
      await sleep(TUNNEL_POLL_MS);
    }
    await this.closeOne(options.deploymentId);
    throw new ColabError(504, `等待 SSH 隧道端口 127.0.0.1:${localPort} 就绪超时`, "tunnel_timeout");
  }

  async closeOne(deploymentId: string): Promise<void> {
    const entry = this.tunnels.get(deploymentId);
    if (!entry) return;
    entry.closing = true;
    this.tunnels.delete(deploymentId);
    entry.bridge.close();
    if (entry.child.exitCode === null && entry.child.signalCode === null) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(forceTimer);
          clearTimeout(giveUpTimer);
          resolve();
        };
        entry.child.once("close", done);
        killTree(entry.child, "SIGTERM");
        const forceTimer = setTimeout(() => killTree(entry.child, "SIGKILL"), 2000);
        const giveUpTimer = setTimeout(done, 4000);
        forceTimer.unref();
        giveUpTimer.unref();
      });
    }
    entry.untrack();
  }

  async closeBySession(endpoint: string): Promise<void> {
    const ids = [...this.tunnels.values()].filter((t) => t.session === endpoint).map((t) => t.deploymentId);
    await Promise.all(ids.map((id) => this.closeOne(id)));
  }

  async closeAll(): Promise<void> {
    const ids = [...this.tunnels.keys()];
    await Promise.all(ids.map((id) => this.closeOne(id)));
  }

  status(deploymentId: string): TunnelStatus {
    const entry = this.tunnels.get(deploymentId);
    if (!entry) return { state: "disconnected", lastError: null, pid: null, localPort: null };
    const alive = entry.child.exitCode === null && entry.child.signalCode === null;
    if (!alive && (entry.state === "connected" || entry.state === "connecting")) entry.state = "disconnected";
    return { state: entry.state, lastError: entry.lastError, pid: alive ? (entry.child.pid ?? null) : null, localPort: entry.localPort };
  }

  /** Loopback-only `GET http://127.0.0.1:<localPort>/v1/models` with bounded timeout and response cap. */
  probe(localPort: number, apiKey?: string, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS): Promise<ProbeResult> {
    const port = validatePort(localPort, "localPort");
    const started = performance.now();
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: ProbeResult): void => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const headers: Record<string, string> = { Accept: "application/json" };
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
      const req = httpRequest({ host: "127.0.0.1", port, path: "/v1/models", method: "GET", headers, timeout: timeoutMs }, (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          if (total < MAX_PROBE_BYTES) { chunks.push(chunk.subarray(0, MAX_PROBE_BYTES - total)); total += chunk.length; }
        });
        res.on("end", () => {
          const latencyMs = Math.max(1, Math.round(performance.now() - started));
          const statusCode = res.statusCode ?? 0;
          if (statusCode < 200 || statusCode >= 300) return finish({ ok: false, models: [], latencyMs, error: `HTTP ${statusCode}` });
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
            const data = Array.isArray(parsed["data"]) ? parsed["data"] : [];
            const models = data
              .map((row) => (typeof row === "object" && row !== null && typeof (row as Record<string, unknown>)["id"] === "string"
                ? ((row as Record<string, unknown>)["id"] as string).trim() : ""))
              .filter(Boolean);
            finish({ ok: true, models, latencyMs, error: null });
          } catch {
            finish({ ok: false, models: [], latencyMs, error: "无法解析 /v1/models JSON 响应" });
          }
        });
      });
      req.on("timeout", () => { req.destroy(); finish({ ok: false, models: [], latencyMs: null, error: "探测 /v1/models 超时" }); });
      req.on("error", (error) => finish({ ok: false, models: [], latencyMs: null, error: redactSecrets(error.message) }));
      req.end();
    });
  }
}
