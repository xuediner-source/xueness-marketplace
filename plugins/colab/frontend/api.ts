/**
 * Typed HTTP client for the Colab plugin backend (`/api/colab/*`).
 * Uses `@xueness/host` transport so same-origin auth, cookies and CSRF are handled by Xueness.
 */
import { del, get, post } from "@xueness/host";

const BASE = "/api/colab";
type Signal = AbortSignal | undefined;

export type ColabEngine = "ollama" | "vllm" | "llama" | "strata";
export type AuthMethod = "oauth" | "adc";
export type TunnelState = "connected" | "connecting" | "disconnected" | "error";
export type DeployStep =
  | "creating_runtime"
  | "deploying_server"
  | "opening_tunnel"
  | "probing_models"
  | "ready"
  | "error";
export type AuthPendingState = "starting" | "awaiting_code" | "submitting" | "done" | "error";

/** What the machine offers for the SSH tunnel. */
export type ColabLocalTools = {
  sshAvailable: boolean;
  sshKeygenAvailable: boolean;
};

/** The OAuth client secret is never sent to the panel, only whether one is saved. */
export type ColabSettings = {
  oauthClientId: string | null;
  oauthClientSecretSet: boolean;
};

export type ColabAccelerators = {
  gpu: string[];
  tpu: string[];
  /** Accelerators that cannot use the high-memory shape. */
  noHighMemory: string[];
};

export type ColabAuthPendingInfo = {
  id?: string;
  url?: string | null;
  authUrl?: string | null;
  state?: AuthPendingState;
  startedAt?: string | null;
  expiresAt?: string | null;
  error?: string | null;
};

export type ColabAuthStatus = {
  authenticated: boolean;
  source: AuthMethod | null;
  email: string | null;
  /** A credential exists but cannot be used (revoked, missing Colab scope, ...). */
  problem: string | null;
  adc: { detected: boolean; path: string | null; problem: string | null };
  /** The exact gcloud command that grants ADC the Colab scope. */
  adcCommand: string;
  oauthConfigured: boolean;
  pending: boolean | ColabAuthPendingInfo | null;
};

export type ColabUsage = {
  balance: number | string | null;
  ratePerHour?: number | string | null;
  activeAssignments?: number | null;
};

export type ColabSession = {
  name: string;
  endpoint: string;
  hardware: string;
  shape: string;
  variant: string;
  status?: string | null;
  url?: string | null;
};

export type ColabDeployment = {
  id: string;
  profileId: string;
  name: string;
  session: string;
  engine: ColabEngine;
  model: string;
  models?: string[];
  hardware: string;
  remotePort: number;
  localPort: number;
  contextWindow?: number;
  baseUrl: string;
  tunnelState: TunnelState;
  lastProbeAt: string | null;
  latencyMs: number | null;
  lastError: string | null;
  createdAt: string;
};

export type ColabPreset = {
  id: string;
  title: string;
  titleEn?: string;
  subtitle: string;
  subtitleEn?: string;
  engine: ColabEngine;
  model: string;
  gpu: string;
  highMem?: boolean;
  remotePort: number;
  contextWindow?: number | null;
  badge?: string | null;
  badgeEn?: string | null;
  /** Where this preset ranks on its Colab shape, and why. */
  pick?: ColabModelPick;
};

/** A Colab GPU shape the picks are ranked for. */
export type ColabShape = {
  id: string;
  gpu: string;
  highMem: boolean;
  label: string;
  labelEn: string;
  vramGiB: number;
  ramGiB: number;
  ramAssumed: boolean;
};

export type ColabRetentionBasis = "measured" | "vendor_estimate" | "estimate" | "unknown";

/** One ranked model on one shape: quality = capability × retention, then placement and context factors. */
export type ColabModelPick = {
  id: string;
  shape: string;
  engine: ColabEngine;
  model: string;
  contextWindow: number;
  placement: "resident" | "hybrid";
  spillGiB: number;
  kv: string | null;
  vramNeedGiB: number;
  downloadBytes: number;
  verified: boolean;
  verifiedNote: string | null;
  verifiedNoteEn: string | null;
  notes: { code: string; params?: Record<string, string | number> }[];
  rankScore: number;
  rank: number;
  quality: {
    model: string | null;
    capability: number | null;
    capabilityBasis: string | null;
    retention: number | null;
    retentionBasis: ColabRetentionBasis | string;
    retentionLabel: string | null;
    score: number | null;
    codingDrop: number | null;
    sources: { title: string; url: string }[];
  };
  factors: { placement: number; context: number };
};

export type ColabPicksMeta = {
  generatedAt: string;
  qualityCheckedAt: string;
  qualityScale: { label: string; url: string };
  method: string;
};

export type ColabJob = {
  id: string;
  session?: string | null;
  engine: ColabEngine;
  model: string;
  gpu?: string | null;
  tpu?: string | null;
  step: DeployStep | string;
  failedStep?: DeployStep | string;
  message?: string | null;
  status: "running" | "done" | "error";
  deploymentId?: string | null;
  error?: string | null;
  startedAt: string;
  updatedAt: string;
};

