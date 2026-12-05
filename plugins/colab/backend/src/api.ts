/**
 * Top-level Google Colab service adapter: wires state store, Colab CLI runner,
 * interactive OAuth2 helper, loopback SSH tunnel manager, async deployment jobs,
 * provider profiles and HTTP routes.
 *
 * `close()` cancels every in-flight auth/deploy job and terminates every SSH tunnel
 * child tree via `killTree`.
 */
import { randomBytes } from "node:crypto";
import { ColabAuthManager } from "./auth.ts";
import { ColabCli, validateCustomBinaryPath } from "./cli.ts";
import { createColabHttp, type ColabService, type ColabSettingsPatch } from "./http.ts";
import { createColabProfiles, type ColabTunnelAccess, type TunnelEndpoint } from "./provider.ts";
import { buildLauncherScript, findPreset, PRESETS, REMOTE_HF_TOKEN_PATH } from "./recipes.ts";
import { ColabStore } from "./store.ts";
import { allocateLoopbackPort, ColabTunnelManager, isLoopbackPortAvailable, type ProbeResult } from "./tunnel.ts";
import {
  ColabError, defaultRemotePort, makeDeploymentId, redactSecrets, validatePort,
  type ColabAuthStatus, type ColabJob, type ColabSessionInfo, type ColabUsage,
  type CreateSessionInput, type DeployInput, type DeployStep, type DeploymentRecord,
  type DeploymentView,
} from "./types.ts";

const MAX_RETAINED_JOBS = 20;
const PROBE_RETRIES = 6;
const PROBE_RETRY_DELAY_MS = 2_000;

export interface ColabOptions {
  stateDir: string;
  enabled(): boolean;
  installed?(): boolean;
  env?: NodeJS.ProcessEnv;
}

interface DeployPlan {
  session: string;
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
}

