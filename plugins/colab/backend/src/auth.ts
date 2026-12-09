/**
 * Google credentials for the Colab plugin, without the Colab CLI.
 *
 * Two sources, tried in this order:
 *  1. Xueness's own OAuth client (desktop type, loopback redirect + PKCE S256). The refresh token is kept in the
 *     plugin state directory (0600). The borrowed gcloud / Cloud SDK client id is never used.
 *  2. gcloud Application Default Credentials (`authorized_user` file only; service and external accounts are
 *     refused, Colab is a consumer product). The user's gcloud file is only read, never written.
 *
 * Access tokens live in memory only, until 60 s before they expire. No token is ever written to disk, sent to the
 * panel or logged; every error text goes through `redactSecrets`.
 *
 * Scopes: the CLI (google-colab-cli, Apache-2.0) asks for openid, userinfo.profile, userinfo.email,
 * cloud-platform, colaboratory (and drive.file for its separate "public API" mode, which this plugin does not use).
 * `colaboratory` is the one the `/tun/m` API needs. `cloud-platform` is only part of the ADC command because
 * `gcloud auth application-default login` refuses a scope list without it; the own OAuth client does not ask for it.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ColabStore } from "./store.ts";
import {
  ColabError, redactSecrets,
  type AuthPendingState, type AuthPendingView, type ColabAdcInfo, type ColabAuthSource, type ColabAuthStatus,
} from "./types.ts";

export const COLAB_SCOPE = "https://www.googleapis.com/auth/colaboratory";
const EMAIL_SCOPE = "https://www.googleapis.com/auth/userinfo.email";
const PROFILE_SCOPE = "https://www.googleapis.com/auth/userinfo.profile";
export const OAUTH_SCOPES: readonly string[] = ["openid", EMAIL_SCOPE, PROFILE_SCOPE, COLAB_SCOPE];
export const ADC_SCOPES: readonly string[] = ["openid", EMAIL_SCOPE, PROFILE_SCOPE, "https://www.googleapis.com/auth/cloud-platform", COLAB_SCOPE];
export const adcCommand = (): string => `gcloud auth application-default login --scopes=${ADC_SCOPES.join(",")}`;

const OAUTH_TTL_MS = 10 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ADC_FILE_BYTES = 64 * 1024;

export interface AuthEndpoints {
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  userinfoUrl: string;
  tokeninfoUrl: string;
}

export const GOOGLE_ENDPOINTS: AuthEndpoints = {
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
  tokeninfoUrl: "https://oauth2.googleapis.com/tokeninfo",
};

export interface ColabAuthOptions {
  store: ColabStore;
  env: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  endpoints?: Partial<AuthEndpoints>;
  now?: () => number;
}

interface AdcCredentials { clientId: string; clientSecret: string; refreshToken: string }
type AdcRead = { ok: true; path: string; creds: AdcCredentials } | { ok: false; path: string | null; problem: string | null };
interface CachedToken { token: string; expiresAt: number }
interface TokenResponse { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }

interface OAuthFlow {
  id: string;
  server: Server;
  port: number;
  state: string;
  verifier: string;
  redirectUri: string;
  url: string;
  status: AuthPendingState;
  error: string | null;
  startedAt: string;
  timer: NodeJS.Timeout;
  listening: boolean;
}

const b64url = (bytes: Buffer): string => bytes.toString("base64url");
const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Where gcloud keeps the user's Application Default Credentials. Honours `GOOGLE_APPLICATION_CREDENTIALS`, then
 * `CLOUDSDK_CONFIG` (gcloud's own config-dir override, which Google's auth libraries also follow).
 */
export function adcFilePath(env: NodeJS.ProcessEnv): string {
  const explicit = env["GOOGLE_APPLICATION_CREDENTIALS"]?.trim();
  if (explicit) return explicit;
  const configDir = env["CLOUDSDK_CONFIG"]?.trim();
  if (configDir) return join(configDir, "application_default_credentials.json");
  if (process.platform === "win32") {
    return join(env["APPDATA"]?.trim() || join(env["USERPROFILE"]?.trim() || homedir(), "AppData", "Roaming"), "gcloud", "application_default_credentials.json");
  }
  return join(env["HOME"]?.trim() || homedir(), ".config", "gcloud", "application_default_credentials.json");
}

