/**
 * Google Colab service core: credentials, `/tun/m` runtime assignment, kernel execution, file transfer, loopback SSH
 * tunnels, async deployment jobs, provider profiles and the HTTP routes. Talks to Colab directly (no Colab CLI).
 *
 * One `ColabCore` exists per state directory (module-level map): `createColab` (panel, HTTP, model profiles) and
 * `createAgentTools` (the Agent tools) share it, so a runtime started or a model deployed by either shows in both.
 * `close()` removes it, cancels every auth/deploy job and kills every SSH tunnel and bridge.
 */
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { ColabAuth, type AuthEndpoints } from "./auth.ts";
import { ColabApi, resolveAssign, sleep, type ProxyPolicy } from "./colab-api.ts";
import { downloadFile, uploadFile, type TransferOptions } from "./contents.ts";
import { createColabHttp, type ColabService, type ColabSettingsPatch } from "./http.ts";
import { executeCode, KERNEL_PREPARE, MAX_TIMEOUT_SECONDS, shellToPython, splitShellExit, type ExecResult } from "./kernel.ts";
import { COLAB_PICKS_META, COLAB_SHAPES } from "./model-picks.ts";
import { createColabProfiles, type ColabTunnelAccess, type TunnelEndpoint } from "./provider.ts";
import { buildLauncherScript, findPreset, PRESETS, REMOTE_HF_TOKEN_PATH } from "./recipes.ts";
import { ColabStore } from "./store.ts";
import {
  allocateLoopbackPort, ColabTunnelManager, discoverSshBinary, discoverSshKeygenBinary, isLoopbackPortAvailable,
  type ProbeResult, type RuntimeResolver,
} from "./tunnel.ts";
import {
  COLAB_GPUS, COLAB_TPUS, ColabError, defaultRemotePort, HIGH_MEM_UNSUPPORTED, makeDeploymentId, redactSecrets, validateContextWindow,
  validatePort, validateRemotePort,
  type ColabAuthStatus, type ColabJob, type ColabRuntimeConn, type ColabSessionInfo, type ColabSettingsView, type ColabUsage,
  type CreateSessionInput, type DeployInput, type DeployStep, type DeploymentRecord, type DeploymentView,
} from "./types.ts";

const MAX_RETAINED_JOBS = 20;
const PROBE_RETRIES = 6;
const PROBE_RETRY_DELAY_MS = 2_000;
const PROXY_TOKEN_MARGIN_MS = 5 * 60_000;
const VANISHED_CONFIRM_MS = 60_000;

export interface ColabOptions {
  stateDir: string;
  enabled(): boolean;
  installed?(): boolean;
  env?: NodeJS.ProcessEnv;
}

/** Endpoint overrides for tests (fakes on loopback); the host never sets these. Used when the core is created. */
export interface ColabCoreDeps {
  authEndpoints?: Partial<AuthEndpoints>;
  colabOrigin?: string;
  proxyPolicy?: ProxyPolicy;
  retryDelaysMs?: readonly number[];
  /** How long a deployment's runtime must stay missing from the assignments before the deployment is removed. */
  vanishedConfirmMs?: number;
  now?: () => number;
}

interface DeployPlan {
  /** An existing runtime endpoint to reuse, or null to assign a new one. */
  session: string | null;
  createSession: boolean;
  gpu: DeployInput["gpu"];
  tpu: DeployInput["tpu"];
  highMem: boolean;
  engine: DeploymentRecord["engine"];
  model: string;
  name: string;
  remotePort: number;
  preferredLocalPort?: number;
  contextWindow: number;
  hfToken?: string;
  serverArgs?: readonly string[];
}

interface TrackedJob {
  job: ColabJob;
  abort: AbortController;
  promise: Promise<void>;
}

