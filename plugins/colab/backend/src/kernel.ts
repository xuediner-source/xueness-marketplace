/**
 * Run code on a Colab runtime through its Jupyter server (REST + the kernel `channels` WebSocket).
 *
 * The runtime proxy takes the proxy token as header `X-Colab-Runtime-Proxy-Token` and as query parameter
 * `colab-runtime-proxy-token` (google-colab-cli, Apache-2.0, sends both) together with `X-Colab-Client-Agent`.
 * The kernel REST paths and the message flow are the standard Jupyter ones (the CLI delegates them to
 * `jupyter_kernel_client`); checked against a real Colab runtime on 2026-12-08.
 *
 * `execute_request` (protocol 5.3) output is collected from iopub messages whose parent is our `msg_id` until the
 * kernel reports `idle` and the shell `execute_reply` arrived. A timeout interrupts the kernel and returns what was
 * collected so far with `timedOut: true`. A stdin request is never answered (`allow_stdin: false`).
 */
import { randomUUID } from "node:crypto";
import { CLIENT_AGENT } from "./colab-api.ts";
import { ColabError, redactSecrets, type ColabRuntimeConn } from "./types.ts";
import { WsClient, type WsOptions } from "./ws.ts";

export type ProxyTarget = Pick<ColabRuntimeConn, "url" | "token">;

export const DEFAULT_TIMEOUT_SECONDS = 600;
export const MAX_TIMEOUT_SECONDS = 3600;
const REST_TIMEOUT_MS = 60_000;
const INTERRUPT_GRACE_MS = 10_000;
const SHELL_EXIT_MARKER = "__XUENESS_EXIT__:";
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/gu;

export interface ExecImage { mimeType: string; data: string }
export interface ExecResult {
  /** `ok` / `error` (kernel reported an error) / `timeout` (interrupted after the time limit). */
  status: "ok" | "error" | "timeout";
  text: string;
  images: ExecImage[];
  timedOut: boolean;
  errorName: string | null;
  kernelId: string;
}

export interface ExecOptions {
  timeoutSeconds?: number;
  signal?: AbortSignal;
  /** Reuse this kernel when it still exists. */
  kernelId?: string | null;
  /** Code run silently (no output, no history) before `code` when the kernel used is not `kernelId`. */
  prepare?: string;
  fetch?: typeof fetch;
  connect?: (options: WsOptions) => Promise<WsClient>;
}

/** Python a newly attached kernel runs first: work in `/content` like a Colab notebook (a REST-started kernel is in `/`). */
export const KERNEL_PREPARE = "import os as _xn_os\nif _xn_os.path.isdir('/content'): _xn_os.chdir('/content')\ndel _xn_os\n";
/** Connect timeouts of the two channel attempts: a stalled first dial (seen behind proxies) gets one fresh retry. */
const CONNECT_TIMEOUTS_MS = [15_000, 30_000];

export function proxyHeaders(target: ProxyTarget): Record<string, string> {
  return { "X-Colab-Runtime-Proxy-Token": target.token, "X-Colab-Client-Agent": CLIENT_AGENT, Accept: "application/json" };
}

/** `<proxy>/<path>?authuser=0&colab-runtime-proxy-token=...`; `path` must already be percent-encoded. */
export function proxyUrl(target: ProxyTarget, path: string, query: Record<string, string> = {}): URL {
  const url = new URL(`${target.url.replace(/\/+$/u, "")}${path}`);
  url.searchParams.set("authuser", "0");
  url.searchParams.set("colab-runtime-proxy-token", target.token);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url;
}

