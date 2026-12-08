/**
 * Client for Colab's `/tun/m/` runtime-assignment API (assign, list, unassign, compute-unit usage).
 *
 * Protocol as used by google-colab-cli (Apache-2.0, github.com/googlecolab/google-colab-cli, client.py), written
 * again in TypeScript. This is an internal Google interface that can change at any time.
 *
 * Wire facts taken from that source:
 *  - base `https://colab.research.google.com/tun/m/`, query `authuser=0`, headers `Authorization: Bearer`,
 *    `Accept: application/json`, `X-Colab-Client-Agent: colab-cli`; JSON bodies may start with the XSSI prefix `)]}'`.
 *  - assign: GET `assign?nbh&variant&accelerator[&shape=hm]` answers either an existing assignment
 *    (`endpoint` + `runtimeProxyInfo`) or `{acc, nbh, token, variant}`; the token is then sent as
 *    `X-Goog-Colab-Token` on a POST (empty JSON body) to the same URL. `nbh` is a uuid with `-` replaced by `_`,
 *    right-padded with `.` to 44 characters.
 *  - unassign: GET `unassign/<endpoint>` returns `{token}`, POST with `X-Goog-Colab-Token` releases it.
 *  - list: GET `assignments` -> `{assignments: [{accelerator, endpoint, variant: 0|1|2, machineShape: 0|1, runtimeProxyInfo}]}`.
 *  - 412 on assign means too many assigned runtimes; 502/503/504 and timeouts are retried with 10/20/40 s back-off,
 *    asking for the existing assignment first so a half-finished assign is not repeated.
 *
 * A runtime proxy token is only ever sent to an https URL whose host matches `PROXY_HOST_PATTERN` (the CLI itself
 * does not check; this is an extra guard against a malformed or hostile response).
 */
import { randomUUID } from "node:crypto";
import {
  ColabError, HIGH_MEM_UNSUPPORTED, redactSecrets,
  type ColabRuntimeConn, type ColabUsage,
} from "./types.ts";

export const COLAB_ORIGIN = "https://colab.research.google.com";
export const CLIENT_AGENT = "colab-cli";
export const ACCELERATORS = ["NONE", "T4", "L4", "G4", "A100", "H100", "V5E1", "V6E1"] as const;
export const VARIANTS = ["DEFAULT", "GPU", "TPU"] as const;
export type ApiAccelerator = (typeof ACCELERATORS)[number];
export type ApiVariant = (typeof VARIANTS)[number];

/** Allowed runtime proxy hosts (manifest `net.connect` lists `*.colab.dev`). Not confirmed against a real runtime. */
export const PROXY_HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+colab\.dev$/u;
export interface ProxyPolicy { schemes: readonly string[]; host(host: string): boolean }
export const STRICT_PROXY_POLICY: ProxyPolicy = { schemes: ["https:"], host: (host) => PROXY_HOST_PATTERN.test(host) };

const XSSI_PREFIX = ")]}'";
const RETRY_DELAYS_MS = [10_000, 20_000, 40_000] as const;
const REQUEST_TIMEOUT_MS = 60_000;

export interface ColabApiOptions {
  /** Returns a fresh bearer token (the auth module caches and refreshes it). */
  getToken(signal?: AbortSignal): Promise<string>;
  fetch?: typeof fetch;
  origin?: string;
  proxyPolicy?: ProxyPolicy;
  /** Retry delays for 502/503/504/timeouts; tests pass small values. */
  retryDelaysMs?: readonly number[];
  now?: () => number;
}

export interface AssignRequest { variant: ApiVariant; accelerator: ApiAccelerator; highMemory: boolean }