function resolveDeployPlan(input: DeployInput): DeployPlan {
  const preset = input.presetId ? findPreset(input.presetId) : null;
  if (input.presetId && !preset) throw new ColabError(404, `未知的部署预设：${input.presetId}`, "unknown_preset");
  const engine = input.engine ?? preset?.engine;
  const model = input.model ?? preset?.model;
  if (!engine || !model) throw new ColabError(400, "请选择预设或指定推理引擎（engine）和模型（model）", "missing_deploy_spec");
  const gpu = input.gpu !== undefined ? input.gpu : (input.tpu ? null : preset?.gpu ?? "T4");
  const tpu = input.tpu ?? null;
  // A preset's server flags are tuned for its own model; they do not follow an overridden engine or model.
  const presetModel = preset !== null && engine === preset.engine && model === preset.model;
  return {
    session: input.session ?? null,
    createSession: input.createSession !== false,
    gpu, tpu,
    highMem: input.highMem ?? preset?.highMem ?? false,
    engine, model,
    name: input.name ?? preset?.title ?? `${model} (${engine})`,
    remotePort: validateRemotePort(input.remotePort ?? (presetModel ? preset.remotePort : defaultRemotePort(engine))),
    ...(input.localPort !== undefined ? { preferredLocalPort: input.localPort } : {}),
    contextWindow: validateContextWindow(input.contextWindow ?? preset?.contextWindow ?? 32_768),
    ...(input.hfToken !== undefined ? { hfToken: input.hfToken } : {}),
    ...(presetModel && preset.serverArgs ? { serverArgs: preset.serverArgs } : {}),
  };
}

const toSessionInfo = (conn: ColabRuntimeConn): ColabSessionInfo => ({
  name: conn.endpoint, endpoint: conn.endpoint, hardware: conn.accelerator === "NONE" ? "CPU" : conn.accelerator,
  shape: conn.shape, variant: conn.variant, status: "READY", url: null,
});

export interface RunRequest {
  language: "python" | "shell";
  code: string;
  timeoutSeconds?: number;
  signal?: AbortSignal;
}

export interface RunOutcome extends ExecResult {
  exitCode: number | null;
}

export class ColabCore {
  readonly store: ColabStore;
  readonly auth: ColabAuth;
  readonly api: ColabApi;
  readonly tunnel: ColabTunnelManager;
  private options: ColabOptions;
  private readonly env: NodeJS.ProcessEnv;
  private readonly jobs = new Map<string, TrackedJob>();
  private readonly reconnecting = new Map<string, Promise<DeploymentView>>();
  private readonly runtimeCache = new Map<string, ColabRuntimeConn>();
  private readonly kernels = new Map<string, string>();
  /** Deployment id → when its runtime was first missing from a complete assignments listing. */
  private readonly missingSince = new Map<string, number>();
  private readonly vanishedConfirmMs: number;
  private readonly now: () => number;
  private closed = false;
  readonly key: string;

  constructor(options: ColabOptions, key: string, deps: ColabCoreDeps = {}) {
    this.options = options;
    this.key = key;
    this.vanishedConfirmMs = deps.vanishedConfirmMs ?? VANISHED_CONFIRM_MS;
    this.now = deps.now ?? Date.now;
    this.env = options.env ?? process.env;
    this.store = new ColabStore(options.stateDir);
    this.auth = new ColabAuth({ store: this.store, env: this.env, ...(deps.authEndpoints ? { endpoints: deps.authEndpoints } : {}) });
    this.api = new ColabApi({
      getToken: async (signal) => (await this.auth.getAccessToken(signal)).token,
      ...(deps.colabOrigin ? { origin: deps.colabOrigin } : {}),
      ...(deps.proxyPolicy ? { proxyPolicy: deps.proxyPolicy } : {}),
      ...(deps.retryDelaysMs ? { retryDelaysMs: deps.retryDelaysMs } : {}),
    });
    const resolver: RuntimeResolver = { resolve: (endpoint, signal) => this.getRuntime(endpoint, signal) };
    this.tunnel = new ColabTunnelManager(this.store, resolver, this.env);
  }

