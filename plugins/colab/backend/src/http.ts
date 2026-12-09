/**
 * HTTP route dispatcher and input validation for `/api/colab/*`.
 */
import {
  ColabError, validateContextWindow, validateEngine, validateGpu, validateModelId,
  validatePort, validateRemotePort, validateStopTarget, validateTpu,
  type CreateSessionInput, type DeployInput, type Dict,
} from "./types.ts";

export type Reply = [number, Dict];

export const COLAB_ROUTES = [
  "GET /api/colab/status",
  "POST /api/colab/settings",
  "POST /api/colab/auth/start",
  "POST /api/colab/auth/submit",
  "POST /api/colab/auth/cancel",
  "POST /api/colab/logout",
  "GET /api/colab/sessions",
  "POST /api/colab/sessions",
  "DELETE /api/colab/sessions/:name",
  "GET /api/colab/presets",
  "POST /api/colab/deploy",
  "GET /api/colab/jobs/:id",
  "POST /api/colab/deployments/:id/reconnect",
  "POST /api/colab/deployments/:id/probe",
  "DELETE /api/colab/deployments/:id",
] as const;

export interface ColabSettingsPatch {
  oauthClientId?: string | null;
  oauthClientSecret?: string | null;
}

export type AuthMethod = "oauth" | "adc";

export interface ColabService {
  status(): Promise<Dict>;
  updateSettings(patch: ColabSettingsPatch): Promise<Dict>;
  authStart(method: AuthMethod): Promise<Dict>;
  authSubmit(redirectUrl: string, id?: string): Promise<Dict>;
  authCancel(): Promise<Dict>;
  logout(): Promise<Dict>;
  sessions(): Promise<Dict>;
  createSession(input: CreateSessionInput): Promise<Dict>;
  stopSession(name: string): Promise<Dict>;
  presets(): Promise<Dict>;
  deploy(input: DeployInput): Promise<Dict>;
  job(id: string): Promise<Dict>;
  reconnectDeployment(id: string, force: boolean): Promise<Dict>;
  probeDeployment(id: string): Promise<Dict>;
  deleteDeployment(id: string, stopRuntime: boolean): Promise<Dict>;
}

export interface ColabHttpOptions {
  enabled: () => boolean;
  service: ColabService;
}

interface Pattern {
  method: string;
  segments: string[];
  key: string;
}

const PATTERNS: Pattern[] = COLAB_ROUTES.map((route) => {
  const [method = "", path = ""] = route.split(" ");
  return { method, segments: path.split("/").slice(3), key: route };
});

interface Match {
  key: string;
  params: Record<string, string>;
}