/** `nbh` query value: the uuid with `-` replaced by `_`, padded with `.` to 44 characters. */
export function notebookHash(id: string = randomUUID()): string {
  return id.replace(/-/gu, "_").padEnd(44, ".");
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ColabError(499, "已取消", "cancelled"));
    const onAbort = (): void => { clearTimeout(timer); reject(new ColabError(499, "已取消", "cancelled")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Map a GPU/TPU/none choice and the high-memory flag to the wire values. */
export function resolveAssign(accelerator: string | null | undefined, highMemory: boolean): AssignRequest {
  const value = (accelerator ?? "NONE").trim().toUpperCase();
  const name = (value === "" || value === "CPU" ? "NONE" : value) as ApiAccelerator;
  if (!ACCELERATORS.includes(name)) throw new ColabError(400, `加速器必须是 ${ACCELERATORS.join(" / ")} 之一`, "invalid_accelerator");
  const variant: ApiVariant = name === "NONE" ? "DEFAULT" : name.startsWith("V") ? "TPU" : "GPU";
  return { variant, accelerator: name, highMemory: highMemory && !HIGH_MEM_UNSUPPORTED.includes(name) };
}

const VARIANT_BY_NUMBER: Record<number, string> = { 0: "DEFAULT", 1: "GPU", 2: "TPU" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class ColabApi {
  private readonly options: ColabApiOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly origin: string;
  private readonly policy: ProxyPolicy;
  private readonly now: () => number;

  constructor(options: ColabApiOptions) {
    this.options = options;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.origin = (options.origin ?? COLAB_ORIGIN).replace(/\/+$/u, "");
    this.policy = options.proxyPolicy ?? STRICT_PROXY_POLICY;
    this.now = options.now ?? Date.now;
  }

  private async request(
    method: "GET" | "POST", path: string, query: Record<string, string>, extraHeaders: Record<string, string>, signal?: AbortSignal,
  ): Promise<{ status: number; json: unknown }> {
    const url = new URL(`${this.origin}/tun/m/${path}`);
    url.searchParams.set("authuser", "0");
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const token = await this.options.getToken(signal);
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "X-Colab-Client-Agent": CLIENT_AGENT, ...extraHeaders },
        // The CLI sends an empty JSON object on POST to avoid HTTP 411.
        ...(method === "POST" ? { body: "{}" } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      if (signal?.aborted) throw new ColabError(499, "已取消", "cancelled");
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new ColabError(timedOut ? 504 : 502, timedOut ? "请求 Colab 超时" : `无法连接 Colab：${redactSecrets(error instanceof Error ? error.message : String(error))}`.slice(0, 300), timedOut ? "colab_timeout" : "colab_unreachable");
    }
    let text = await response.text();
    if (text.startsWith(XSSI_PREFIX)) text = text.slice(XSSI_PREFIX.length);
    let json: unknown = null;
    try { json = text.trim() === "" ? null : JSON.parse(text); } catch { /* not JSON */ }
    if (response.status < 200 || response.status >= 300) {
      if (response.status === 401 || response.status === 403) {
        throw new ColabError(response.status, "Colab 拒绝了当前登录凭据（可能缺少 Colab 权限或该账号不可用），请重新登录", "colab_unauthorized");
      }
      throw new ColabError(response.status, `Colab 接口返回 HTTP ${response.status}`, "colab_http_error");
    }
    return { status: response.status, json };
  }

  /** Parse and validate a `runtimeProxyInfo` object; refuses any URL that is not an allowed proxy host. */
  private proxy(info: unknown): { url: string; token: string; expiresAt: number } {
    if (!isRecord(info) || typeof info["url"] !== "string" || typeof info["token"] !== "string" || info["token"] === "") {
      throw new ColabError(502, "Colab 返回的运行时代理信息不完整", "bad_proxy_info");
    }
    let url: URL;
    try { url = new URL(info["url"]); } catch { throw new ColabError(502, "Colab 返回的运行时地址无效", "bad_proxy_info"); }
    if (!this.policy.schemes.includes(url.protocol) || url.username !== "" || url.password !== "" || !this.policy.host(url.hostname.toLowerCase())) {
      throw new ColabError(502, `拒绝连接不受信任的运行时地址（${url.hostname.slice(0, 80)}）`, "untrusted_proxy_host");
    }
    const seconds = typeof info["tokenExpiresInSeconds"] === "number" ? info["tokenExpiresInSeconds"] : 3600;
    return { url: url.origin, token: info["token"], expiresAt: this.now() + seconds * 1000 };
  }

  private conn(endpoint: string, accelerator: unknown, variant: unknown, shape: unknown, info: unknown): ColabRuntimeConn {
    const proxy = this.proxy(info);
    const variantText = typeof variant === "number" ? VARIANT_BY_NUMBER[variant] ?? "DEFAULT" : typeof variant === "string" ? variant.replace(/^VARIANT_/u, "") : "DEFAULT";
    const shapeText = shape === 1 || shape === "HIGH_RAM" || shape === "SHAPE_HIGHMEM" ? "High-RAM" : "Standard";
    return {
      endpoint, accelerator: typeof accelerator === "string" ? accelerator : "NONE",
      variant: variantText === "CPU" ? "DEFAULT" : variantText, shape: shapeText, ...proxy,
    };
  }

  private parseAssignment(json: unknown): ColabRuntimeConn | null {
    if (!isRecord(json) || typeof json["endpoint"] !== "string" || json["runtimeProxyInfo"] === undefined) return null;
    return this.conn(json["endpoint"], json["accelerator"], json["variant"], json["machineShape"], json["runtimeProxyInfo"]);
  }

  /**
   * Assign a runtime (creating one takes a while). Retries 502/503/504/timeouts; before a retry the existing
   * assignment is looked up so the same runtime is not requested twice.
   */
  async assign(request: AssignRequest, signal?: AbortSignal): Promise<ColabRuntimeConn> {
    const query: Record<string, string> = { nbh: notebookHash(), variant: request.variant, accelerator: request.accelerator };
    if (request.highMemory) query["shape"] = "hm";
    const delays = this.options.retryDelaysMs ?? RETRY_DELAYS_MS;
    const first = await this.request("GET", "assign", query, {}, signal);
    const existing = this.parseAssignment(first.json);
    if (existing) return existing;
    const xsrf = isRecord(first.json) && typeof first.json["token"] === "string" ? first.json["token"] : null;
    if (!xsrf) throw new ColabError(502, "Colab 没有返回分配令牌", "assign_no_token");
    for (let attempt = 0; ; attempt += 1) {
      try {
        const posted = await this.request("POST", "assign", query, { "X-Goog-Colab-Token": xsrf }, signal);
        const conn = this.parseAssignment(posted.json);
        if (!conn) throw new ColabError(502, "Colab 返回的运行时信息不完整", "assign_bad_response");
        return conn;
      } catch (error) {
        if (!(error instanceof ColabError)) throw error;
        if (error.status === 412) throw new ColabError(409, "已分配的 Colab 运行时过多，请先停止一个不用的运行时再重试", "too_many_assignments");
        const retryable = error.status === 502 || error.status === 503 || error.status === 504;
        if (!retryable || attempt >= delays.length) throw error;
        await sleep(delays[attempt]!, signal);
        const meanwhile = this.parseAssignment((await this.request("GET", "assign", query, {}, signal)).json);
        if (meanwhile) return meanwhile;
      }
    }
  }

  /** All assigned runtimes; also the way to get a fresh proxy token (they last about an hour). */
  async assignments(signal?: AbortSignal): Promise<ColabRuntimeConn[]> {
    return (await this.listAssignments(signal)).conns;
  }

  /**
   * The assigned runtimes. `conns` are the usable ones. `endpoints` names every assigned runtime, including those
   * whose proxy details were unusable. It is null when the answer cannot say for certain which runtimes exist: an
   * unexpected body, or a row without an endpoint.
   */
  async listAssignments(signal?: AbortSignal): Promise<{ conns: ColabRuntimeConn[]; endpoints: string[] | null }> {
    const { json } = await this.request("GET", "assignments", {}, {}, signal);
    if (!isRecord(json)) return { conns: [], endpoints: null };
    const rows = Array.isArray(json["assignments"]) ? json["assignments"] : [];
    const conns: ColabRuntimeConn[] = [];
    let endpoints: string[] | null = [];
    for (const row of rows) {
      if (!isRecord(row) || typeof row["endpoint"] !== "string") { endpoints = null; continue; }
      endpoints?.push(row["endpoint"]);
      // One runtime with missing or untrusted proxy details must not hide the others (or break the status view).
      try { conns.push(this.conn(row["endpoint"], row["accelerator"], row["variant"], row["machineShape"], row["runtimeProxyInfo"])); } catch { continue; }
    }
    return { conns, endpoints };
  }

  async unassign(endpoint: string, signal?: AbortSignal): Promise<void> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(endpoint)) throw new ColabError(400, "无效的运行时端点", "invalid_session_name");
    const path = `unassign/${encodeURIComponent(endpoint)}`;
    const first = await this.request("GET", path, {}, {}, signal);
    const token = isRecord(first.json) && typeof first.json["token"] === "string" ? first.json["token"] : null;
    if (!token) throw new ColabError(502, "Colab 没有返回释放令牌", "unassign_no_token");
    await this.request("POST", path, {}, { "X-Goog-Colab-Token": token }, signal);
  }

  /** Compute-unit usage. Field names are the ones Colab's own clients read; absent fields stay null. */
  async ccuInfo(signal?: AbortSignal): Promise<ColabUsage> {
    const { json } = await this.request("GET", "ccu-info", {}, {}, signal);
    const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
    const row = isRecord(json) ? json : {};
    return {
      balance: num(row["currentBalance"]),
      ratePerHour: num(row["consumptionRateHourly"]),
      activeAssignments: num(row["assignmentsCount"]),
    };
  }
}