  updateOptions(options: ColabOptions): void { this.options = options; }

  readonly available = (): boolean => !this.closed && this.options.enabled() && (this.options.installed?.() ?? true);

  requireAvailable(): void {
    if (!this.available()) throw new ColabError(403, "Google Colab 插件已停用", "plugin_disabled");
  }

  // ---- runtimes ---------------------------------------------------------------------------------------------

  private remember(list: ColabRuntimeConn[]): void {
    this.runtimeCache.clear();
    for (const conn of list) this.runtimeCache.set(conn.endpoint, conn);
    for (const id of [...this.kernels.keys()]) if (!this.runtimeCache.has(id)) this.kernels.delete(id);
  }

  async listRuntimeConns(signal?: AbortSignal): Promise<ColabRuntimeConn[]> {
    this.requireAvailable();
    const { conns, endpoints } = await this.api.listAssignments(signal);
    this.remember(conns);
    if (endpoints !== null) this.pruneVanishedDeployments(new Set(endpoints));
    return conns;
  }

  /**
   * When Colab releases a runtime by itself (idle timeout, out of compute units), the runtime's deployments go with it.
   * A deployment is removed once its runtime has been missing from complete listings for at least `vanishedConfirmMs`
   * (two listings that far apart), so one odd answer never drops a live deployment. Returns the removed ids.
   */
  private pruneVanishedDeployments(assigned: ReadonlySet<string>): string[] {
    const now = this.now();
    const removed: string[] = [];
    const known = new Set<string>();
    for (const record of this.store.listDeployments()) {
      known.add(record.id);
      if (assigned.has(record.session)) { this.missingSince.delete(record.id); continue; }
      const since = this.missingSince.get(record.id);
      if (since === undefined) this.missingSince.set(record.id, now);
      else if (now - since >= this.vanishedConfirmMs) removed.push(record.id);
    }
    for (const id of [...this.missingSince.keys()]) if (!known.has(id)) this.missingSince.delete(id);
    for (const id of removed) {
      this.missingSince.delete(id);
      this.store.removeDeployment(id);
      void this.tunnel.closeOne(id).catch(() => undefined);
    }
    return removed;
  }

  async listRuntimes(signal?: AbortSignal): Promise<ColabSessionInfo[]> {
    return (await this.listRuntimeConns(signal)).map(toSessionInfo);
  }

  /** Proxy credentials of a runtime; the list is re-read when the cached proxy token is about to expire. */
  async getRuntime(endpoint: string, signal?: AbortSignal): Promise<ColabRuntimeConn> {
    const cached = this.runtimeCache.get(endpoint);
    if (cached && cached.expiresAt - PROXY_TOKEN_MARGIN_MS > Date.now()) return cached;
    const found = (await this.listRuntimeConns(signal)).find((item) => item.endpoint === endpoint);
    if (!found) throw new ColabError(404, `Colab 运行时 ${endpoint} 已不存在或已释放，请重新创建`, "session_not_found");
    return found;
  }

  /** The runtime a tool means: the named one, or the only assigned one. */
  async pickRuntime(endpoint: string | undefined, signal?: AbortSignal): Promise<ColabRuntimeConn> {
    if (endpoint) return this.getRuntime(endpoint, signal);
    const all = await this.listRuntimeConns(signal);
    if (all.length === 1) return all[0]!;
    if (all.length === 0) throw new ColabError(404, "当前没有 Colab 运行时，请先创建一个（colab_runtime_start）", "no_runtime");
    throw new ColabError(400, `有多个 Colab 运行时（${all.map((item) => item.endpoint).join(", ")}），请用 runtime 参数指定其一`, "ambiguous_runtime");
  }

