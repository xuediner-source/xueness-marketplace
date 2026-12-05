/**
 * Shared types, validation rules, error classification and secret redaction for
 * the Google Colab marketplace plugin.
 */
import { createHash } from "node:crypto";

export type Dict = Record<string, unknown>;
export type ColabAuthMode = "oauth2" | "adc";
export type ColabEngine = "ollama" | "vllm" | "llama";
export type ColabGpu = "T4" | "L4" | "G4" | "A100" | "H100";
export type ColabTpu = "v5e1" | "v6e1";
export type TunnelState = "connected" | "connecting" | "disconnected" | "error";
export type DeployStep = "creating_runtime" | "deploying_server" | "opening_tunnel" | "probing_models" | "ready" | "error";
export type JobStatus = "running" | "done" | "error";
export type AuthPendingState = "starting" | "awaiting_code" | "submitting" | "done" | "error";

export const COLAB_GPUS: readonly ColabGpu[] = ["T4", "L4", "G4", "A100", "H100"] as const;
export const COLAB_TPUS: readonly ColabTpu[] = ["v5e1", "v6e1"] as const;
export const COLAB_ENGINES: readonly ColabEngine[] = ["ollama", "vllm", "llama"] as const;
export const COLAB_AUTH_MODES: readonly ColabAuthMode[] = ["oauth2", "adc"] as const;
export const MIN_COLAB_VERSION = "0.8.1";
export const INSTALL_COMMANDS = {
  uv: "uv tool install google-colab-cli",
  pip: "pip install google-colab-cli",
} as const;

export const SESSION_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;
export const ENDPOINT_OR_SESSION_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
export const MODEL_ID_PATTERN = /^[a-zA-Z0-9._:/@-]{1,160}$/u;
export const DEPLOYMENT_ID_PATTERN = /^[a-zA-Z0-9._-]{1,48}$/u;

export class ColabError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = "colab_error") {
    super(message);
    this.name = "ColabError";
    this.status = status;
    this.code = code;
  }
}

export interface ColabSettings {
  colabBinary: string | null;
  authMode: ColabAuthMode;
}

export interface ColabCliInfo {
  installed: boolean;
  version: string | null;
  binary: string | null;
  minVersionOk: boolean;
  sshAvailable: boolean;
  sshKeygenAvailable: boolean;
  installCommands: { uv: string; pip: string };
}

export interface AuthPendingView {
  id: string;
  url: string | null;
  state: AuthPendingState;
  error: string | null;
  startedAt: string;
}

export interface ColabAuthStatus {
  authenticated: boolean;
  provider: string | null;
  email: string | null;
  expiresIn: string | null;
  pending: AuthPendingView | null;
}

export interface ColabUsage {
  balance: number | null;
  ratePerHour: number | null;
  activeAssignments: number | null;
}

export interface ColabSessionInfo {
  name: string;
  endpoint: string;
  hardware: string;
  shape: string;
  variant: string;
  status: string;
  url?: string | null;
}

export interface ColabPreset {
  id: string;
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  engine: ColabEngine;
  model: string;
  gpu: ColabGpu;
  highMem: boolean;
  remotePort: number;
  contextWindow: number;
  badge: string;
  badgeEn: string;
}

export interface DeploymentRecord {
  id: string;
  profileId: string;
  name: string;
  session: string;
  engine: ColabEngine;
  model: string;
  models: string[];
  hardware: string;
  remotePort: number;
  localPort: number;
  contextWindow: number;
  lastProbeAt: string | null;
  latencyMs: number | null;
  lastError: string | null;
  createdAt: string;
}

export interface DeploymentView extends DeploymentRecord {
  baseUrl: string;
  tunnelState: TunnelState;
}

