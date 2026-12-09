/**
 * Shared types, validation rules, error classification and secret redaction for
 * the Google Colab marketplace plugin.
 */
import { createHash } from "node:crypto";

export type Dict = Record<string, unknown>;
export type ColabAuthSource = "oauth" | "adc";
export type ColabEngine = "ollama" | "vllm" | "llama" | "strata";
export type ColabGpu = "T4" | "L4" | "G4" | "A100" | "H100";
export type ColabTpu = "v5e1" | "v6e1";
export type TunnelState = "connected" | "connecting" | "disconnected" | "error";
export type DeployStep = "creating_runtime" | "deploying_server" | "opening_tunnel" | "probing_models" | "ready" | "error";
export type JobStatus = "running" | "done" | "error";
export type AuthPendingState = "starting" | "awaiting_code" | "submitting" | "done" | "error";

export const COLAB_GPUS: readonly ColabGpu[] = ["T4", "L4", "G4", "A100", "H100"] as const;
export const COLAB_TPUS: readonly ColabTpu[] = ["v5e1", "v6e1"] as const;
export const COLAB_ENGINES: readonly ColabEngine[] = ["ollama", "vllm", "llama", "strata"] as const;
/** Accelerators whose high-memory shape is not offered (the CLI always assigns the standard shape for them). */
export const HIGH_MEM_UNSUPPORTED: readonly string[] = ["L4", "V5E1", "V6E1"] as const;

/** Ports the Colab runtime itself listens on (its web proxy, Jupyter, the kernel manager, sshd for the tunnel, the file shim). */
export const COLAB_RESERVED_PORTS: readonly number[] = [2222, 3453, 6000, 8080, 9000] as const;
export const MIN_DEPLOY_CONTEXT = 2048;
export const MAX_DEPLOY_CONTEXT = 262144;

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

/** Persisted plugin settings. The OAuth client secret never leaves the backend (the panel only sees whether it is set). */
export interface ColabSettings {
  oauthClientId: string | null;
  oauthClientSecret: string | null;
  /** True after "sign out" while signed in through gcloud ADC (the user's gcloud file is never touched). */
  adcDisabled: boolean;
}

export interface ColabSettingsView {
  oauthClientId: string | null;
  oauthClientSecretSet: boolean;
}

/** What the machine offers for the SSH tunnel (no Colab CLI is involved any more). */
export interface ColabLocalTools {
  sshAvailable: boolean;
  sshKeygenAvailable: boolean;
}

export interface ColabAdcInfo {
  detected: boolean;
  path: string | null;
  /** Why the detected ADC cannot be used (service account, missing scope, ...), shown to the user. */
  problem: string | null;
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
  source: ColabAuthSource | null;
  email: string | null;
  /** Set when a credential exists but cannot be used (revoked refresh token, missing Colab scope, ...). */
  problem: string | null;
  adc: ColabAdcInfo;
  /** The exact `gcloud` command that grants ADC the Colab scope. */
  adcCommand: string;
  oauthConfigured: boolean;
  pending: AuthPendingView | null;
}

export interface ColabUsage {
  balance: number | null;
  ratePerHour: number | null;
  activeAssignments: number | null;
}

/** A Colab runtime with its proxy credentials. Only ever built from a validated `/tun/m` response. */
export interface ColabRuntimeConn {
  endpoint: string;
  accelerator: string;
  variant: string;
  shape: string;
  /** https URL of the runtime proxy (host checked against the allowed pattern). */
  url: string;
  token: string;
  /** Epoch ms when `token` expires. */
  expiresAt: number;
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
  /** Extra server flags for this curated model; applied only while engine and model are the preset's own. */
  serverArgs?: readonly string[];
  /** Where this preset ranks on its Colab shape, and why (model-picks.ts). */
  pick?: ColabModelPick;
}