function decodeSegment(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function matchRoute(method: string, parts: readonly string[]): Match | null {
  if (parts[0] !== "api" || parts[1] !== "colab") return null;
  const rest = parts.slice(2);
  let best: Match | null = null;
  let bestFixed = -1;
  for (const pattern of PATTERNS) {
    if (pattern.method !== method || pattern.segments.length !== rest.length) continue;
    const params: Record<string, string> = {};
    let fixed = 0;
    const ok = pattern.segments.every((segment, index) => {
      const part = rest[index] ?? "";
      if (segment.startsWith(":")) {
        if (part === "") return false;
        params[segment.slice(1)] = decodeSegment(part);
        return true;
      }
      fixed += 1;
      return segment === part;
    });
    if (ok && fixed > bestFixed) {
      best = { key: pattern.key, params };
      bestFixed = fixed;
    }
  }
  return best;
}

export function ownsColabRoute(method: string, parts: readonly string[]): boolean {
  return matchRoute(method, parts) !== null;
}

function isDict(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bad(message: string): ColabError {
  return new ColabError(400, message, "bad_request");
}

function readBody(data: unknown, required: boolean): Dict {
  if (data === null || data === undefined) {
    if (required) throw bad("缺少请求内容");
    return {};
  }
  if (!isDict(data)) throw bad("请求内容必须是 JSON 对象");
  return data;
}

function optString(data: Dict, key: string): string | undefined {
  const value = data[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw bad(`${key} 必须是字符串`);
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function optBool(data: Dict, key: string): boolean | undefined {
  const value = data[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw bad(`${key} 必须是布尔值`);
  return value;
}

function optInt(data: Dict, key: string): number | undefined {
  const value = data[key];
  if (value === undefined || value === null || value === "") return undefined;
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isInteger(num)) throw bad(`${key} 必须是整数`);
  return num;
}

function queryBool(query: Record<string, unknown>, key: string): boolean {
  const raw = Array.isArray(query[key]) ? query[key][0] : query[key];
  return raw === true || raw === "true" || raw === "1";
}

function parseSettingsPatch(data: unknown): ColabSettingsPatch {
  const input = readBody(data, false);
  const patch: ColabSettingsPatch = {};
  const field = (key: "oauthClientId" | "oauthClientSecret"): void => {
    if (!Object.hasOwn(input, key) || input[key] === undefined) return;
    const raw = input[key];
    if (raw === null || raw === "") patch[key] = null;
    else if (typeof raw === "string" && raw.trim().length <= 512 && !/[\s\0]/u.test(raw.trim())) patch[key] = raw.trim();
    else throw bad(`${key} 必须是不含空白的字符串或 null`);
  };
  field("oauthClientId");
  field("oauthClientSecret");
  return patch;
}

function parseCreateSession(data: unknown): CreateSessionInput {
  const input = readBody(data, false);
  const out: CreateSessionInput = {};
  const name = optString(input, "name") ?? optString(input, "session");
  if (name !== undefined) out.name = validateStopTarget(name);
  const gpu = optString(input, "gpu");
  if (input["gpu"] === null || (gpu !== undefined && (gpu.toUpperCase() === "CPU" || gpu.toUpperCase() === "NONE"))) {
    out.gpu = null;
  } else if (gpu !== undefined) {
    out.gpu = validateGpu(gpu);
  }
  const tpu = optString(input, "tpu");
  if (input["tpu"] === null || (tpu !== undefined && tpu.toUpperCase() === "NONE")) {
    out.tpu = null;
  } else if (tpu !== undefined) {
    out.tpu = validateTpu(tpu);
  }
  if (out.gpu && out.tpu) throw bad("不能同时指定 GPU 和 TPU");
  const highMem = optBool(input, "highMem");
  if (highMem !== undefined) out.highMem = highMem;
  return out;
}

function parseDeployInput(data: unknown): DeployInput {
  const input = readBody(data, true);
  const out: DeployInput = {};
  const presetId = optString(input, "presetId") ?? optString(input, "preset");
  if (presetId !== undefined) out.presetId = presetId;
  const session = optString(input, "session") ?? optString(input, "sessionName");
  if (session !== undefined) out.session = validateStopTarget(session);
  const createSession = optBool(input, "createSession");
  if (createSession !== undefined) out.createSession = createSession;
  const gpu = optString(input, "gpu");
  if (input["gpu"] === null || (gpu !== undefined && (gpu.toUpperCase() === "CPU" || gpu.toUpperCase() === "NONE"))) {
    out.gpu = null;
  } else if (gpu !== undefined) {
    out.gpu = validateGpu(gpu);
  }
  const tpu = optString(input, "tpu");
  if (input["tpu"] === null || (tpu !== undefined && tpu.toUpperCase() === "NONE")) {
    out.tpu = null;
  } else if (tpu !== undefined) {
    out.tpu = validateTpu(tpu);
  }
  if (out.gpu && out.tpu) throw bad("不能同时指定 GPU 和 TPU");
  const highMem = optBool(input, "highMem");
  if (highMem !== undefined) out.highMem = highMem;
  const engine = optString(input, "engine");
  if (engine !== undefined) out.engine = validateEngine(engine);
  const model = optString(input, "model");
  if (model !== undefined) out.model = validateModelId(model);
  const name = optString(input, "name");
  if (name !== undefined) out.name = name.slice(0, 80);
  const remotePort = optInt(input, "remotePort");
  if (remotePort !== undefined) out.remotePort = validateRemotePort(remotePort);
  const localPort = optInt(input, "localPort");
  if (localPort !== undefined) out.localPort = validatePort(localPort, "localPort");
  const contextWindow = optInt(input, "contextWindow");
  if (contextWindow !== undefined) out.contextWindow = validateContextWindow(contextWindow);
  const hfToken = optString(input, "hfToken");
  if (hfToken !== undefined) out.hfToken = hfToken;
  return out;
}

type Handler = (service: ColabService, params: Record<string, string>, query: Record<string, unknown>, data: unknown) => Promise<Dict>;

const HANDLERS: Record<string, Handler> = {
  "GET /api/colab/status": (s) => s.status(),
  "POST /api/colab/settings": (s, _p, _q, data) => s.updateSettings(parseSettingsPatch(data)),
  "POST /api/colab/auth/start": (s, _p, _q, data) => {
    const method = optString(readBody(data, false), "method") ?? "oauth";
    if (method !== "oauth" && method !== "adc") throw bad("method 必须是 oauth 或 adc");
    return s.authStart(method);
  },
  "POST /api/colab/auth/submit": (s, _p, _q, data) => {
    const input = readBody(data, true);
    const redirectUrl = optString(input, "redirectUrl");
    if (!redirectUrl) throw bad("缺少跳转地址 redirectUrl");
    return s.authSubmit(redirectUrl, optString(input, "id"));
  },
  "POST /api/colab/auth/cancel": (s) => s.authCancel(),
  "POST /api/colab/logout": (s) => s.logout(),
  "GET /api/colab/sessions": (s) => s.sessions(),
  "POST /api/colab/sessions": (s, _p, _q, data) => s.createSession(parseCreateSession(data)),
  "DELETE /api/colab/sessions/:name": (s, p) => s.stopSession(validateStopTarget(p["name"] ?? "")),
  "GET /api/colab/presets": (s) => s.presets(),
  "POST /api/colab/deploy": (s, _p, _q, data) => s.deploy(parseDeployInput(data)),
  "GET /api/colab/jobs/:id": (s, p) => s.job(p["id"] ?? ""),
  "POST /api/colab/deployments/:id/reconnect": (s, p, _q, data) => {
    const input = readBody(data, false);
    return s.reconnectDeployment(p["id"] ?? "", optBool(input, "force") === true);
  },
  "POST /api/colab/deployments/:id/probe": (s, p) => s.probeDeployment(p["id"] ?? ""),
  "DELETE /api/colab/deployments/:id": (s, p, q, data) => {
    const input = readBody(data, false);
    const stopRuntime = optBool(input, "stopRuntime") === true
      || optBool(input, "stopSession") === true
      || queryBool(q, "stopRuntime")
      || queryBool(q, "stopSession");
    return s.deleteDeployment(p["id"] ?? "", stopRuntime);
  },
};

export function createColabHttp(options: ColabHttpOptions) {
  return {
    routes: COLAB_ROUTES,
    owns: ownsColabRoute,
    async dispatch(
      method: string,
      parts: readonly string[],
      query: Record<string, unknown> = {},
      data: unknown = null,
    ): Promise<Reply | null> {
      const found = matchRoute(method, parts);
      if (found === null) return null;
      if (!options.enabled()) {
        return [403, { error: "plugin disabled or dependency unavailable: colab", plugin: "colab" }];
      }
      const handler = HANDLERS[found.key];
      if (!handler) return [405, { error: "method not allowed" }];
      try {
        return [200, await handler(options.service, found.params, query, data)];
      } catch (error) {
        if (error instanceof ColabError) {
          return [error.status, { error: error.message, code: error.code }];
        }
        throw error;
      }
    },
  };
}
