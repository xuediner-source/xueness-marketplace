/**
 * Composer-facing provider adapter and `ExternalProfiles` view for Colab deployments.
 *
 * Every profile ID carries the `colab.` prefix (`colab.<deploymentId>`), matching
 * `ProfileStore`'s `/^[A-Za-z0-9._-]{1,64}$/` rule. Returns empty/null immediately
 * whenever the plugin is disabled or uninstalled, and ensures the SSH loopback tunnel
 * is connected before forwarding chat completions to `OpenAICompatible`.
 */
import { PyValueError } from "@xueness/contracts";
import { OpenAICompatible, REASONING_EFFORTS, type ChatProvider, type ProviderCallOptions, type StreamObservers } from "@xueness/providers";
import type { ColabStore } from "./store.ts";
import type { ColabEngine, DeploymentRecord, Dict } from "./types.ts";

export const PROFILE_PREFIX = "colab.";
export const SUPPLIER_ID = "colab";
export const ADAPTER_OUTPUT_CAP = 32_768;
/** The lightweight runtime profile needs at least this window (the host's `MIN_CONTEXT_WINDOW`). */
export const LIGHTWEIGHT_MIN_CONTEXT = 16_384;
/** Lightweight output reserve: room for a thinking model's reasoning, at most a quarter of the window. */
export const LIGHTWEIGHT_OUTPUT_CAP = 8_192;

export type ColabRuntimeProfile = "standard" | "lightweight";

/**
 * Runtime profiles a deployment offers. Every engine serves an OpenAI-compatible API on loopback through the
 * tunnel, so the lightweight profile works whenever the deployed window is large enough for it.
 */
export function runtimeProfilesFor(contextWindow: number): ColabRuntimeProfile[] {
  return contextWindow >= LIGHTWEIGHT_MIN_CONTEXT ? ["standard", "lightweight"] : ["standard"];
}

export interface ProfileSelection {
  model?: string | null;
  reasoningEffort?: string | null;
  runtimeProfile?: string | null;
}

/** Structurally identical to `ExternalProfiles` in `@xueness/plugin-providers`. */
export interface ColabProfiles {
  list(): Dict[];
  record(id: string): Dict | null;
  resolve(record: Dict, selection: ProfileSelection): ChatProvider;
  supplier(record: Dict): Dict | null;
}

export interface TunnelEndpoint {
  readonly baseUrl: string;
  readonly engine: ColabEngine;
}

export interface ColabTunnelAccess {
  /** Ensure plugin is enabled and the deployment's loopback SSH tunnel is open. */
  ensureTunnel(deploymentId: string): Promise<TunnelEndpoint>;
}

export function inferColabCapabilities(modelId: string): string[] {
  const lower = modelId.trim().toLowerCase();
  const caps: string[] = [];
  if (/(?:vl|vision|llava|pixtral|minicpm-v|internvl|qwen2(?:\.5)?-vl)/u.test(lower)) {
    caps.push("image");
  }
  return caps;
}

export function inferColabReasoningLevels(modelId: string): string[] {
  const lower = modelId.trim().toLowerCase();
  if (/(?:deepseek-r1|qwq|o1|o3|o4|reasoner)/u.test(lower)) {
    return ["low", "medium", "high"];
  }
  return [];
}

export class ColabProvider implements ChatProvider {
  readonly hostAdapter = true;
  readonly protocol = "openai";
  readonly model: string;
  readonly capabilities: ReadonlySet<string>;
  readonly runtimeProfile: ColabRuntimeProfile;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly toolCalling = "native";
  /** Lightweight runtime options; the host defaults apply (a deployment has no saved overrides). */
  readonly lightweightOptions: Dict = {};
  requestDeadline: number | null = null;

  private readonly deploymentId: string;
  private readonly access: ColabTunnelAccess;
  private readonly reasoningEffort: string | null;

  constructor(
    access: ColabTunnelAccess,
    deploymentId: string,
    model: string,
    contextWindow: number,
    reasoningEffort: string | null = null,
    capabilities: Iterable<string> = [],
    runtimeProfile: ColabRuntimeProfile = "standard",
  ) {
    this.access = access;
    this.deploymentId = deploymentId;
    this.model = model;
    this.contextWindow = contextWindow;
    this.runtimeProfile = runtimeProfile;
    this.maxOutputTokens = runtimeProfile === "lightweight"
      ? Math.min(LIGHTWEIGHT_OUTPUT_CAP, Math.floor(contextWindow / 4))
      : Math.min(ADAPTER_OUTPUT_CAP, Math.max(1024, Math.floor(contextWindow / 2)));
    this.reasoningEffort = reasoningEffort;
    this.capabilities = new Set(capabilities);
  }

