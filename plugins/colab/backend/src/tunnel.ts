/**
 * Loopback-only OpenSSH port-forwarding tunnel manager for Google Colab runtimes.
 *
 * Security & operational invariants:
 * - Generates a dedicated Ed25519 key `<stateDir>/colab/id_ed25519` (0o600); Colab rejects ssh-rsa.
 * - Verifies session exists in `--config` (`sessions.json`) before spawning `ssh`
 *   (prevents `colab ssh --proxy-mode` from silently creating a stray CPU VM).
 * - Uses `-F /dev/null`, POSIX single-quoted `ProxyCommand`, `ControlMaster=no`, `ControlPath=none`,
 *   `ControlPersist=no`, `ExitOnForwardFailure=yes`, `BatchMode=yes`, `127.0.0.1` loopback binding only.
 * - Tracks every child via `trackChild` and tears down process trees via `killTree`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createConnection, createServer } from "node:net";
import { killTree, trackChild } from "@xueness/engine-tools";
import { isLink } from "@xueness/sessions";
import { discoverSshBinary, discoverSshKeygenBinary, spawnArgv, type ColabCli } from "./cli.ts";
import type { ColabStore } from "./store.ts";
import {
  ColabError, redactSecrets, validatePort, validateSessionName,
  type TunnelState,
} from "./types.ts";

const TUNNEL_READY_TIMEOUT_MS = 65_000;
const TUNNEL_POLL_MS = 250;
const DEFAULT_PROBE_TIMEOUT_MS = 8_000;
const MAX_PROBE_BYTES = 512 * 1024;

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
  session: string;
  remotePort: number;
  localPort: number;
  force?: boolean;
  signal?: AbortSignal;
}

interface ActiveTunnel {
  deploymentId: string;
  session: string;
  localPort: number;
  remotePort: number;
  child: ChildProcess;
  untrack: () => void;
  state: TunnelState;
  lastError: string | null;
  stderrTail: string;
  closing: boolean;
}

/** Strict POSIX single-quoting for OpenSSH `ProxyCommand` (`/bin/sh -c`). */
export function posixQuote(token: string): string {
  return `'${token.replace(/'/gu, "'\\''")}'`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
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

export class ColabTunnelManager {
  private readonly store: ColabStore;
  private readonly cli: ColabCli;
  private readonly env: NodeJS.ProcessEnv;
  private readonly tunnels = new Map<string, ActiveTunnel>();

  constructor(store: ColabStore, cli: ColabCli, env: NodeJS.ProcessEnv) {
    this.store = store;
    this.cli = cli;
    this.env = env;
  }

  private requireSshBinary(): string {
    const bin = discoverSshBinary(this.env);
    if (!bin) throw new ColabError(503, "未找到本机 ssh 命令，无法建立安全隧道", "ssh_missing");
    return bin;
  }

  async ensureSshKey(signal?: AbortSignal): Promise<string> {
    this.store.ensureRootDir();
    const keyPath = this.store.paths.sshKeyPath;
    const pubPath = this.store.paths.sshPubKeyPath;
    if (isLink(keyPath) || isLink(pubPath)) {
      throw new ColabError(500, "SSH 密钥路径不能是符号链接", "unsafe_symlink");
    }
    if (existsSync(keyPath) && existsSync(pubPath)) {
      try { chmodSync(keyPath, 0o600); } catch { /* ignore on Windows */ }
      return keyPath;
    }
    const keygen = discoverSshKeygenBinary(this.env);
    if (!keygen) throw new ColabError(503, "未找到 ssh-keygen，无法生成 Ed25519 密钥", "ssh_keygen_missing");
    const res = await spawnArgv(
      keygen,
      ["-t", "ed25519", "-N", "", "-C", "xueness-colab", "-f", keyPath],
      this.env,
      this.store.paths.root,
      { timeoutMs: 20_000, ...(signal ? { signal } : {}) },
    );
    if (res.exitCode !== 0 || !existsSync(keyPath)) {
      throw new ColabError(502, `生成 Ed25519 SSH 密钥失败：${redactSecrets(res.stderr.trim() || res.stdout.trim())}`, "ssh_keygen_failed");
    }
    try { chmodSync(keyPath, 0o600); } catch { /* ignore on Windows */ }
    return keyPath;
  }

  private buildSshBaseArgs(session: string, keyPath: string, force = false): string[] {
    const colabBin = this.cli.requireColabBinary();
    const configPath = this.store.ensureConfigDir();
    const authMode = this.cli.authMode();
    const proxyParts = [
      colabBin,
      "--auth", authMode,
      "--config", configPath,
      "ssh", "--proxy-mode",
      "-s", session,
      "-i", keyPath,
      ...(force ? ["--force"] : []),
    ];
    const proxyCommand = proxyParts.map(posixQuote).join(" ");
    return [
      "-F", "/dev/null",
      "-o", `ProxyCommand=${proxyCommand}`,
      "-o", "StrictHostKeyChecking=no",
      "-o", "UserKnownHostsFile=/dev/null",
      "-o", "BatchMode=yes",
      "-o", "ControlMaster=no",
      "-o", "ControlPath=none",
      "-o", "ControlPersist=no",
      "-o", "ExitOnForwardFailure=yes",
      "-o", "ConnectTimeout=60",
      "-o", "ServerAliveInterval=30",
      "-o", "ServerAliveCountMax=3",
      "-o", "LogLevel=ERROR",
      "-i", keyPath,
    ];
  }

  /**
   * Stage an optional HuggingFace token over SSH stdin into a `0600` file,
   * keeping secrets completely out of `colab exec` history logs.
   */
  async writeRemoteSecretFile(sessionName: string, remotePath: string, secretValue: string, signal?: AbortSignal): Promise<void> {
    const session = validateSessionName(sessionName);
    if (!/^\/tmp\/\.[A-Za-z0-9._-]{1,48}$/u.test(remotePath)) {
      throw new ColabError(400, "非法的远端临时密钥路径", "invalid_secret_path");
    }
    if (!this.store.hasLocalSession(session)) {
      throw new ColabError(404, `本地状态中不存在运行时 ${session}，拒绝自动创建空运行时`, "session_not_found");
    }
    const sshBin = this.requireSshBinary();
    const keyPath = await this.ensureSshKey(signal);
    const args = [
      ...this.buildSshBaseArgs(session, keyPath, false),
      "root@colab-runtime",
      `umask 077 && cat > ${posixQuote(remotePath)}`,
    ];
    const res = await spawnArgv(sshBin, args, this.env, this.store.paths.root, {
      timeoutMs: 60_000,
      stdinText: `${secretValue.trim()}\n`,
      ...(signal ? { signal } : {}),
    });
    if (res.exitCode !== 0) {
      throw new ColabError(502, `通过 SSH 安全传输 HF_TOKEN 失败：${redactSecrets(res.stderr.trim() || "SSH 写入失败")}`, "ssh_secret_failed");
    }
  }

  async open(options: OpenTunnelOptions): Promise<TunnelStatus> {
    const session = validateSessionName(options.session);
    const remotePort = validatePort(options.remotePort, "remotePort");
    const localPort = validatePort(options.localPort, "localPort");

    // Critical safety check (#5 pitfall 2): never invoke `colab ssh --proxy-mode` for an unknown session.
    if (!this.store.hasLocalSession(session)) {
      throw new ColabError(404, `运行时 ${session} 不存在于当前 Colab 状态中，请先同步或重新部署`, "session_not_found");
    }

    await this.closeOne(options.deploymentId);

    const sshBin = this.requireSshBinary();
    const keyPath = await this.ensureSshKey(options.signal);
    const args = [
      ...this.buildSshBaseArgs(session, keyPath, options.force === true),
      "-N",
      "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
      "root@colab-runtime",
    ];

    const child = spawn(sshBin, args, {
      cwd: this.store.paths.root,
      env: this.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const untrack = trackChild(child);
    const entry: ActiveTunnel = {
      deploymentId: options.deploymentId,
      session,
      localPort,
      remotePort,
      child,
      untrack,
      state: "connecting",
      lastError: null,
      stderrTail: "",
      closing: false,
    };
    this.tunnels.set(options.deploymentId, entry);

    const capture = (chunk: Buffer): void => {
      entry.stderrTail = (entry.stderrTail + redactSecrets(chunk.toString("utf8"))).slice(-2048);
    };
    child.stderr?.on("data", capture);
    child.stdout?.on("data", capture);
    child.on("error", (error) => {
      entry.lastError = redactSecrets(error.message);
      entry.state = "error";
    });
    child.on("close", (code, signal) => {
      entry.untrack();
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

  async closeBySession(sessionName: string): Promise<void> {
    const ids = [...this.tunnels.values()].filter((t) => t.session === sessionName).map((t) => t.deploymentId);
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
    if (!alive && (entry.state === "connected" || entry.state === "connecting")) {
      entry.state = "disconnected";
    }
    return {
      state: entry.state,
      lastError: entry.lastError,
      pid: alive ? (entry.child.pid ?? null) : null,
      localPort: entry.localPort,
    };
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
      const req = httpRequest(
        { host: "127.0.0.1", port, path: "/v1/models", method: "GET", headers, timeout: timeoutMs },
        (res) => {
          const chunks: Buffer[] = [];
          let total = 0;
          res.on("data", (chunk: Buffer) => {
            if (total < MAX_PROBE_BYTES) {
              chunks.push(chunk.subarray(0, MAX_PROBE_BYTES - total));
              total += chunk.length;
            }
          });
          res.on("end", () => {
            const latencyMs = Math.max(1, Math.round(performance.now() - started));
            const statusCode = res.statusCode ?? 0;
            if (statusCode < 200 || statusCode >= 300) {
              finish({ ok: false, models: [], latencyMs, error: `HTTP ${statusCode}` });
              return;
            }
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
              const data = Array.isArray(parsed["data"]) ? parsed["data"] : [];
              const models = data
                .map((row) => (typeof row === "object" && row !== null && typeof (row as Record<string, unknown>)["id"] === "string"
                  ? ((row as Record<string, unknown>)["id"] as string).trim()
                  : ""))
                .filter(Boolean);
              finish({ ok: true, models, latencyMs, error: null });
            } catch {
              finish({ ok: false, models: [], latencyMs, error: "无法解析 /v1/models JSON 响应" });
            }
          });
        },
      );
      req.on("timeout", () => {
        req.destroy();
        finish({ ok: false, models: [], latencyMs: null, error: "探测 /v1/models 超时" });
      });
      req.on("error", (error) => {
        finish({ ok: false, models: [], latencyMs: null, error: redactSecrets(error.message) });
      });
      req.end();
    });
  }
}
