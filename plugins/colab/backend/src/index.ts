/**
 * Google Colab marketplace plugin entry point.
 *
 * Exposes `createColab` (wired by Xueness's optional accounts slot: panel routes + model profiles),
 * `createAgentTools` (the Agent tools, sharing one service per state directory with `createColab`) and the
 * `colab` BundledPlugin metadata wrapper. Starts zero background processes until the user signs in and uses it.
 * Talks to Colab directly (no Colab CLI), through Colab's internal `/tun/m` API, which Google may change.
 */
import { definePlugin, type BundledPlugin } from "@xueness/kernel";
import manifest from "../manifest.json" with { type: "json" };

export { acquireColabCore, ColabCore, createColab, type ColabCoreDeps, type ColabOptions, type RunOutcome, type RunRequest } from "./api.ts";
export {
  ADC_SCOPES, adcCommand, adcFilePath, ColabAuth, COLAB_SCOPE, GOOGLE_ENDPOINTS, OAUTH_SCOPES, readAdcFile,
  type AuthEndpoints, type ColabAuthOptions,
} from "./auth.ts";
export {
  ACCELERATORS, ColabApi, CLIENT_AGENT, notebookHash, PROXY_HOST_PATTERN, resolveAssign, STRICT_PROXY_POLICY,
  type AssignRequest, type ColabApiOptions, type ProxyPolicy,
} from "./colab-api.ts";
export {
  downloadFile, MAX_DOWNLOAD_BYTES, MAX_UPLOAD_BYTES, normalizeRemotePath, UPLOAD_CHUNK_BYTES, uploadFile, type TransferOptions,
} from "./contents.ts";
export { COLAB_ROUTES, createColabHttp, ownsColabRoute, type ColabHttpOptions, type ColabService } from "./http.ts";
export {
  ensureKernel, executeCode, shellToPython, splitShellExit, type ExecOptions, type ExecResult, type ProxyTarget,
} from "./kernel.ts";
export {
  ADAPTER_OUTPUT_CAP, ColabProvider, createColabProfiles, inferColabCapabilities, inferColabReasoningLevels,
  PROFILE_PREFIX, SUPPLIER_ID, type ColabProfiles, type ColabTunnelAccess, type TunnelEndpoint,
} from "./provider.ts";
export { COLAB_PICKS, COLAB_PICKS_META, COLAB_SHAPES } from "./model-picks.ts";
export { buildLauncherScript, findPreset, PRESETS, REMOTE_HF_TOKEN_PATH, STRATA_BUILD, type LauncherParams } from "./recipes.ts";
export { ColabStore, type ColabPaths } from "./store.ts";
export { createAgentTools, signInHint, type OptionalAgentTool, type OptionalToolEnv } from "./tools.ts";
export {
  allocateLoopbackPort, ColabTunnelManager, discoverSshBinary, discoverSshKeygenBinary, isLoopbackPortAvailable, openSshBridge,
  posixQuote, type OpenTunnelOptions, type ProbeResult, type RuntimeResolver, type SshBridge, type SshBridgeOptions, type TunnelStatus,
} from "./tunnel.ts";
export {
  COLAB_ENGINES, COLAB_GPUS, COLAB_TPUS, ColabError, defaultRemotePort, HIGH_MEM_UNSUPPORTED, makeDeploymentId, redactSecrets,
  validateEngine, validateGpu, validateModelId, validatePort, validateSessionName, validateStopTarget, validateTpu,
  type AuthPendingState, type AuthPendingView, type ColabAuthSource, type ColabAuthStatus, type ColabEngine, type ColabGpu, type ColabJob,
  type ColabModelPick, type ColabPickQuality, type ColabPreset, type ColabRuntimeConn, type ColabShape, type ColabSessionInfo, type ColabSettings, type ColabTpu, type ColabUsage,
  type CreateSessionInput, type DeployInput, type DeployStep, type DeploymentRecord, type DeploymentView, type JobStatus, type TunnelState,
} from "./types.ts";
export { WsClient, type WsOptions } from "./ws.ts";

export const colab: BundledPlugin = { manifest, plugin: definePlugin({ name: "colab", apply() {} }) };