interface TrackedJob {
  job: ColabJob;
  abort: AbortController;
  promise: Promise<void>;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = (): void => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function resolveDeployPlan(input: DeployInput): DeployPlan {
  const preset = input.presetId ? findPreset(input.presetId) : null;
  if (input.presetId && !preset) throw new ColabError(404, `未知的部署预设：${input.presetId}`, "unknown_preset");
  const engine = input.engine ?? preset?.engine;
  const model = input.model ?? preset?.model;
  if (!engine || !model) throw new ColabError(400, "请选择预设或指定推理引擎（engine）和模型（model）", "missing_deploy_spec");
  const gpu = input.gpu !== undefined ? input.gpu : (input.tpu ? null : preset?.gpu ?? "T4");
  const tpu = input.tpu ?? null;
  return {
    session: input.session ?? `colab-${engine}-${randomBytes(3).toString("hex")}`,
    createSession: input.createSession !== false,
    gpu, tpu,
    highMem: input.highMem ?? preset?.highMem ?? false,
    engine, model,
    name: input.name ?? preset?.title ?? `${model} (${engine})`,
    remotePort: input.remotePort ?? preset?.remotePort ?? defaultRemotePort(engine),
    ...(input.localPort !== undefined ? { preferredLocalPort: input.localPort } : {}),
    contextWindow: input.contextWindow ?? preset?.contextWindow ?? 32_768,
    ...(input.hfToken !== undefined ? { hfToken: input.hfToken } : {}),
  };
}

export function createColab(options: ColabOptions) {
  const env = options.env ?? process.env;
  const store = new ColabStore(options.stateDir);
  const cli = new ColabCli(store, env);
  const auth = new ColabAuthManager(store, cli, env);
  const tunnel = new ColabTunnelManager(store, cli, env);
  const jobs = new Map<string, TrackedJob>();
  const reconnecting = new Map<string, Promise<DeploymentView>>();
  let closed = false;

  const available = (): boolean => !closed && options.enabled() && (options.installed?.() ?? true);
  const requireAvailable = (): void => { if (!available()) throw new ColabError(403, "Google Colab 插件已停用", "plugin_disabled"); };

  const toDeploymentView = (record: DeploymentRecord): DeploymentView => {
    const t = tunnel.status(record.id);
    return { ...record, baseUrl: `http://127.0.0.1:${record.localPort}/v1`, tunnelState: t.state, lastError: t.lastError ?? record.lastError };
  };

  const listJobs = (): ColabJob[] =>
    [...jobs.values()].map((entry) => ({ ...entry.job })).sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  const pruneJobs = (): void => {
    const ordered = [...jobs.values()].sort((a, b) => b.job.startedAt.localeCompare(a.job.startedAt));
    for (const stale of ordered.slice(MAX_RETAINED_JOBS)) if (stale.job.status !== "running") jobs.delete(stale.job.id);
  };

  const readAuthStatus = async (): Promise<ColabAuthStatus> => {
    const pending = auth.pending();
    if (pending && (pending.state === "starting" || pending.state === "awaiting_code" || pending.state === "submitting")) {
      return { authenticated: false, provider: null, email: null, expiresIn: null, pending };
    }
    return { ...(await cli.whoami()), pending: auth.pending() };
  };

  const pickPort = async (preferred?: number): Promise<number> => {
    if (preferred !== undefined) {
      const valid = validatePort(preferred, "localPort");
      if (await isLoopbackPortAvailable(valid)) return valid;
    }
    return allocateLoopbackPort();
  };

  const probeWithRetries = async (port: number, signal?: AbortSignal): Promise<ProbeResult> => {
    let last: ProbeResult = { ok: false, models: [], latencyMs: null, error: "未收到 /v1/models 响应" };
    for (let attempt = 0; attempt < PROBE_RETRIES; attempt += 1) {
      if (signal?.aborted) throw new ColabError(499, "探测已取消", "cancelled");
      last = await tunnel.probe(port);
      if (last.ok) return last;
      if (attempt + 1 < PROBE_RETRIES) await sleep(PROBE_RETRY_DELAY_MS, signal);
    }
    return last;
  };

  const reconnectInternal = async (id: string, force: boolean): Promise<DeploymentView> => {
    requireAvailable();
    const record = store.getDeployment(id);
    if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
    const live = (await cli.sessions()).find((item) => item.name === record.session);
    if (!live || !store.hasLocalSession(record.session)) {
      const msg = `Colab 运行时 ${record.session} 已不存在或已释放，请重新部署`;
      store.upsertDeployment({ ...record, lastError: msg });
      throw new ColabError(404, msg, "session_not_found");
    }
    await tunnel.closeOne(record.id);
    const localPort = await pickPort(record.localPort);
    await tunnel.open({ deploymentId: record.id, session: record.session, remotePort: record.remotePort, localPort, force });
    const probe = await probeWithRetries(localPort);
    const saved = store.upsertDeployment({
      ...record,
      hardware: live.hardware || record.hardware,
      localPort,
      models: probe.models.length > 0 ? probe.models : record.models,
      lastProbeAt: new Date().toISOString(),
      latencyMs: probe.latencyMs,
      lastError: probe.ok ? null : probe.error,
    });
    return toDeploymentView(saved);
  };

  const reconnectShared = (id: string, force: boolean): Promise<DeploymentView> => {
    const existing = reconnecting.get(id);
    if (existing) return existing;
    const promise = reconnectInternal(id, force).finally(() => { reconnecting.delete(id); });
    reconnecting.set(id, promise);
    return promise;
  };

  const tunnelAccess: ColabTunnelAccess = {
    async ensureTunnel(deploymentId: string): Promise<TunnelEndpoint> {
      requireAvailable();
      const record = store.getDeployment(deploymentId);
      if (!record) throw new ColabError(404, `找不到 Colab 模型部署：${deploymentId}`, "deployment_not_found");
      if (tunnel.status(record.id).state === "connected") {
        return { baseUrl: `http://127.0.0.1:${record.localPort}/v1`, engine: record.engine };
      }
      const view = await reconnectShared(record.id, false);
      return { baseUrl: view.baseUrl, engine: view.engine };
    },
  };

  const runDeployJob = async (tracked: TrackedJob, plan: DeployPlan): Promise<void> => {
    const signal = tracked.abort.signal;
    const setStep = (step: DeployStep, message: string): void => {
      tracked.job.step = step; tracked.job.message = message; tracked.job.updatedAt = new Date().toISOString();
    };
    const deploymentId = makeDeploymentId(plan.session, plan.engine, plan.model);
    let openedTunnel = false;

    try {
      setStep("creating_runtime", `正在检查并准备 Colab 运行时 ${plan.session}...`);
      let live = (await cli.sessions(signal)).find((item) => item.name === plan.session);
      if (!live) {
        if (!plan.createSession) throw new ColabError(404, `未找到运行中的 Colab 会话 ${plan.session}`, "session_not_found");
        setStep("creating_runtime", `正在申请 Colab ${plan.gpu ?? plan.tpu ?? "CPU"} 运行时 ${plan.session}...`);
        await cli.createSession({ name: plan.session, gpu: plan.gpu ?? null, tpu: plan.tpu ?? null, highMem: plan.highMem }, signal);
        live = (await cli.sessions(signal)).find((item) => item.name === plan.session);
      }
      if (!store.hasLocalSession(plan.session)) throw new ColabError(502, `运行时 ${plan.session} 未写入本地状态，请重试`, "session_sync_failed");

      setStep("deploying_server", `正在 Colab 内部署 ${plan.engine}（${plan.model}）...`);
      let hasRemoteToken = false;
      if (plan.hfToken) {
        await tunnel.writeRemoteSecretFile(plan.session, REMOTE_HF_TOKEN_PATH, plan.hfToken, signal);
        hasRemoteToken = true;
      }
      const script = buildLauncherScript({
        engine: plan.engine, model: plan.model, remotePort: plan.remotePort,
        contextWindow: plan.contextWindow, gpu: plan.gpu ?? null, hasRemoteHfTokenFile: hasRemoteToken,
      });
      await cli.execPython(plan.session, script, 600, signal);

      setStep("opening_tunnel", `正在建立本机回环 SSH 隧道（远端 127.0.0.1:${plan.remotePort}）...`);
      const localPort = await pickPort(plan.preferredLocalPort);
      await tunnel.open({ deploymentId, session: plan.session, remotePort: plan.remotePort, localPort, signal });
      openedTunnel = true;

      setStep("probing_models", `正在探测 http://127.0.0.1:${localPort}/v1/models...`);
      const probe = await probeWithRetries(localPort, signal);
      if (!probe.ok) throw new ColabError(502, `隧道已建立但 /v1/models 探测失败：${probe.error ?? "未知错误"}`, "probe_failed");
      const models = probe.models.length > 0 ? probe.models : [plan.model];
      const now = new Date().toISOString();
      const record: DeploymentRecord = {
        id: deploymentId, profileId: `colab.${deploymentId}`, name: plan.name, session: plan.session,
        engine: plan.engine, model: models.includes(plan.model) ? plan.model : (models[0] ?? plan.model),
        models, hardware: live?.hardware || plan.gpu || plan.tpu || "GPU",
        remotePort: plan.remotePort, localPort, contextWindow: plan.contextWindow,
        lastProbeAt: now, latencyMs: probe.latencyMs, lastError: null, createdAt: now,
      };
      store.upsertDeployment(record);
      tracked.job.step = "ready";
      tracked.job.status = "done";
      tracked.job.deploymentId = record.id;
      tracked.job.message = `已就绪，可通过 127.0.0.1:${localPort}/v1 在对话中使用`;
      tracked.job.updatedAt = new Date().toISOString();
    } catch (error) {
      if (openedTunnel) await tunnel.closeOne(deploymentId).catch(() => undefined);
      const message = redactSecrets(error instanceof Error ? error.message : String(error));
      if (tracked.job.step !== "error") tracked.job.failedStep = tracked.job.step;
      tracked.job.step = "error"; tracked.job.status = "error"; tracked.job.error = message; tracked.job.message = message;
      tracked.job.updatedAt = new Date().toISOString();
    } finally {
      pruneJobs();
    }
  };

  const service: ColabService = {
    status: async () => {
      const cliInfo = await cli.inspectCli();
      const settings = store.readSettings();
      let authStatus: ColabAuthStatus = { authenticated: false, provider: null, email: null, expiresIn: null, pending: auth.pending() };
      let usage: ColabUsage | null = null;
      let sessions: ColabSessionInfo[] = [];
      if (cliInfo.installed) {
        authStatus = await readAuthStatus();
        if (authStatus.authenticated) {
          [sessions, usage] = await Promise.all([cli.sessions().catch(() => [] as ColabSessionInfo[]), cli.usage().catch(() => null)]);
        }
      }
      return {
        cli: cliInfo, settings, auth: authStatus, usage, sessions,
        deployments: store.listDeployments().map(toDeploymentView), presets: [...PRESETS], jobs: listJobs(),
      };
    },

    updateSettings: async (patch: ColabSettingsPatch) => {
      const current = store.readSettings();
      const nextBinary = patch.colabBinary === undefined ? current.colabBinary
        : patch.colabBinary === null ? null : validateCustomBinaryPath(patch.colabBinary);
      const settings = store.writeSettings({ colabBinary: nextBinary, authMode: patch.authMode ?? current.authMode });
      return { ok: true, settings, cli: await cli.inspectCli() };
    },

    authStart: async () => {
      const started = await auth.start();
      const authStatus = started.alreadyAuthenticated
        ? await readAuthStatus()
        : { authenticated: false, provider: null, email: null, expiresIn: null, pending: started.pending };
      return { ok: true, alreadyAuthenticated: started.alreadyAuthenticated, pending: started.pending, auth: authStatus };
    },

    authSubmit: async (code: string, id?: string) => { await auth.submit(code, id); return { ok: true, auth: await readAuthStatus() }; },
    authCancel: async () => { auth.cancel(); return { ok: true, auth: await readAuthStatus() }; },
    logout: async () => {
      auth.cancel();
      await cli.logout();
      return { ok: true, auth: { authenticated: false, provider: null, email: null, expiresIn: null, pending: null } };
    },

    sessions: async () => ({ sessions: await cli.sessions() }),
    createSession: async (input: CreateSessionInput) => {
      const name = input.name ?? `xueness-${randomBytes(3).toString("hex")}`;
      await cli.createSession({ name, gpu: input.gpu ?? null, tpu: input.tpu ?? null, highMem: input.highMem === true });
      const sessions = await cli.sessions();
      const created = sessions.find((item) => item.name === name) ?? {
        name, endpoint: "", hardware: input.gpu ?? input.tpu ?? "CPU",
        shape: input.highMem ? "High-RAM" : "Standard", variant: input.gpu ? "GPU" : input.tpu ? "TPU" : "DEFAULT", status: "READY",
      };
      return { ok: true, session: created, sessions };
    },

    stopSession: async (name: string) => {
      await tunnel.closeBySession(name);
      await cli.stopSession(name);
      return { ok: true, stopped: name };
    },

    presets: async () => ({ presets: [...PRESETS] }),

    deploy: async (input: DeployInput) => {
      cli.requireColabBinary();
      const plan = resolveDeployPlan(input);
      const now = new Date().toISOString();
      const job: ColabJob = {
        id: randomBytes(8).toString("hex"), session: plan.session, engine: plan.engine, model: plan.model,
        gpu: plan.gpu ?? plan.tpu ?? null, step: "creating_runtime", message: "正在初始化部署任务...",
        status: "running", startedAt: now, updatedAt: now,
      };
      const tracked: TrackedJob = { job, abort: new AbortController(), promise: Promise.resolve() };
      jobs.set(job.id, tracked);
      tracked.promise = runDeployJob(tracked, plan);
      return { ok: true, job: { ...job } };
    },

    job: async (id: string) => {
      const entry = jobs.get(id);
      if (!entry) throw new ColabError(404, `找不到部署任务：${id}`, "job_not_found");
      return { job: { ...entry.job } };
    },

    reconnectDeployment: async (id: string, force: boolean) => ({ ok: true, deployment: await reconnectShared(id, force) }),

    probeDeployment: async (id: string) => {
      const record = store.getDeployment(id);
      if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
      const result = await tunnel.probe(record.localPort);
      const models = result.models.length > 0 ? result.models : record.models;
      const saved = store.upsertDeployment({
        ...record, models, lastProbeAt: new Date().toISOString(),
        latencyMs: result.latencyMs, lastError: result.ok ? null : result.error,
      });
      return { ok: result.ok, deployment: toDeploymentView(saved), models, latencyMs: result.latencyMs, error: result.error };
    },

    deleteDeployment: async (id: string, stopRuntime: boolean) => {
      const record = store.getDeployment(id);
      if (!record) throw new ColabError(404, `找不到部署记录：${id}`, "deployment_not_found");
      await tunnel.closeOne(record.id);
      store.removeDeployment(record.id);
      let stoppedSession = false;
      if (stopRuntime && !store.listDeployments().some((item) => item.session === record.session)) {
        await cli.stopSession(record.session);
        stoppedSession = true;
      }
      return { ok: true, id: record.id, stoppedSession };
    },
  };

  const profiles = createColabProfiles({ store, available, access: tunnelAccess });
  const http = createColabHttp({ enabled: available, service });
  const close = async (): Promise<void> => {
    closed = true;
    auth.close();
    for (const tracked of jobs.values()) if (tracked.job.status === "running") tracked.abort.abort();
    await tunnel.closeAll();
  };
  return { http, profiles, close };
}