  async createRuntime(input: { accelerator?: string | null; highMem?: boolean }, signal?: AbortSignal): Promise<ColabRuntimeConn> {
    this.requireAvailable();
    const conn = await this.api.assign(resolveAssign(input.accelerator ?? null, input.highMem === true), signal);
    this.runtimeCache.set(conn.endpoint, conn);
    return conn;
  }

  /**
   * Release a runtime. Its model deployments cannot outlive it: their tunnels close, and once Colab has released
   * the runtime their records (and the model profiles they publish) are removed. Returns the removed deployment ids.
   */
  async stopRuntime(endpoint: string, signal?: AbortSignal): Promise<string[]> {
    this.requireAvailable();
    await this.tunnel.closeBySession(endpoint);
    await this.api.unassign(endpoint, signal);
    this.runtimeCache.delete(endpoint);
    this.kernels.delete(endpoint);
    return this.store.removeDeploymentsOfSession(endpoint).map((item) => item.id);
  }

  // ---- running code and moving files ------------------------------------------------------------------------

  async run(endpoint: string, request: RunRequest): Promise<RunOutcome> {
    const conn = await this.getRuntime(endpoint, request.signal);
    const code = request.language === "shell" ? shellToPython(request.code) : request.code;
    try {
      const result = await executeCode(conn, code, {
        kernelId: this.kernels.get(endpoint) ?? null,
        prepare: KERNEL_PREPARE,
        ...(request.timeoutSeconds !== undefined ? { timeoutSeconds: request.timeoutSeconds } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      });
      this.kernels.set(endpoint, result.kernelId);
      if (request.language !== "shell") return { ...result, exitCode: null };
      const split = splitShellExit(result.text);
      return { ...result, text: split.text, exitCode: split.exitCode };
    } catch (error) {
      if (error instanceof ColabError && error.code === "runtime_gone") this.runtimeCache.delete(endpoint);
      throw error;
    }
  }

  async upload(endpoint: string, localPath: string, remotePath: string, options: TransferOptions = {}): Promise<{ bytes: number; chunks: number }> {
    return uploadFile(await this.getRuntime(endpoint, options.signal), localPath, remotePath, options);
  }

  async download(endpoint: string, remotePath: string, options: TransferOptions = {}): Promise<Buffer> {
    return downloadFile(await this.getRuntime(endpoint, options.signal), remotePath, options);
  }

  // ---- deployments ------------------------------------------------------------------------------------------

  readonly toDeploymentView = (record: DeploymentRecord): DeploymentView => {
    const t = this.tunnel.status(record.id);
    return { ...record, baseUrl: `http://127.0.0.1:${record.localPort}/v1`, tunnelState: t.state, lastError: t.lastError ?? record.lastError };
  };

  listDeploymentViews(): DeploymentView[] { return this.store.listDeployments().map(this.toDeploymentView); }

  listJobs(): ColabJob[] {
    return [...this.jobs.values()].map((entry) => ({ ...entry.job })).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  private pruneJobs(): void {
    const ordered = [...this.jobs.values()].sort((a, b) => b.job.startedAt.localeCompare(a.job.startedAt));
    for (const stale of ordered.slice(MAX_RETAINED_JOBS)) if (stale.job.status !== "running") this.jobs.delete(stale.job.id);
  }

  private async pickPort(preferred?: number): Promise<number> {
    if (preferred !== undefined) {
      const valid = validatePort(preferred, "localPort");
      if (await isLoopbackPortAvailable(valid)) return valid;
    }
    return allocateLoopbackPort();
  }

  private async probeWithRetries(port: number, signal?: AbortSignal): Promise<ProbeResult> {
    let last: ProbeResult = { ok: false, models: [], latencyMs: null, error: "未收到 /v1/models 响应" };
    for (let attempt = 0; attempt < PROBE_RETRIES; attempt += 1) {
      if (signal?.aborted) throw new ColabError(499, "探测已取消", "cancelled");
      last = await this.tunnel.probe(port);
      if (last.ok) return last;
      if (attempt + 1 < PROBE_RETRIES) await sleep(PROBE_RETRY_DELAY_MS, signal).catch(() => undefined);
    }
    return last;
  }

  private async reconnectInternal(id: string, force: boolean): Promise<DeploymentView> {
    this.requireAvailable();
    const record = this.store.getDeployment(id);
    if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
    const live = (await this.listRuntimes()).find((item) => item.name === record.session);
    if (!live) {
      const msg = `Colab 运行时 ${record.session} 已不存在或已释放，请重新部署`;
      this.store.upsertDeployment({ ...record, lastError: msg });
      throw new ColabError(404, msg, "session_not_found");
    }
    await this.tunnel.closeOne(record.id);
    const localPort = await this.pickPort(record.localPort);
    await this.tunnel.open({ deploymentId: record.id, session: record.session, remotePort: record.remotePort, localPort, force });
    const probe = await this.probeWithRetries(localPort);
    const saved = this.store.upsertDeployment({
      ...record,
      hardware: live.hardware || record.hardware,
      localPort,
      models: probe.models.length > 0 ? probe.models : record.models,
      lastProbeAt: new Date().toISOString(),
      latencyMs: probe.latencyMs,
      lastError: probe.ok ? null : probe.error,
    });
    return this.toDeploymentView(saved);
  }

  reconnectShared(id: string, force: boolean): Promise<DeploymentView> {
    const existing = this.reconnecting.get(id);
    if (existing) return existing;
    const promise = this.reconnectInternal(id, force).finally(() => { this.reconnecting.delete(id); });
    this.reconnecting.set(id, promise);
    return promise;
  }

  readonly tunnelAccess: ColabTunnelAccess = {
    ensureTunnel: async (deploymentId: string): Promise<TunnelEndpoint> => {
      this.requireAvailable();
      const record = this.store.getDeployment(deploymentId);
      if (!record) throw new ColabError(404, `找不到 Colab 模型部署：${deploymentId}`, "deployment_not_found");
      if (this.tunnel.status(record.id).state === "connected") {
        return { baseUrl: `http://127.0.0.1:${record.localPort}/v1`, engine: record.engine };
      }
      const view = await this.reconnectShared(record.id, false);
      return { baseUrl: view.baseUrl, engine: view.engine };
    },
  };

  /** Run the launcher script on the runtime; a kernel-side error fails the deployment with the script's last words. */
  private async execLauncher(endpoint: string, script: string, timeoutSeconds: number, signal: AbortSignal | undefined): Promise<void> {
    const result = await this.run(endpoint, { language: "python", code: script, timeoutSeconds, ...(signal ? { signal } : {}) });
    if (result.status === "ok") return;
    const tail = redactSecrets(result.text.trim().split(/\r?\n/u).slice(-12).join("\n")).slice(-600);
    throw new ColabError(502, result.timedOut ? "在运行时上部署模型超时" : `在运行时上部署模型失败：${tail || result.errorName || "未知错误"}`, "deploy_script_failed");
  }

  private async runDeployJob(tracked: TrackedJob, plan: DeployPlan): Promise<void> {
    const signal = tracked.abort.signal;
    const setStep = (step: DeployStep, message: string): void => {
      tracked.job.step = step; tracked.job.message = message; tracked.job.updatedAt = new Date().toISOString();
    };
    let deploymentId = "";
    let openedTunnel = false;
    try {
      setStep("creating_runtime", "正在检查本机 SSH 并准备 Colab 运行时...");
      this.tunnel.requireSshBinary();
      await this.tunnel.ensureSshKey(signal);
      let live = plan.session ? (await this.listRuntimeConns(signal)).find((item) => item.endpoint === plan.session) : undefined;
      if (!live) {
        if (plan.session && !plan.createSession) throw new ColabError(404, `未找到运行中的 Colab 运行时 ${plan.session}`, "session_not_found");
        if (!plan.createSession) throw new ColabError(400, "未指定运行时，且不允许创建新的运行时", "missing_runtime");
        setStep("creating_runtime", `正在申请 Colab ${plan.gpu ?? plan.tpu ?? "CPU"} 运行时...`);
        live = await this.createRuntime({ accelerator: plan.gpu ?? plan.tpu ?? null, highMem: plan.highMem }, signal);
      }
      const endpoint = live.endpoint;
      tracked.job.session = endpoint;
      deploymentId = makeDeploymentId(endpoint, plan.engine, plan.model);
      // A Colab runtime accepts one SSH connection at a time (checked on a real runtime: a second one is reset during
      // key exchange), and every deployment keeps its tunnel open. So one deployment per runtime; refuse before
      // anything is installed. A redeploy of the same model first releases its own old tunnel.
      const others = this.store.listDeployments().filter((item) => item.session === endpoint && item.id !== deploymentId);
      if (others.length > 0) {
        throw new ColabError(409, `运行时 ${endpoint} 上已有模型部署 ${others.map((item) => item.id).join(", ")}。Colab 每个运行时同时只允许一条 SSH 连接，请先移除该部署，或在新的运行时上部署`, "runtime_busy");
      }
      await this.tunnel.closeBySession(endpoint);

      setStep("deploying_server", `正在 Colab 内部署 ${plan.engine}（${plan.model}）...`);
      let hasRemoteToken = false;
      if (plan.hfToken) {
        await this.tunnel.writeRemoteSecretFile(endpoint, REMOTE_HF_TOKEN_PATH, plan.hfToken, signal);
        hasRemoteToken = true;
      }
      const script = buildLauncherScript({
        engine: plan.engine, model: plan.model, remotePort: plan.remotePort,
        contextWindow: plan.contextWindow, gpu: plan.gpu ?? null, hasRemoteHfTokenFile: hasRemoteToken,
        ...(plan.serverArgs ? { serverArgs: plan.serverArgs } : {}),
      });
      // Strata's first launch downloads its engine and a 24-51 GB model; the others fetch less.
      await this.execLauncher(endpoint, script, plan.engine === "strata" ? MAX_TIMEOUT_SECONDS : 900, signal);

      setStep("opening_tunnel", `正在建立本机回环 SSH 隧道（远端 127.0.0.1:${plan.remotePort}）...`);
      const localPort = await this.pickPort(plan.preferredLocalPort);
      await this.tunnel.open({ deploymentId, session: endpoint, remotePort: plan.remotePort, localPort, signal });
      openedTunnel = true;

      setStep("probing_models", `正在探测 http://127.0.0.1:${localPort}/v1/models...`);
      const probe = await this.probeWithRetries(localPort, signal);
      if (!probe.ok) throw new ColabError(502, `隧道已建立但 /v1/models 探测失败：${probe.error ?? "未知错误"}`, "probe_failed");
      const models = probe.models.length > 0 ? probe.models : [plan.model];
      const now = new Date().toISOString();
      const record: DeploymentRecord = {
        id: deploymentId, profileId: `colab.${deploymentId}`, name: plan.name, session: endpoint,
        engine: plan.engine, model: models.includes(plan.model) ? plan.model : (models[0] ?? plan.model),
        models, hardware: live.accelerator === "NONE" ? "CPU" : live.accelerator || plan.gpu || plan.tpu || "GPU",
        remotePort: plan.remotePort, localPort, contextWindow: plan.contextWindow,
        lastProbeAt: now, latencyMs: probe.latencyMs, lastError: null, createdAt: now,
      };
      this.store.upsertDeployment(record);
      tracked.job.step = "ready";
      tracked.job.status = "done";
      tracked.job.deploymentId = record.id;
      tracked.job.message = `已就绪，可通过 127.0.0.1:${localPort}/v1 在对话中使用`;
      tracked.job.updatedAt = new Date().toISOString();
    } catch (error) {
      if (openedTunnel) await this.tunnel.closeOne(deploymentId).catch(() => undefined);
      const message = redactSecrets(error instanceof Error ? error.message : String(error));
      if (tracked.job.step !== "error") tracked.job.failedStep = tracked.job.step;
      tracked.job.step = "error"; tracked.job.status = "error"; tracked.job.error = message; tracked.job.message = message;
      tracked.job.updatedAt = new Date().toISOString();
    } finally {
      this.pruneJobs();
    }
  }

  /** Start an async deployment job after the cheap up-front checks (plugin on, signed in). */
  async startDeploy(input: DeployInput): Promise<ColabJob> {
    this.requireAvailable();
    await this.auth.getAccessToken();
    const plan = resolveDeployPlan(input);
    const now = new Date().toISOString();
    const job: ColabJob = {
      id: randomBytes(8).toString("hex"), session: plan.session ?? "", engine: plan.engine, model: plan.model,
      gpu: plan.gpu ?? plan.tpu ?? null, step: "creating_runtime", message: "正在初始化部署任务...",
      status: "running", startedAt: now, updatedAt: now,
    };
    const tracked: TrackedJob = { job, abort: new AbortController(), promise: Promise.resolve() };
    this.jobs.set(job.id, tracked);
    tracked.promise = this.runDeployJob(tracked, plan);
    return { ...job };
  }

  getJob(id: string): ColabJob {
    const entry = this.jobs.get(id);
    if (!entry) throw new ColabError(404, `找不到部署任务：${id}`, "job_not_found");
    return { ...entry.job };
  }

  /** Wait for a job to leave `running`; resolves with its latest state also when the wait times out. */
  async waitForJob(id: string, timeoutMs: number, signal?: AbortSignal): Promise<ColabJob> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = this.getJob(id);
      if (job.status !== "running" || Date.now() >= deadline) return job;
      await sleep(2000, signal);
    }
  }