/** A Colab GPU shape the picks are ranked for. */
export interface ColabShape {
  id: string;
  gpu: ColabGpu;
  highMem: boolean;
  label: string;
  labelEn: string;
  vramGiB: number;
  ramGiB: number;
  /** Colab does not state this shape's RAM; the figure is an assumed floor. */
  ramAssumed: boolean;
}

/** Base-model capability × the share the quantisation keeps (Xueness model-fit, quality.ts). */
export interface ColabPickQuality {
  model: string | null;
  capability: number | null;
  capabilityBasis: string | null;
  retention: number | null;
  /** measured | vendor_estimate | estimate | unknown */
  retentionBasis: string;
  retentionLabel: string | null;
  score: number | null;
  codingDrop: number | null;
  sources: ReadonlyArray<{ title: string; url: string }>;
}

/** One ranked deployable model on one Colab shape (generated by scripts/gen-colab-picks.ts). */
export interface ColabModelPick {
  id: string;
  shape: string;
  key: string;
  engine: ColabEngine;
  model: string;
  title: string;
  titleEn: string;
  contextWindow: number;
  remotePort: number;
  serverArgs: readonly string[];
  /** resident: every weight on the card; hybrid: experts that do not fit are pinned in RAM. */
  placement: "resident" | "hybrid";
  spillGiB: number;
  spillShare: number;
  kv: string | null;
  vramNeedGiB: number;
  downloadBytes: number;
  verified: boolean;
  verifiedNote: string | null;
  verifiedNoteEn: string | null;
  notes: ReadonlyArray<{ code: string; params?: Readonly<Record<string, string | number>> }>;
  rankScore: number;
  rank: number;
  quality: ColabPickQuality;
  factors: { placement: number; context: number };
  gpu: ColabGpu;
  highMem: boolean;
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

export function defaultRemotePort(engine: ColabEngine): number {
  if (engine === "vllm") return 8000;
  if (engine === "llama") return 8181;
  // Strata's own default (8080) is a port the Colab runtime uses itself.
  if (engine === "strata") return 8282;
  return 11434;
}

/** A model server port on the runtime: a valid port that the Colab runtime does not use itself. */
export function validateRemotePort(value: number): number {
  validatePort(value, "remotePort");
  if (COLAB_RESERVED_PORTS.includes(value)) {
    throw new ColabError(400, `端口 ${value} 被 Colab 运行时自身占用（保留端口：${COLAB_RESERVED_PORTS.join(", ")}），请换一个 remotePort`, "reserved_port");
  }
  return value;
}

export function validateContextWindow(value: number): number {
  if (!Number.isInteger(value) || value < MIN_DEPLOY_CONTEXT || value > MAX_DEPLOY_CONTEXT) {
    throw new ColabError(400, `contextWindow 必须是 ${MIN_DEPLOY_CONTEXT}-${MAX_DEPLOY_CONTEXT} 之间的整数`, "invalid_context");
  }
  return value;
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

/** Redact tokens, OAuth codes, proxy tokens and auth headers before returning errors/messages. */
export function redactSecrets(text: string): string {
  let out = text;
  out = out.replace(/(colab-runtime-proxy-token=)[^\s&"'`]+/giu, "$1[redacted]");
  out = out.replace(/(code_verifier=|state=)[^\s&"'`]+/giu, "$1[redacted]");
  out = out.replace(/ya29\.[A-Za-z0-9._-]{8,}/gu, "[redacted]");
  out = out.replace(/1\/\/[A-Za-z0-9._-]{16,}/gu, "[redacted]");
  out = out.replace(/GOCSPX-[A-Za-z0-9_-]{8,}/gu, "[redacted]");
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/giu, "$1[redacted]");
  out = out.replace(/(hf_[A-Za-z0-9]{10,})/gu, "[redacted]");
  out = out.replace(/((?:token|secret|api[_-]?key|authorization|code|password)["']?\s*[:=]\s*["']?)[^\s"',;&]{6,}/giu, "$1[redacted]");
  return out;
}