export interface ColabJob {
  id: string;
  session: string;
  engine: ColabEngine;
  model: string;
  gpu: string | null;
  step: DeployStep;
  failedStep?: DeployStep;
  message: string;
  status: JobStatus;
  deploymentId?: string;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

export interface CreateSessionInput {
  name?: string;
  gpu?: ColabGpu | null;
  tpu?: ColabTpu | null;
  highMem?: boolean;
}

export interface DeployInput {
  presetId?: string;
  session?: string;
  createSession?: boolean;
  gpu?: ColabGpu | null;
  tpu?: ColabTpu | null;
  highMem?: boolean;
  engine?: ColabEngine;
  model?: string;
  name?: string;
  remotePort?: number;
  localPort?: number;
  contextWindow?: number;
  hfToken?: string;
}

export function validateSessionName(value: string): string {
  const trimmed = value.trim();
  if (!SESSION_NAME_PATTERN.test(trimmed)) {
    throw new ColabError(400, "运行时名称必须以字母或数字开头，仅含字母、数字、点、横线或下划线（1-64 字符）", "invalid_session_name");
  }
  return trimmed;
}

export function validateStopTarget(value: string): string {
  const trimmed = value.trim();
  if (!ENDPOINT_OR_SESSION_PATTERN.test(trimmed)) {
    throw new ColabError(400, "无效的运行时名称或端点标识", "invalid_session_name");
  }
  return trimmed;
}

export function validateModelId(value: string): string {
  const trimmed = value.trim();
  if (!MODEL_ID_PATTERN.test(trimmed)) {
    throw new ColabError(400, "模型 ID 仅允许字母、数字及 ._:/@-（1-160 字符）", "invalid_model");
  }
  return trimmed;
}

export function validatePort(value: number, label = "port"): number {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new ColabError(400, `${label} 必须是 1024-65535 之间的整数`, "invalid_port");
  }
  return value;
}

export function validateGpu(value: string): ColabGpu {
  const upper = value.trim().toUpperCase();
  const hit = COLAB_GPUS.find((item) => item === upper);
  if (!hit) throw new ColabError(400, `GPU 必须是 ${COLAB_GPUS.join(" / ")} 之一`, "invalid_gpu");
  return hit;
}

export function validateTpu(value: string): ColabTpu {
  const lower = value.trim().toLowerCase();
  const hit = COLAB_TPUS.find((item) => item === lower);
  if (!hit) throw new ColabError(400, `TPU 必须是 ${COLAB_TPUS.join(" / ")} 之一`, "invalid_tpu");
  return hit;
}

export function validateEngine(value: string): ColabEngine {
  const lower = value.trim().toLowerCase();
  const hit = COLAB_ENGINES.find((item) => item === lower);
  if (!hit) throw new ColabError(400, `推理引擎必须是 ${COLAB_ENGINES.join(" / ")} 之一`, "invalid_engine");
  return hit;
}

export function validateAuthMode(value: string): ColabAuthMode {
  const lower = value.trim().toLowerCase();
  const hit = COLAB_AUTH_MODES.find((item) => item === lower);
  if (!hit) throw new ColabError(400, `认证方式必须是 ${COLAB_AUTH_MODES.join(" / ")} 之一`, "invalid_auth_mode");
  return hit;
}

export function defaultRemotePort(engine: ColabEngine): number {
  if (engine === "vllm") return 8000;
  if (engine === "llama") return 8080;
  return 11434;
}

/** Build a stable, ProfileStore-valid deployment id (<= 48 chars, so `colab.<id>` <= 54 chars <= 64). */
export function makeDeploymentId(session: string, engine: ColabEngine, model: string): string {
  const slug = `${session}-${engine}-${model}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^[._-]+|[._-]+$/gu, "")
    .slice(0, 36) || "model";
  const hash = createHash("sha256").update(`${session}\0${engine}\0${model}\0${Date.now()}`).digest("hex").slice(0, 8);
  return `${slug}-${hash}`;
}

/** Semantic version comparison for `google-colab-cli >= 0.8.1`. */
export function isVersionAtLeast(actual: string | null, minimum: string): boolean {
  if (!actual) return false;
  const parse = (raw: string): number[] | null => {
    const match = /(\d+)\.(\d+)\.(\d+)/u.exec(raw);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const a = parse(actual), b = parse(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! > b[i]!) return true;
    if (a[i]! < b[i]!) return false;
  }
  return true;
}

/** Redact tokens, OAuth codes, proxy tokens and auth headers before returning errors/messages. */
export function redactSecrets(text: string): string {
  let out = text;
  out = out.replace(/(colab-runtime-proxy-token=)[^\s&"'`]+/giu, "$1[redacted]");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/giu, "$1[redacted]");
  out = out.replace(/(hf_[A-Za-z0-9]{10,})/gu, "[redacted]");
  out = out.replace(/((?:token|secret|api[_-]?key|authorization|code|password)["']?\s*[:=]\s*["']?)[^\s"',;&]{6,}/giu, "$1[redacted]");
  return out;
}