async function rest(
  target: ProxyTarget, method: string, path: string, body: unknown, options: ExecOptions,
): Promise<{ status: number; json: unknown }> {
  const impl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeout = AbortSignal.timeout(REST_TIMEOUT_MS);
  try {
    const response = await impl(proxyUrl(target, path), {
      method,
      headers: { ...proxyHeaders(target), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    const text = await response.text();
    let json: unknown = null;
    try { json = text === "" ? null : JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, json };
  } catch (error) {
    if (options.signal?.aborted) throw new ColabError(499, "已取消", "cancelled");
    throw new ColabError(502, `无法连接 Colab 运行时：${redactSecrets(error instanceof Error ? error.message : String(error))}`.slice(0, 300), "runtime_unreachable");
  }
}

function checkRuntimeStatus(status: number): void {
  if (status === 401 || status === 403 || status === 404) throw new ColabError(404, "运行时不可用或访问令牌已失效（可能已被回收）", "runtime_gone");
  if (status < 200 || status >= 300) throw new ColabError(502, `运行时返回 HTTP ${status}`, "runtime_error");
}

/** Reuse the given kernel, else the first existing one, else start a Python kernel. */
export async function ensureKernel(target: ProxyTarget, options: ExecOptions = {}): Promise<string> {
  if (options.kernelId && /^[A-Za-z0-9-]{8,64}$/u.test(options.kernelId)) {
    const known = await rest(target, "GET", `/api/kernels/${options.kernelId}`, undefined, options);
    if (known.status === 200) return options.kernelId;
  }
  const list = await rest(target, "GET", "/api/kernels", undefined, options);
  checkRuntimeStatus(list.status);
  if (Array.isArray(list.json)) {
    const alive = list.json.find((row): row is { id: string } => typeof row === "object" && row !== null && typeof (row as { id?: unknown }).id === "string"
      && (row as { execution_state?: unknown }).execution_state !== "dead");
    if (alive && /^[A-Za-z0-9-]{8,64}$/u.test(alive.id)) return alive.id;
  }
  const created = await rest(target, "POST", "/api/kernels", { name: "python3" }, options);
  checkRuntimeStatus(created.status);
  const id = (created.json as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,64}$/u.test(id)) throw new ColabError(502, "运行时没有返回内核 ID", "kernel_start_failed");
  return id;
}

async function interrupt(target: ProxyTarget, kernelId: string, options: ExecOptions): Promise<void> {
  const { signal: _ignored, ...withoutSignal } = options;
  try { await rest(target, "POST", `/api/kernels/${kernelId}/interrupt`, undefined, withoutSignal); } catch { /* best effort */ }
}

/**
 * Python that runs `script` with bash, streams its output and ends with an exit-status marker line.
 * bash runs in its own process group. When the run is interrupted (timeout or cancel), the kernel only gets the
 * interrupt, so the wrapper stops that whole group itself: SIGTERM, then SIGKILL after a short grace. Otherwise the
 * command and everything it started would keep running on the runtime. Processes the script detaches with `setsid`
 * are in their own group and keep running, as intended.
 */
export function shellToPython(script: string): string {
  return [
    "import json, os, signal, subprocess, sys, time",
    `_script = json.loads(${JSON.stringify(JSON.stringify(script))})`,
    "_cwd = '/content' if os.path.isdir('/content') else None",
    "_p = subprocess.Popen(['bash', '-c', _script], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=_cwd, text=True, errors='replace', bufsize=1, start_new_session=True)",
    "def _stop_group(pgid):",
    "    for sig, grace in ((signal.SIGTERM, 3.0), (signal.SIGKILL, 0.0)):",
    "        try:",
    "            os.killpg(pgid, sig)",
    "        except OSError:",
    "            return",
    "        end = time.monotonic() + grace",
    "        while time.monotonic() < end:",
    "            _p.poll()  # reap bash, or its zombie keeps the finished group alive",
    "            try:",
    "                os.killpg(pgid, 0)",
    "            except OSError:",
    "                return",
    "            time.sleep(0.1)",
    "try:",
    "    for _line in _p.stdout:",
    "        sys.stdout.write(_line); sys.stdout.flush()",
    "    _rc = _p.wait()",
    "except BaseException:",
    "    _stop_group(_p.pid)",
    "    sys.stdout.write('\\n[interrupted: the shell command and the processes it started were stopped]\\n'); sys.stdout.flush()",
    "    raise",
    `sys.stdout.write('\\n${SHELL_EXIT_MARKER}%d\\n' % _rc)`,
    "",
  ].join("\n");
}

/** Split the exit-status marker `shellToPython` appends off the collected output. */
export function splitShellExit(text: string): { text: string; exitCode: number | null } {
  const at = text.lastIndexOf(`\n${SHELL_EXIT_MARKER}`);
  if (at < 0) return { text, exitCode: null };
  const code = Number(/^-?\d+/u.exec(text.slice(at + 1 + SHELL_EXIT_MARKER.length))?.[0]);
  return { text: text.slice(0, at), exitCode: Number.isInteger(code) ? code : null };
}

async function openChannel(url: string, target: ProxyTarget, options: ExecOptions): Promise<WsClient> {
  const connect = options.connect ?? WsClient.connect;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await connect({
        url, headers: proxyHeaders(target), connectTimeoutMs: CONNECT_TIMEOUTS_MS[attempt]!,
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if (options.signal?.aborted) throw new ColabError(499, "已取消", "cancelled");
      const message = error instanceof Error ? error.message : String(error);
      // Nothing was sent yet, so a dial that timed out or broke is retried once; a refused upgrade is final.
      if (attempt + 1 < CONNECT_TIMEOUTS_MS.length && !/upgrade refused|handshake failed|invalid WebSocket/u.test(message)) continue;
      throw new ColabError(502, `无法连接运行时内核：${redactSecrets(message)}`.slice(0, 300), "kernel_connect_failed");
    }
  }
}

function executeRequest(msgId: string, session: string, code: string, silent: boolean): string {
  return JSON.stringify({
    header: { msg_id: msgId, username: "xueness", session, date: new Date().toISOString(), msg_type: "execute_request", version: "5.3" },
    parent_header: {}, metadata: {},
    content: { code, silent, store_history: !silent, user_expressions: {}, allow_stdin: false, stop_on_error: !silent },
    buffers: [], channel: "shell",
  });
}

function plainText(value: unknown): string {
  return Array.isArray(value) ? value.join("") : typeof value === "string" ? value : "";
}

export async function executeCode(target: ProxyTarget, code: string, options: ExecOptions = {}): Promise<ExecResult> {
  const limit = Math.min(MAX_TIMEOUT_SECONDS, Math.max(1, Math.trunc(options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS)));
  const kernelId = await ensureKernel(target, options);
  // The channel's `session_id` and the request header's `session` must be the same id (as JupyterLab sends them):
  // with different ids a real Colab runtime streams the output but then drops the connection instead of delivering
  // `execute_reply` and the final `idle` status.
  const session = randomUUID();
  const wsUrl = proxyUrl(target, `/api/kernels/${kernelId}/channels`, { session_id: session });
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  const ws = await openChannel(wsUrl.toString(), target, options);
  const msgId = randomUUID();
  const parts: string[] = [];
  const images: ExecImage[] = [];
  let idle = false, replied = false, interrupted = false, errorName: string | null = null, replyStatus = "ok";

  return new Promise<ExecResult>((resolve, reject) => {
    let settled = false;
    const finish = (timedOut: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      ws.close(1000, "done");
      const text = parts.join("").replace(ANSI, "");
      const failed = errorName !== null || replyStatus === "error";
      resolve({ status: timedOut ? "timeout" : failed ? "error" : "ok", text, images, timedOut, errorName, kernelId });
    };
    const die = (error: ColabError): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      ws.terminate();
      reject(error);
    };
    const timer = setTimeout(() => {
      // The interrupted run ends with a KeyboardInterrupt error, an execute_reply and idle: still a timeout.
      interrupted = true;
      void interrupt(target, kernelId, options);
      const grace = setTimeout(() => finish(true), INTERRUPT_GRACE_MS);
      grace.unref();
      // The interrupt normally ends the execution quickly; finish as soon as the kernel is idle again.
      ws.on("message", () => { if (idle) { clearTimeout(grace); finish(true); } });
    }, limit * 1000);
    timer.unref();
    const onAbort = (): void => { void interrupt(target, kernelId, options); die(new ColabError(499, "已取消", "cancelled")); };
    if (options.signal?.aborted) return onAbort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    ws.on("error", () => { /* the close event reports the failure */ });
    ws.on("close", () => {
      if (options.signal?.aborted && !settled) return onAbort();
      if (!(idle && replied)) die(new ColabError(502, "与运行时内核的连接中断（代码可能仍在运行时上执行，可稍后用 colab_run 查看结果）", "kernel_disconnected"));
    });
    ws.on("message", (data: Buffer) => {
      let message: Record<string, unknown>;
      try { message = JSON.parse(data.toString("utf8")) as Record<string, unknown>; } catch { return; }
      const parent = message["parent_header"] as { msg_id?: unknown } | undefined;
      if (parent?.msg_id !== msgId) return;
      const type = (message["header"] as { msg_type?: unknown } | undefined)?.msg_type;
      const content = (message["content"] ?? {}) as Record<string, unknown>;
      if (type === "stream") parts.push(plainText(content["text"]));
      else if (type === "execute_result" || type === "display_data") {
        const bundle = (content["data"] ?? {}) as Record<string, unknown>;
        if (typeof bundle["image/png"] === "string") {
          images.push({ mimeType: "image/png", data: bundle["image/png"].replace(/\s+/gu, "") });
          if (bundle["text/plain"] === undefined) parts.push("\n[image/png output]\n");
        }
        if (bundle["text/plain"] !== undefined) parts.push(`${plainText(bundle["text/plain"])}\n`);
      } else if (type === "error") {
        errorName = typeof content["ename"] === "string" ? content["ename"] : "Error";
        const trace = Array.isArray(content["traceback"]) ? content["traceback"].filter((line): line is string => typeof line === "string").join("\n") : "";
        parts.push(`\n${trace || `${errorName}: ${plainText(content["evalue"])}`}\n`);
      } else if (type === "status") {
        if (content["execution_state"] === "idle") idle = true;
      } else if (type === "execute_reply") {
        replied = true;
        replyStatus = typeof content["status"] === "string" ? content["status"] : "ok";
      }
      if (idle && replied) finish(interrupted);
    });

    // The kernel handles shell requests in order, so a silent preparation runs before the code without waiting for it.
    if (options.prepare && kernelId !== options.kernelId) ws.sendText(executeRequest(randomUUID(), session, options.prepare, true));
    ws.sendText(executeRequest(msgId, session, code, false));
  });
}