  private async client(options: ProviderCallOptions = {}): Promise<OpenAICompatible> {
    const endpoint = await this.access.ensureTunnel(this.deploymentId);
    const effort = options.reasoningEffort !== undefined ? options.reasoningEffort : this.reasoningEffort;
    const shared = {
      base: endpoint.baseUrl,
      model: this.model,
      key: endpoint.engine === "ollama" ? "ollama" : "",
      allowLoopbackHttp: true,
      allowEmptyKey: true,
      toolCalling: "native",
      capabilities: this.capabilities,
      reasoningEffort: effort,
    };
    if (this.runtimeProfile === "lightweight") {
      const client = new OpenAICompatible({ ...shared, runtimeProfile: "lightweight", contextWindow: this.contextWindow,
        maxOutputTokens: this.maxOutputTokens, lightweightOptions: this.lightweightOptions });
      client.requestDeadline = this.requestDeadline;
      return client;
    }
    const defaultCap = this.maxOutputTokens < ADAPTER_OUTPUT_CAP ? this.maxOutputTokens : null;
    const capped = typeof options.maxOutputTokens === "number" && Number.isInteger(options.maxOutputTokens) && options.maxOutputTokens >= 128
      ? Math.min(options.maxOutputTokens, ADAPTER_OUTPUT_CAP)
      : defaultCap;
    const client = new OpenAICompatible({ ...shared, runtimeProfile: "standard", maxOutputTokens: capped });
    client.requestDeadline = this.requestDeadline;
    return client;
  }

  async complete(messages: Dict[], tools: Dict[], options: ProviderCallOptions = {}): Promise<Dict> {
    const callOptions = tools.length === 0 ? { ...options, omitEmptyTools: true } : options;
    return (await this.client(callOptions)).complete(messages, tools, callOptions);
  }

  async stream(messages: Dict[], tools: Dict[], observers: StreamObservers = {}, options: ProviderCallOptions = {}): Promise<Dict> {
    const callOptions = tools.length === 0 ? { ...options, omitEmptyTools: true } : options;
    return (await this.client(callOptions)).stream(messages, tools, observers, callOptions);
  }
}

function publicRecord(deployment: DeploymentRecord): Dict {
  const capabilities = inferColabCapabilities(deployment.model);
  const reasoningLevels = inferColabReasoningLevels(deployment.model);
  const maxOutputTokens = Math.min(ADAPTER_OUTPUT_CAP, Math.max(1024, Math.floor(deployment.contextWindow / 2)));
  return {
    id: deployment.profileId,
    name: `Colab · ${deployment.name}`,
    baseUrl: `http://127.0.0.1:${deployment.localPort}/v1`,
    model: deployment.model,
    source: "subscription",
    subscriptionId: SUPPLIER_ID,
    hasKey: true,
    allowLoopbackHttp: true,
    protocol: "openai",
    capabilities,
    reasoningLevels,
    runtimeProfile: "standard",
    runtimeProfiles: runtimeProfilesFor(deployment.contextWindow),
    contextWindow: deployment.contextWindow,
    maxOutputTokens,
    toolCalling: "native",
  };
}

export interface ColabProfilesOptions {
  store: ColabStore;
  available(): boolean;
  access: ColabTunnelAccess;
}

export function createColabProfiles(options: ColabProfilesOptions): ColabProfiles {
  const records = (): Dict[] => (options.available() ? options.store.listDeployments().map(publicRecord) : []);
  return {
    list: records,
    record: (id) => {
      if (!options.available() || !id.startsWith(PROFILE_PREFIX)) return null;
      return records().find((item) => item["id"] === id) ?? null;
    },
    resolve: (record, selection = {}) => {
      if (!options.available()) throw new PyValueError("colab plugin is disabled or unavailable");
      const profileId = typeof record["id"] === "string" ? record["id"] : "";
      const recordModel = typeof record["model"] === "string" ? record["model"] : "";
      const model = typeof selection.model === "string" && selection.model.trim() !== "" ? selection.model.trim() : recordModel;
      if (!profileId.startsWith(PROFILE_PREFIX) || model === "") throw new PyValueError("unknown colab model");
      const deploymentId = profileId.slice(PROFILE_PREFIX.length);
      const effort = selection.reasoningEffort ?? null;
      if (effort !== null && !REASONING_EFFORTS.has(effort)) throw new PyValueError("invalid reasoning effort");
      const contextWindow = typeof record["contextWindow"] === "number" && Number.isFinite(record["contextWindow"])
        ? record["contextWindow"]
        : 32_768;
      const profile = selection.runtimeProfile ?? "standard";
      if (profile !== "standard" && profile !== "lightweight") throw new PyValueError("runtimeProfile must be standard or lightweight");
      if (!runtimeProfilesFor(contextWindow).includes(profile)) {
        throw new PyValueError(`the lightweight runtime profile needs a Colab deployment with a context window of at least ${LIGHTWEIGHT_MIN_CONTEXT} tokens`);
      }
      const capabilities = Array.isArray(record["capabilities"])
        ? record["capabilities"].filter((item): item is string => typeof item === "string")
        : inferColabCapabilities(model);
      return new ColabProvider(options.access, deploymentId, model, contextWindow, effort, capabilities, profile);
    },
    supplier: (record) => record["subscriptionId"] === SUPPLIER_ID
      ? { supplierId: `subscription:${SUPPLIER_ID}`, supplierName: "Google Colab", supplierNameEn: "Google Colab" }
      : null,
  };
}