export function readAdcFile(env: NodeJS.ProcessEnv): AdcRead {
  const path = adcFilePath(env);
  try {
    if (!existsSync(path)) return { ok: false, path: null, problem: null };
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_ADC_FILE_BYTES) return { ok: false, path, problem: "gcloud 应用默认凭据文件无效" };
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (raw["type"] !== "authorized_user") {
      return { ok: false, path, problem: "该凭据不是用户账号（authorized_user）。Colab 是个人产品，不支持服务账号或外部账号，请用上面的命令以个人 Google 账号登录" };
    }
    const text = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
    const creds = { clientId: text("client_id"), clientSecret: text("client_secret"), refreshToken: text("refresh_token") };
    if (!creds.clientId || !creds.clientSecret || !creds.refreshToken) return { ok: false, path, problem: "gcloud 应用默认凭据缺少必要字段，请重新登录" };
    return { ok: true, path, creds };
  } catch {
    return { ok: false, path, problem: "无法读取 gcloud 应用默认凭据文件" };
  }
}

export class ColabAuth {
  private readonly store: ColabStore;
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl: typeof fetch;
  private readonly endpoints: AuthEndpoints;
  private readonly now: () => number;
  private readonly tokens = new Map<ColabAuthSource, CachedToken>();
  private readonly inflight = new Map<ColabAuthSource, Promise<CachedToken>>();
  private readonly adcScopeChecked = new Set<string>();
  private email: { source: ColabAuthSource; value: string } | null = null;
  private flow: OAuthFlow | null = null;
  private lastFlowError: { id: string; error: string; startedAt: string } | null = null;

  constructor(options: ColabAuthOptions) {
    this.store = options.store;
    this.env = options.env;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.endpoints = { ...GOOGLE_ENDPOINTS, ...options.endpoints };
    this.now = options.now ?? Date.now;
  }

  // ---- source selection -------------------------------------------------------------------------------------

  private ownClient(): { clientId: string; clientSecret: string } | null {
    const settings = this.store.readSettings();
    return settings.oauthClientId && settings.oauthClientSecret ? { clientId: settings.oauthClientId, clientSecret: settings.oauthClientSecret } : null;
  }

  /** The credential in use: own OAuth tokens first, then ADC (unless signed out of it). */
  private activeSource(): ColabAuthSource | null {
    if (this.store.readOAuthToken()) return "oauth";
    if (!this.store.readSettings().adcDisabled && readAdcFile(this.env).ok) return "adc";
    return null;
  }

  adcInfo(): ColabAdcInfo {
    const adc = readAdcFile(this.env);
    return { detected: adc.ok || adc.path !== null, path: adc.path, problem: adc.ok ? null : adc.problem };
  }

  // ---- tokens -------------------------------------------------------------------------------------------------