export type ColabStatus = {
  local: ColabLocalTools;
  accelerators: ColabAccelerators;
  settings: ColabSettings;
  auth: ColabAuthStatus;
  usage: ColabUsage | null;
  sessions: ColabSession[];
  deployments: ColabDeployment[];
  presets: ColabPreset[];
  /** Shapes the presets are ranked for (absent from an older backend). */
  shapes?: ColabShape[];
  picksMeta?: ColabPicksMeta;
  jobs: ColabJob[];
};

export type DeployRequest = {
  presetId?: string;
  session?: string;
  createSession?: boolean;
  gpu?: string | null;
  tpu?: string | null;
  highMem?: boolean;
  engine: ColabEngine;
  model: string;
  name?: string;
  remotePort?: number;
  localPort?: number;
  contextWindow?: number;
};

export type CreateSessionRequest = {
  name?: string;
  gpu?: string;
  tpu?: string;
  highMem?: boolean;
};

export type AuthStartResponse = {
  ok?: boolean;
  authenticated?: boolean;
  alreadyAuthenticated?: boolean;
  url?: string | null;
  authUrl?: string | null;
  pending?: boolean | ColabAuthPendingInfo | null;
  auth?: ColabAuthStatus;
};

export type DeployResponse = {
  ok: boolean;
  job: ColabJob;
};

export type DeploymentActionResponse = {
  ok?: boolean;
  deployment?: ColabDeployment;
  latencyMs?: number | null;
  error?: string | null;
};

export function extractAuthUrl(source: {
  url?: string | null;
  authUrl?: string | null;
  pending?: boolean | ColabAuthPendingInfo | null;
} | null | undefined): string | null {
  if (!source) return null;
  if (typeof source.url === "string" && source.url) return source.url;
  if (typeof source.authUrl === "string" && source.authUrl) return source.authUrl;
  if (source.pending && typeof source.pending === "object") {
    if (typeof source.pending.url === "string" && source.pending.url) return source.pending.url;
    if (typeof source.pending.authUrl === "string" && source.pending.authUrl) return source.pending.authUrl;
  }
  return null;
}

export function isAuthPending(auth: ColabAuthStatus | null | undefined): boolean {
  if (!auth || auth.authenticated || !auth.pending) return false;
  if (typeof auth.pending === "object" && auth.pending.state) {
    return (
      auth.pending.state === "starting" ||
      auth.pending.state === "awaiting_code" ||
      auth.pending.state === "submitting"
    );
  }
  return true;
}

export const getColabStatus = (signal?: Signal) => get<ColabStatus>(`${BASE}/status`, signal);

export const saveColabSettings = (
  body: { oauthClientId?: string | null; oauthClientSecret?: string | null },
  signal?: Signal,
) => post<{ ok?: boolean; settings?: ColabSettings }>(`${BASE}/settings`, body, signal);

export const startColabAuth = (method: AuthMethod, signal?: Signal) =>
  post<AuthStartResponse>(`${BASE}/auth/start`, { method }, signal);

export const submitColabAuth = (redirectUrl: string, id?: string, signal?: Signal) =>
  post<{ ok?: boolean; auth?: ColabAuthStatus }>(`${BASE}/auth/submit`, id ? { redirectUrl, id } : { redirectUrl }, signal);

export const cancelColabAuth = (signal?: Signal) =>
  post<{ ok?: boolean }>(`${BASE}/auth/cancel`, {}, signal);

export const logoutColab = (signal?: Signal) =>
  post<{ ok?: boolean }>(`${BASE}/logout`, {}, signal);

export const listColabSessions = (signal?: Signal) =>
  get<{ sessions: ColabSession[] }>(`${BASE}/sessions`, signal);

export const createColabSession = (body: CreateSessionRequest, signal?: Signal) =>
  post<{ ok?: boolean; session?: ColabSession }>(`${BASE}/sessions`, body, signal);

export const stopColabSession = (name: string, signal?: Signal) =>
  del<{ ok?: boolean }>(`${BASE}/sessions/${encodeURIComponent(name)}`, signal);

export const deployColabModel = (body: DeployRequest, signal?: Signal) =>
  post<DeployResponse>(`${BASE}/deploy`, body, signal);

export const getColabJob = (id: string, signal?: Signal) =>
  get<{ job: ColabJob }>(`${BASE}/jobs/${encodeURIComponent(id)}`, signal);

export const reconnectColabDeployment = (id: string, signal?: Signal) =>
  post<DeploymentActionResponse>(`${BASE}/deployments/${encodeURIComponent(id)}/reconnect`, { force: true }, signal);

export const probeColabDeployment = (id: string, signal?: Signal) =>
  post<DeploymentActionResponse>(`${BASE}/deployments/${encodeURIComponent(id)}/probe`, {}, signal);

export const deleteColabDeployment = (id: string, stopSession: boolean, signal?: Signal) => {
  const query = stopSession ? "?stopSession=1" : "";
  return del<{ ok?: boolean }>(`${BASE}/deployments/${encodeURIComponent(id)}${query}`, signal);
};
