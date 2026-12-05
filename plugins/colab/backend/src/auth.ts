/**
 * Managed interactive OAuth2 login helper for `google-colab-cli`.
 *
 * Spawns `colab --config <cfg> --auth oauth2 whoami` with piped stdin/stderr,
 * extracts the Google OAuth URL (`https://accounts.google.com/...`) from stderr,
 * accepts the user-pasted authorization code via stdin, enforces a 5-minute TTL
 * and explicit cancellation, and never logs authorization codes or tokens.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { killTree, trackChild } from "@xueness/engine-tools";
import type { ColabCli } from "./cli.ts";
import type { ColabStore } from "./store.ts";
import { ColabError, redactSecrets, type AuthPendingState, type AuthPendingView } from "./types.ts";

const AUTH_TTL_MS = 5 * 60 * 1000;
const URL_WAIT_MS = 8_000;
const SUBMIT_WAIT_MS = 30_000;
const GOOGLE_AUTH_URL_RE = /(https:\/\/accounts\.google\.com\/[^\s"'<>]+)/u;

interface ActiveAuthFlow {
  id: string;
  child: ChildProcess;
  untrack: () => void;
  timer: NodeJS.Timeout;
  url: string | null;
  state: AuthPendingState;
  error: string | null;
  startedAt: string;
  stderrTail: string;
  stdoutTail: string;
  exited: boolean;
  exitCode: number | null;
  urlListeners: Array<() => void>;
  exitListeners: Array<() => void>;
}

export class ColabAuthManager {
  private readonly store: ColabStore;
  private readonly cli: ColabCli;
  private readonly env: NodeJS.ProcessEnv;
  private active: ActiveAuthFlow | null = null;

  constructor(store: ColabStore, cli: ColabCli, env: NodeJS.ProcessEnv) {
    this.store = store;
    this.cli = cli;
    this.env = env;
  }

  pending(): AuthPendingView | null {
    if (!this.active) return null;
    if (this.active.state === "done") return null;
    return {
      id: this.active.id,
      url: this.active.url,
      state: this.active.state,
      error: this.active.error,
      startedAt: this.active.startedAt,
    };
  }

  async start(): Promise<{ pending: AuthPendingView | null; alreadyAuthenticated: boolean }> {
    if (this.cli.authMode() === "adc") {
      throw new ColabError(400, "当前认证方式为 ADC，请在终端执行 gcloud auth application-default login 后刷新", "adc_mode_external_auth");
    }
    if (this.active && !this.active.exited && (this.active.state === "awaiting_code" || this.active.state === "starting")) {
      if (!this.active.url) await this.waitForUrlOrExit(this.active, URL_WAIT_MS);
      if (this.active && !this.active.exited && this.active.url) {
        return { pending: this.pending(), alreadyAuthenticated: false };
      }
    }

    this.cancel();

    const binary = this.cli.requireColabBinary();
    const cfg = this.store.ensureConfigDir();
    const cwd = this.store.ensureRootDir();
    const child = spawn(binary, ["--config", cfg, "--auth", "oauth2", "whoami"], {
      cwd,
      env: this.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const untrack = trackChild(child);
    const id = randomBytes(8).toString("hex");
    const flow: ActiveAuthFlow = {
      id,
      child,
      untrack,
      timer: setTimeout(() => {
        if (this.active === flow) {
          flow.state = "error";
          flow.error = "OAuth 登录已超时（超过 5 分钟），请重新开始";
          this.stopFlow(flow);
        }
      }, AUTH_TTL_MS),
      url: null,
      state: "starting",
      error: null,
      startedAt: new Date().toISOString(),
      stderrTail: "",
      stdoutTail: "",
      exited: false,
      exitCode: null,
      urlListeners: [],
      exitListeners: [],
    };
    flow.timer.unref();
    this.active = flow;

    const notifyUrl = (): void => {
      const list = flow.urlListeners.splice(0);
      for (const fn of list) fn();
    };
    const notifyExit = (): void => {
      const list = flow.exitListeners.splice(0);
      for (const fn of list) fn();
    };

    const inspectChunk = (text: string, isStderr: boolean): void => {
      const safe = redactSecrets(text);
      if (isStderr) flow.stderrTail = (flow.stderrTail + safe).slice(-2048);
      else flow.stdoutTail = (flow.stdoutTail + safe).slice(-2048);
      if (!flow.url) {
        const hit = GOOGLE_AUTH_URL_RE.exec(text);
        if (hit?.[1]) {
          flow.url = hit[1];
          flow.state = "awaiting_code";
          notifyUrl();
        }
      }
    };

    child.stderr?.on("data", (chunk: Buffer) => inspectChunk(chunk.toString("utf8"), true));
    child.stdout?.on("data", (chunk: Buffer) => inspectChunk(chunk.toString("utf8"), false));
    child.on("error", (error) => {
      flow.exited = true;
      flow.state = "error";
      flow.error = redactSecrets(error.message);
      clearTimeout(flow.timer);
      flow.untrack();
      notifyUrl();
      notifyExit();
    });
    child.on("close", (code) => {
      flow.exited = true;
      flow.exitCode = code;
      clearTimeout(flow.timer);
      flow.untrack();
      if (code === 0) {
        flow.state = "done";
        flow.error = null;
      } else if (flow.state !== "error") {
        flow.state = "error";
        const detail = (flow.stderrTail.trim() || flow.stdoutTail.trim() || `退出码 ${code ?? "?"}`).slice(0, 300);
        flow.error = detail;
      }
      notifyUrl();
      notifyExit();
    });

    await this.waitForUrlOrExit(flow, URL_WAIT_MS);

    if (flow.exited && flow.exitCode === 0) {
      if (this.active === flow) this.active = null;
      return { pending: null, alreadyAuthenticated: true };
    }
    if (flow.exited) {
      const msg = flow.error || "启动 Google Colab 登录流程失败";
      if (this.active === flow) this.active = null;
      throw new ColabError(502, msg, "auth_start_failed");
    }
    return { pending: this.pending(), alreadyAuthenticated: false };
  }

  async submit(rawCode: string, expectedId?: string): Promise<void> {
    const code = rawCode.trim();
    if (!code || /[\r\n\0]/u.test(code)) {
      throw new ColabError(400, "请输入有效的 Google 授权码", "invalid_auth_code");
    }
    const flow = this.active;
    if (!flow || flow.exited || (expectedId && flow.id !== expectedId)) {
      throw new ColabError(409, "当前没有进行中的 OAuth 登录流程，请重新点击登录", "auth_not_pending");
    }
    if (!flow.child.stdin || flow.child.stdin.destroyed) {
      this.cancel();
      throw new ColabError(409, "登录输入通道已关闭，请重新发起登录", "auth_stdin_closed");
    }
    flow.state = "submitting";
    flow.error = null;
    try {
      flow.child.stdin.write(`${code}\n`, "utf8");
      flow.child.stdin.end();
    } catch {
      this.cancel();
      throw new ColabError(502, "写入授权码失败，请重新发起登录", "auth_write_failed");
    }

    await this.waitForExit(flow, SUBMIT_WAIT_MS);
    if (!flow.exited) {
      this.stopFlow(flow);
      if (this.active === flow) this.active = null;
      throw new ColabError(504, "验证 Google 授权码超时，请重试", "auth_submit_timeout");
    }
    if (flow.exitCode !== 0) {
      const msg = flow.error || "授权码无效或验证失败";
      if (this.active === flow) this.active = null;
      throw new ColabError(400, msg, "auth_submit_failed");
    }
    if (this.active === flow) this.active = null;
  }

  cancel(): void {
    const flow = this.active;
    this.active = null;
    if (!flow) return;
    this.stopFlow(flow);
  }

  close(): void {
    this.cancel();
  }

  private stopFlow(flow: ActiveAuthFlow): void {
    clearTimeout(flow.timer);
    if (!flow.exited) {
      try { flow.child.stdin?.destroy(); } catch { /* ignore */ }
      killTree(flow.child, "SIGTERM");
      const force = setTimeout(() => killTree(flow.child, "SIGKILL"), 2000);
      force.unref();
    }
    flow.untrack();
  }

  private waitForUrlOrExit(flow: ActiveAuthFlow, timeoutMs: number): Promise<void> {
    if (flow.url || flow.exited) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      timer.unref();
      flow.urlListeners.push(finish);
      flow.exitListeners.push(finish);
    });
  }

  private waitForExit(flow: ActiveAuthFlow, timeoutMs: number): Promise<void> {
    if (flow.exited) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      timer.unref();
      flow.exitListeners.push(finish);
    });
  }
}