  private async post(url: string, form: Record<string, string>, signal?: AbortSignal): Promise<{ status: number; body: TokenResponse }> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    let body: TokenResponse = {};
    try { body = JSON.parse(await response.text()) as TokenResponse; } catch { /* non-JSON body */ }
    return { status: response.status, body };
  }

  private tokenFailure(body: TokenResponse, status: number): ColabError {
    const code = typeof body.error === "string" ? body.error : `HTTP ${status}`;
    if (code === "invalid_grant") return new ColabError(401, "Google 登录已失效（invalid_grant），请重新登录", "colab_not_signed_in");
    const detail = redactSecrets(`${code}${typeof body.error_description === "string" ? `: ${body.error_description}` : ""}`).slice(0, 200);
    return new ColabError(502, `Google 令牌请求失败：${detail}`, "token_request_failed");
  }

  private async refreshAccessToken(source: ColabAuthSource, signal?: AbortSignal): Promise<CachedToken> {
    let clientId: string, clientSecret: string, refreshToken: string;
    if (source === "oauth") {
      const client = this.ownClient(), stored = this.store.readOAuthToken();
      if (!client || !stored) throw new ColabError(401, "尚未登录：请填写 OAuth 客户端并重新登录", "colab_not_signed_in");
      ({ clientId, clientSecret } = client);
      refreshToken = stored.refreshToken;
    } else {
      const adc = readAdcFile(this.env);
      if (!adc.ok) throw new ColabError(401, adc.problem ?? "未找到 gcloud 应用默认凭据", "colab_not_signed_in");
      ({ clientId, clientSecret, refreshToken } = adc.creds);
    }
    const { status, body } = await this.post(this.endpoints.tokenUrl, {
      grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret,
    }, signal);
    if (status !== 200 || typeof body.access_token !== "string" || body.access_token === "") throw this.tokenFailure(body, status);
    const cached: CachedToken = { token: body.access_token, expiresAt: this.now() + Math.max(0, Number(body.expires_in ?? 3600)) * 1000 };
    if (source === "adc") await this.checkAdcScope(refreshToken, cached.token, body.scope, signal);
    return cached;
  }

  private async checkAdcScope(refreshToken: string, accessToken: string, scope: string | undefined, signal?: AbortSignal): Promise<void> {
    const fingerprint = createHash("sha256").update(refreshToken).digest("hex");
    if (this.adcScopeChecked.has(fingerprint)) return;
    let granted = scope;
    if (granted === undefined) {
      try { granted = (await this.post(this.endpoints.tokeninfoUrl, { access_token: accessToken }, signal)).body.scope; } catch { granted = undefined; }
    }
    // When Google reports no scope at all the check is skipped; the Colab API will refuse the token if it is wrong.
    if (granted !== undefined && !granted.split(/\s+/u).includes(COLAB_SCOPE)) {
      throw new ColabError(403, "ADC 缺少 Colab 权限，请用上面的命令重新登录", "adc_missing_scope");
    }
    this.adcScopeChecked.add(fingerprint);
  }

  /** A valid access token for the Colab APIs (cached in memory, refreshed when close to expiry). */
  async getAccessToken(signal?: AbortSignal): Promise<{ token: string; source: ColabAuthSource }> {
    const source = this.activeSource();
    if (!source) throw new ColabError(401, "尚未登录 Google Colab", "colab_not_signed_in");
    const cached = this.tokens.get(source);
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > this.now()) return { token: cached.token, source };
    let pending = this.inflight.get(source);
    if (!pending) {
      pending = this.refreshAccessToken(source, signal).finally(() => { this.inflight.delete(source); });
      this.inflight.set(source, pending);
    }
    try {
      const fresh = await pending;
      this.tokens.set(source, fresh);
      return { token: fresh.token, source };
    } catch (error) {
      this.tokens.delete(source);
      if (error instanceof ColabError) throw error;
      throw new ColabError(502, `无法连接 Google 登录服务：${redactSecrets(error instanceof Error ? error.message : String(error))}`.slice(0, 300), "token_request_failed");
    }
  }

  /** Account email from the OpenID userinfo endpoint (cached for the session). */
  private async accountEmail(source: ColabAuthSource, token: string, signal?: AbortSignal): Promise<string | null> {
    if (this.email?.source === source) return this.email.value;
    try {
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const response = await this.fetchImpl(this.endpoints.userinfoUrl, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) return null;
      const email = ((await response.json()) as { email?: unknown }).email;
      if (typeof email !== "string" || email === "") return null;
      this.email = { source, value: email };
      return email;
    } catch {
      return null;
    }
  }

  async status(signal?: AbortSignal): Promise<ColabAuthStatus> {
    const adc = this.adcInfo();
    const base = { adc, adcCommand: adcCommand(), oauthConfigured: this.ownClient() !== null, pending: this.pending() };
    const source = this.activeSource();
    if (!source) return { authenticated: false, source: null, email: null, problem: adc.problem, ...base };
    try {
      const { token } = await this.getAccessToken(signal);
      return { authenticated: true, source, email: await this.accountEmail(source, token, signal), problem: null, ...base };
    } catch (error) {
      return { authenticated: false, source, email: null, problem: error instanceof Error ? error.message : String(error), ...base };
    }
  }

  // ---- ADC ----------------------------------------------------------------------------------------------------

  /** "Re-detect": re-reads the ADC file and, when usable, makes it the active source again. */
  async activateAdc(signal?: AbortSignal): Promise<ColabAuthStatus> {
    const adc = readAdcFile(this.env);
    if (!adc.ok) throw new ColabError(400, adc.problem ?? "未找到 gcloud 应用默认凭据，请先在终端运行上面的命令", "adc_not_found");
    this.store.writeSettings({ ...this.store.readSettings(), adcDisabled: false });
    this.tokens.delete("adc");
    this.adcScopeChecked.clear();
    if (this.email?.source === "adc") this.email = null;
    await this.getAccessToken(signal);
    return this.status(signal);
  }

  // ---- own OAuth client (loopback + PKCE) ---------------------------------------------------------------------

  pending(): AuthPendingView | null {
    const flow = this.flow;
    if (flow) {
      return { id: flow.id, url: flow.url, state: flow.status, error: flow.error, startedAt: flow.startedAt };
    }
    return this.lastFlowError ? { id: this.lastFlowError.id, url: null, state: "error", error: this.lastFlowError.error, startedAt: this.lastFlowError.startedAt } : null;
  }

  async startOAuth(): Promise<{ pending: AuthPendingView }> {
    const client = this.ownClient();
    if (!client) throw new ColabError(400, "请先保存 OAuth 客户端 ID 和密钥", "oauth_not_configured");
    this.cancel();
    this.lastFlowError = null;
    const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(48));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    const port = (server.address() as AddressInfo).port;
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const query = new URLSearchParams({
      client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", scope: OAUTH_SCOPES.join(" "),
      state, code_challenge: challenge, code_challenge_method: "S256", access_type: "offline", prompt: "consent",
    });
    const flow: OAuthFlow = {
      id: randomBytes(8).toString("hex"), server, port, state, verifier, redirectUri,
      url: `${this.endpoints.authUrl}?${query.toString()}`, status: "awaiting_code", error: null,
      startedAt: new Date(this.now()).toISOString(), listening: true,
      timer: setTimeout(() => this.failFlow(flow, "登录已超时（超过 10 分钟），请重新开始"), OAUTH_TTL_MS),
    };
    flow.timer.unref();
    this.flow = flow;
    server.on("request", (req, res) => { void this.onCallback(flow, req, res); });
    server.on("error", () => this.failFlow(flow, "本机回环监听出错，请重新开始"));
    return { pending: this.pending() as AuthPendingView };
  }

  private stopListening(flow: OAuthFlow): void {
    if (!flow.listening) return;
    flow.listening = false;
    flow.server.close();
  }

  private endFlow(flow: OAuthFlow): void {
    clearTimeout(flow.timer);
    this.stopListening(flow);
  }

  private failFlow(flow: OAuthFlow, message: string): void {
    if (this.flow !== flow) return;
    this.endFlow(flow);
    this.flow = null;
    this.lastFlowError = { id: flow.id, error: message, startedAt: flow.startedAt };
  }

  cancel(): void {
    const flow = this.flow;
    this.flow = null;
    this.lastFlowError = null;
    if (flow) {
      this.endFlow(flow);
      flow.server.closeAllConnections();
    }
  }

  close(): void { this.cancel(); }

  private async onCallback(flow: OAuthFlow, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, text: string): void => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", Connection: "close" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Xueness</title><p>${text}</p>`);
    };
    // DNS-rebinding guard: only the exact loopback origin of this listener is served.
    if (req.headers.host !== `127.0.0.1:${flow.port}`) return reply(400, "Bad request");
    if (req.method !== "GET") return reply(405, "Method not allowed");
    let url: URL;
    try { url = new URL(req.url ?? "/", flow.redirectUri); } catch { return reply(400, "Bad request"); }
    if (url.pathname !== "/callback") return reply(404, "Not found");
    if (this.flow !== flow || !sameText(url.searchParams.get("state") ?? "", flow.state)) return reply(400, "State mismatch");
    // A matching callback is accepted exactly once: stop listening before anything else happens.
    this.stopListening(flow);
    try {
      await this.completeFlow(flow, url);
      reply(200, "登录完成，可以关闭此页 / Sign-in complete, you can close this page.");
    } catch (error) {
      reply(400, "登录失败，请回到 Xueness 查看原因 / Sign-in failed, see Xueness for details.");
      this.failFlow(flow, error instanceof Error ? error.message : String(error));
    }
  }

  private async completeFlow(flow: OAuthFlow, url: URL): Promise<void> {
    const failure = url.searchParams.get("error");
    if (failure) throw new ColabError(400, `Google 授权被拒绝或失败：${redactSecrets(failure).slice(0, 80)}`, "oauth_denied");
    const code = url.searchParams.get("code");
    if (!code) throw new ColabError(400, "回调缺少授权码", "oauth_no_code");
    const client = this.ownClient();
    if (!client) throw new ColabError(400, "OAuth 客户端配置已被清除", "oauth_not_configured");
    flow.status = "submitting";
    clearTimeout(flow.timer);
    const { status, body } = await this.post(this.endpoints.tokenUrl, {
      grant_type: "authorization_code", code, redirect_uri: flow.redirectUri, client_id: client.clientId,
      client_secret: client.clientSecret, code_verifier: flow.verifier,
    });
    if (status !== 200 || typeof body.access_token !== "string") throw this.tokenFailure(body, status);
    if (typeof body.refresh_token !== "string" || body.refresh_token === "") throw new ColabError(502, "Google 没有返回刷新令牌，请重试（需要同意离线访问）", "oauth_no_refresh_token");
    if (typeof body.scope === "string" && !body.scope.split(/\s+/u).includes(COLAB_SCOPE)) {
      throw new ColabError(403, "授权未包含 Colab 权限，请重新登录并勾选全部权限", "oauth_missing_scope");
    }
    this.store.writeOAuthToken({ refreshToken: body.refresh_token, scope: typeof body.scope === "string" ? body.scope : null });
    this.tokens.set("oauth", { token: body.access_token, expiresAt: this.now() + Math.max(0, Number(body.expires_in ?? 3600)) * 1000 });
    if (this.email?.source === "oauth") this.email = null;
    if (this.flow === flow) { this.flow = null; this.lastFlowError = null; }
    this.endFlow(flow);
  }

  /** Fallback when the browser cannot reach the listener: the user pastes the redirect URL. Same state check. */
  async submitRedirect(rawUrl: string, expectedId?: string): Promise<void> {
    const flow = this.flow;
    if (!flow || (expectedId && flow.id !== expectedId)) throw new ColabError(409, "当前没有进行中的登录流程，请重新点击登录", "auth_not_pending");
    let url: URL;
    try { url = new URL(rawUrl.trim()); } catch { throw new ColabError(400, "请粘贴完整的跳转地址（以 http://127.0.0.1 开头）", "invalid_redirect_url"); }
    if (url.origin !== new URL(flow.redirectUri).origin || url.pathname !== "/callback") throw new ColabError(400, "跳转地址与本次登录不匹配", "invalid_redirect_url");
    if (!sameText(url.searchParams.get("state") ?? "", flow.state)) throw new ColabError(400, "state 不匹配，请重新登录", "state_mismatch");
    this.stopListening(flow);
    try {
      await this.completeFlow(flow, url);
      flow.server.closeAllConnections();
    } catch (error) {
      this.failFlow(flow, error instanceof Error ? error.message : String(error));
      flow.server.closeAllConnections();
      throw error;
    }
  }

  // ---- sign out -----------------------------------------------------------------------------------------------

  /** Own tokens are revoked and deleted; ADC is only deactivated (the user's gcloud file is never touched). */
  async logout(signal?: AbortSignal): Promise<void> {
    this.cancel();
    const stored = this.store.readOAuthToken();
    if (stored) {
      try { await this.post(this.endpoints.revokeUrl, { token: stored.refreshToken }, signal); } catch { /* best effort: the local copy is deleted anyway */ }
      this.store.deleteOAuthToken();
    }
    this.store.writeSettings({ ...this.store.readSettings(), adcDisabled: true });
    this.tokens.clear();
    this.email = null;
  }
}