  async deleteDeployment(id: string, stopRuntime: boolean): Promise<{ ok: true; id: string; stoppedSession: boolean }> {
    const record = this.store.getDeployment(id);
    if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
    await this.tunnel.closeOne(record.id);
    this.store.removeDeployment(record.id);
    let stoppedSession = false;
    if (stopRuntime && !this.store.listDeployments().some((item) => item.session === record.session)) {
      await this.stopRuntime(record.session);
      stoppedSession = true;
    }
    return { ok: true, id: record.id, stoppedSession };
  }

  // ---- panel / HTTP -----------------------------------------------------------------------------------------

  settingsView(): ColabSettingsView {
    const settings = this.store.readSettings();
    return { oauthClientId: settings.oauthClientId, oauthClientSecretSet: settings.oauthClientSecret !== null };
  }

  localTools(): { sshAvailable: boolean; sshKeygenAvailable: boolean } {
    return { sshAvailable: discoverSshBinary(this.env) !== null, sshKeygenAvailable: discoverSshKeygenBinary(this.env) !== null };
  }

  httpService(): ColabService {
    return {
      status: async () => {
        const auth: ColabAuthStatus = await this.auth.status();
        let usage: ColabUsage | null = null;
        let sessions: ColabSessionInfo[] = [];
        if (auth.authenticated) {
          [sessions, usage] = await Promise.all([this.listRuntimes().catch(() => [] as ColabSessionInfo[]), this.api.ccuInfo().catch(() => null)]);
        }
        return {
          local: this.localTools(), settings: this.settingsView(), auth, usage, sessions,
          deployments: this.listDeploymentViews(), presets: [...PRESETS], shapes: [...COLAB_SHAPES], picksMeta: COLAB_PICKS_META, jobs: this.listJobs(),
          accelerators: { gpu: [...COLAB_GPUS], tpu: [...COLAB_TPUS], noHighMemory: HIGH_MEM_UNSUPPORTED.map((item) => item.toLowerCase()) },
        };
      },

      updateSettings: async (patch: ColabSettingsPatch) => {
        const current = this.store.readSettings();
        this.store.writeSettings({
          ...current,
          oauthClientId: patch.oauthClientId === undefined ? current.oauthClientId : patch.oauthClientId,
          oauthClientSecret: patch.oauthClientSecret === undefined ? current.oauthClientSecret : patch.oauthClientSecret,
        });
        return { ok: true, settings: this.settingsView() };
      },

      authStart: async (method) => {
        if (method === "adc") return { ok: true, auth: await this.auth.activateAdc() };
        const started = await this.auth.startOAuth();
        return { ok: true, pending: started.pending, auth: await this.auth.status() };
      },
      authSubmit: async (redirectUrl: string, id?: string) => {
        await this.auth.submitRedirect(redirectUrl, id);
        return { ok: true, auth: await this.auth.status() };
      },
      authCancel: async () => { this.auth.cancel(); return { ok: true, auth: await this.auth.status() }; },
      logout: async () => {
        await this.auth.logout();
        return { ok: true, auth: await this.auth.status() };
      },

      sessions: async () => ({ sessions: await this.listRuntimes() }),
      createSession: async (input: CreateSessionInput) => {
        const conn = await this.createRuntime({ accelerator: input.gpu ?? input.tpu ?? null, highMem: input.highMem === true });
        return { ok: true, session: toSessionInfo(conn), sessions: await this.listRuntimes() };
      },
      stopSession: async (name: string) => ({ ok: true, stopped: name, removedDeployments: await this.stopRuntime(name) }),

      presets: async () => ({ presets: [...PRESETS], shapes: [...COLAB_SHAPES], picksMeta: COLAB_PICKS_META }),
      deploy: async (input: DeployInput) => ({ ok: true, job: await this.startDeploy(input) }),
      job: async (id: string) => ({ job: this.getJob(id) }),
      reconnectDeployment: async (id: string, force: boolean) => ({ ok: true, deployment: await this.reconnectShared(id, force) }),

      probeDeployment: async (id: string) => {
        const record = this.store.getDeployment(id);
        if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
        const result = await this.tunnel.probe(record.localPort);
        const models = result.models.length > 0 ? result.models : record.models;
        const saved = this.store.upsertDeployment({
          ...record, models, lastProbeAt: new Date().toISOString(), latencyMs: result.latencyMs, lastError: result.ok ? null : result.error,
        });
        return { ok: result.ok, deployment: this.toDeploymentView(saved), models, latencyMs: result.latencyMs, error: result.error };
      },

      deleteDeployment: async (id: string, stopRuntime: boolean) => this.deleteDeployment(id, stopRuntime),
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (SHARED.get(this.key) === this) SHARED.delete(this.key);
    this.auth.close();
    for (const tracked of this.jobs.values()) if (tracked.job.status === "running") tracked.abort.abort();
    await this.tunnel.closeAll();
  }
}

/** One core per state directory, created by whichever of `createColab` / `createAgentTools` runs first. */
const SHARED = new Map<string, ColabCore>();

export function acquireColabCore(options: ColabOptions, deps?: ColabCoreDeps): ColabCore {
  const key = process.platform === "win32" ? resolve(options.stateDir).toLowerCase() : resolve(options.stateDir);
  const existing = SHARED.get(key);
  if (existing) { existing.updateOptions(options); return existing; }
  const created = new ColabCore(options, key, deps);
  SHARED.set(key, created);
  return created;
}

export function createColab(options: ColabOptions) {
  const core = acquireColabCore(options);
  const profiles = createColabProfiles({ store: core.store, available: core.available, access: core.tunnelAccess });
  const http = createColabHttp({ enabled: core.available, service: core.httpService() });
  return { http, profiles, close: () => core.close() };
}
