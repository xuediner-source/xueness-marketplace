/**
 * Google Colab model deployment marketplace plugin entry point.
 *
 * Exposes `createColab` (wired by Xueness's optional accounts slot) and the
 * `colab` BundledPlugin metadata wrapper. Starts zero background processes
 * until the user deploys or connects a Colab model.
 */
import { definePlugin, type BundledPlugin } from "@xueness/kernel";
import manifest from "../manifest.json" with { type: "json" };

export { createColab, type ColabOptions } from "./api.ts";
export { ColabAuthManager } from "./auth.ts";
export {
  ColabCli, discoverColabBinary, discoverSshBinary, discoverSshKeygenBinary,
  parseSessionsOutput, parseUrlOutput, parseUsageOutput, parseVersionOutput, parseWhoamiOutput,
  validateCustomBinaryPath,
} from "./cli.ts";
export { COLAB_ROUTES, createColabHttp, ownsColabRoute, type ColabHttpOptions, type ColabService } from "./http.ts";
export {
  ADAPTER_OUTPUT_CAP, ColabProvider, createColabProfiles, inferColabCapabilities, inferColabReasoningLevels,
  PROFILE_PREFIX, SUPPLIER_ID, type ColabProfiles, type ColabTunnelAccess, type TunnelEndpoint,
} from "./provider.ts";
export { buildLauncherScript, findPreset, PRESETS, REMOTE_HF_TOKEN_PATH, type LauncherParams } from "./recipes.ts";
export { ColabStore, type ColabPaths, type StoredSessionMeta } from "./store.ts";
export {
  allocateLoopbackPort, ColabTunnelManager, isLoopbackPortAvailable, posixQuote,
  type OpenTunnelOptions, type ProbeResult, type TunnelStatus,
} from "./tunnel.ts";
export {
  COLAB_AUTH_MODES, COLAB_ENGINES, COLAB_GPUS, COLAB_TPUS, ColabError, INSTALL_COMMANDS, MIN_COLAB_VERSION,
  defaultRemotePort, isVersionAtLeast, makeDeploymentId, redactSecrets,
  validateAuthMode, validateEngine, validateGpu, validateModelId, validatePort, validateSessionName,
  validateStopTarget, validateTpu,
  type AuthPendingState, type AuthPendingView, type ColabAuthMode, type ColabAuthStatus, type ColabCliInfo,
  type ColabEngine, type ColabGpu, type ColabJob, type ColabPreset, type ColabSessionInfo, type ColabSettings,
  type ColabTpu, type ColabUsage, type CreateSessionInput, type DeployInput, type DeployStep,
  type DeploymentRecord, type DeploymentView, type JobStatus, type TunnelState,
} from "./types.ts";

export const colab: BundledPlugin = { manifest, plugin: definePlugin({ name: "colab", apply() {} }) };
