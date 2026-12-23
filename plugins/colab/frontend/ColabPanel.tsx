/**
 * Google Colab Marketplace plugin panel.
 * Supports both standalone panel mode and embedded settings mode.
 * Polls `/api/colab/status` strictly while a deploy job or OAuth flow is active (paused when hidden).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "@xueness/host";
import {
  cancelColabAuth,
  createColabSession,
  deleteColabDeployment,
  deployColabModel,
  extractAuthUrl,
  getColabStatus,
  isAuthPending,
  logoutColab,
  probeColabDeployment,
  reconnectColabDeployment,
  saveColabSettings,
  startColabAuth,
  stopColabSession,
  submitColabAuth,
  type ColabDeployment,
  type ColabJob,
  type ColabStatus,
  type CreateSessionRequest,
  type DeployRequest,
} from "./api";
import { ActiveModelsSection } from "./ActiveModelsSection";
import { levelStates } from "./levels";
import { QuickDeploySection } from "./QuickDeploySection";
import { StatusHero } from "./StatusHero";
import { useTr } from "./i18n";
import { Alert, errText, useAction } from "./ui";
import "./colab.css";

export type ColabPanelProps = {
  embedded?: boolean;
  onModelsChanged?: () => void;
  onSelectModel?: (profileId: string) => void;
};

function deploymentSignature(list: ColabDeployment[]): string {
  return list
    .map((d) => `${d.id}:${d.profileId}:${d.tunnelState}:${d.baseUrl}:${d.model}`)
    .sort()
    .join("|");
}

export function ColabPanel({ embedded, onModelsChanged, onSelectModel }: ColabPanelProps) {
  const { t } = useTr();
  const [status, setStatus] = useState<ColabStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [optimisticJob, setOptimisticJob] = useState<ColabJob | null>(null);
  const [dismissedJobIds, setDismissedJobIds] = useState<string[]>([]);
  const [shapeId, setShapeId] = useState("");
  const action = useAction();

  const onModelsChangedRef = useRef(onModelsChanged);
  onModelsChangedRef.current = onModelsChanged;
  const lastDeploySig = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal, showSpinner = false) => {
    if (showSpinner && mounted.current) setRefreshing(true);
    try {
      const next = await getColabStatus(signal);
      if (signal?.aborted || !mounted.current) return;
      setStatus(next);
      setLoadError(null);
      const nextUrl = extractAuthUrl(next.auth);
      if (nextUrl) setAuthUrl(nextUrl);
      if (next.auth.authenticated) setAuthUrl(null);
      setOptimisticJob((prev) =>
        prev && next.jobs.some((j) => j.id === prev.id) ? null : prev,
      );
    } catch (cause) {
      if (!signal?.aborted && mounted.current) setLoadError(errText(cause));
    } finally {
      if (!signal?.aborted && mounted.current && showSpinner) setRefreshing(false);
    }
  }, []);

  // Initial load on mount with cleanup abort.
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal, false);
    return () => controller.abort();
  }, [refresh]);

  // Notify Xueness composer whenever connected deployments change.
  const deploySig = useMemo(
    () => (status ? deploymentSignature(status.deployments) : null),
    [status],
  );
  useEffect(() => {
    if (deploySig === null) return;
    const prev = lastDeploySig.current;
    lastDeploySig.current = deploySig;
    if (prev !== null && prev !== deploySig) {
      onModelsChangedRef.current?.();
    }
  }, [deploySig]);

  // Pick the most relevant job to surface in the Live Deploy Progress Banner.
  const activeJob = useMemo(() => {
    const allJobs = status?.jobs ?? [];
    const running = allJobs.find((j) => j.status === "running");
    if (running) return running;
    if (optimisticJob && !dismissedJobIds.includes(optimisticJob.id)) return optimisticJob;
    const sorted = [...allJobs].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const latest = sorted[0];
    if (latest && !dismissedJobIds.includes(latest.id)) return latest;
    return null;
  }, [status?.jobs, optimisticJob, dismissedJobIds]);

  const needs = useMemo(() => {
    const byShape = new Map<string, number[]>();
    for (const { pick } of [...(status?.presets ?? [])].sort((a, b) => (a.pick?.rank ?? 99) - (b.pick?.rank ?? 99))) {
      if (pick) byShape.set(pick.shape, [...(byShape.get(pick.shape) ?? []), pick.vramNeedGiB]);
    }
    return byShape;
  }, [status?.presets]);
  const levels = useMemo(
    () => (needs.size ? levelStates(status?.shapes ?? [], needs, status?.sessions ?? [], status?.deployments ?? [], activeJob) : []),
    [needs, status?.shapes, status?.sessions, status?.deployments, activeJob],
  );
  const shape = status?.shapes?.find((s) => s.id === shapeId) ?? status?.shapes?.[0];

  const hasRunningJob = Boolean(
    status?.jobs.some((j) => j.status === "running") || optimisticJob?.status === "running",
  );
  const authPending = isAuthPending(status?.auth);
  const shouldPoll = hasRunningJob || authPending;

  // Visibility-aware polling ONLY while a deploy job or auth flow is active.
  useEffect(() => {
    if (!shouldPoll) return;
    const controller = new AbortController();
    const tick = () => {
      if (!document.hidden) void refresh(controller.signal, false);
    };
    const timer = window.setInterval(tick, 2000);
    const onVisibility = () => {
      if (!document.hidden) void refresh(controller.signal, false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      controller.abort();
    };
  }, [shouldPoll, refresh]);

  const handleSaveClient = async (clientId: string, clientSecret: string | null) => {
    await action.run("settings", (signal) =>
      saveColabSettings(
        { oauthClientId: clientId || null, ...(clientSecret !== null ? { oauthClientSecret: clientSecret } : {}) },
        signal,
      ),
    );
    await refresh(undefined, true);
  };

  const handleRedetectAdc = async () => {
    await action.run("adc-detect", (signal) => startColabAuth("adc", signal));
    await refresh(undefined, true);
  };

  const handleStartOAuth = async () => {
    const res = await action.run("auth-start", (signal) => startColabAuth("oauth", signal));
    const url = extractAuthUrl(res);
    if (url) setAuthUrl(url);
    await refresh(undefined, false);
  };

  const handleSubmitRedirect = async (redirectUrl: string): Promise<boolean> => {
    const pendingId =
      status?.auth.pending && typeof status.auth.pending === "object"
        ? status.auth.pending.id
        : undefined;
    const res = await action.run("auth-submit", (signal) => submitColabAuth(redirectUrl, pendingId, signal));
    await refresh(undefined, false);
    if (res && res.ok !== false) {
      setAuthUrl(null);
      return true;
    }
    return false;
  };

  const handleCancelAuth = async () => {
    setAuthUrl(null);
    await action.run("auth-cancel", (signal) => cancelColabAuth(signal));
    await refresh(undefined, false);
  };

  const handleLogout = async () => {
    await action.run("logout", (signal) => logoutColab(signal));
    setAuthUrl(null);
    await refresh(undefined, false);
  };

  /** Deploy buttons ask for sign-in; the sign-in card is already open above while signed out. */
  const handleRequireAuth = () => {
    const card = document.getElementById("xn-cb-signin");
    card?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card?.querySelector("button")?.focus({ preventScroll: true });
  };

  const handleDeploy = async (req: DeployRequest) => {
    const key = req.presetId ? `deploy:${req.presetId}` : "deploy:custom";
    const res = await action.run(key, (signal) => deployColabModel(req, signal));
    if (res?.job) {
      setDismissedJobIds((ids) => ids.filter((id) => id !== res.job.id));
      setOptimisticJob(res.job);
    }
    await refresh(undefined, false);
  };

  const handleRetryJob = async (job: ColabJob) => {
    const isTpu = job.gpu === "v5e1" || job.gpu === "v6e1";
    await handleDeploy({
      engine: job.engine,
      model: job.model,
      createSession: true,
      gpu: isTpu ? undefined : job.gpu ?? undefined,
      tpu: isTpu ? job.gpu ?? undefined : job.tpu ?? undefined,
    });
  };

  const handleProbe = async (id: string) => {
    await action.run(`probe:${id}`, (signal) => probeColabDeployment(id, signal));
    await refresh(undefined, false);
  };

  const handleReconnect = async (id: string) => {
    const res = await action.run(`reconnect:${id}`, (signal) => reconnectColabDeployment(id, signal));
    await refresh(undefined, false);
    if (res) onModelsChangedRef.current?.();
  };

  const handleDeleteDeployment = async (id: string, stopSession: boolean) => {
    const res = await action.run(`delete:${id}`, (signal) =>
      deleteColabDeployment(id, stopSession, signal),
    );
    await refresh(undefined, false);
    if (res) onModelsChangedRef.current?.();
  };

  const handleCreateSession = async (req: CreateSessionRequest): Promise<boolean> => {
    const res = await action.run("create-session", (signal) => createColabSession(req, signal));
    await refresh(undefined, false);
    return Boolean(res);
  };

  const handleStopSession = async (name: string) => {
    const res = await action.run(`stop-session:${name}`, (signal) => stopColabSession(name, signal));
    await refresh(undefined, false);
    if (res) onModelsChangedRef.current?.();
  };

  if (!status) {
    return (
      <div className={`xn-cb${embedded ? " xn-cb--embedded" : ""}`}>
        <EmptyState
          compact
          tone={loadError ? "error" : "neutral"}
          title={loadError ? t("无法读取 Colab 状态") : t("正在加载…")}
          hint={loadError ? t(loadError) : undefined}
          action={
            loadError ? (
              <button type="button" className="xn-cb-btn" onClick={() => void refresh(undefined, true)}>
                {t("重试")}
              </button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const sshReady = status.local.sshAvailable && status.local.sshKeygenAvailable;
  const showActiveFirst = status.deployments.length > 0 && !activeJob;

  const quickDeployNode = (
    <QuickDeploySection
      presets={status.presets}
      shape={shape}
      picksMeta={status.picksMeta}
      accelerators={status.accelerators}
      sessions={status.sessions}
      deployments={status.deployments}
      activeJob={activeJob}
      sshReady={sshReady}
      authenticated={status.auth.authenticated}
      busyKey={action.busyKey}
      onDeploy={handleDeploy}
      onRetryJob={handleRetryJob}
      onDismissJob={(jobId) => {
        setDismissedJobIds((ids) => (ids.includes(jobId) ? ids : [...ids, jobId]));
        setOptimisticJob((curr) => (curr?.id === jobId ? null : curr));
      }}
      onRequireAuth={handleRequireAuth}
      onSelectModel={onSelectModel}
    />
  );

  const activeModelsNode = (
    <ActiveModelsSection
      deployments={status.deployments}
      accelerators={status.accelerators}
      sessions={status.sessions}
      authenticated={status.auth.authenticated}
      busyKey={action.busyKey}
      onSelectModel={onSelectModel}
      onProbe={handleProbe}
      onReconnect={handleReconnect}
      onDeleteDeployment={handleDeleteDeployment}
      onCreateSession={handleCreateSession}
      onStopSession={handleStopSession}
    />
  );

  return (
    <div className={`xn-cb${embedded ? " xn-cb--embedded" : ""}`}>
      <StatusHero
        status={status}
        levels={levels}
        shapeId={shape?.id ?? ""}
        onShape={setShapeId}
        embedded={embedded}
        refreshing={refreshing}
        busyKey={action.busyKey}
        authUrl={authUrl}
        onRefresh={() => void refresh(undefined, true)}
        onRedetectAdc={handleRedetectAdc}
        onSaveClient={handleSaveClient}
        onStartOAuth={handleStartOAuth}
        onSubmitRedirect={handleSubmitRedirect}
        onCancelAuth={handleCancelAuth}
        onLogout={handleLogout}
      />

      {action.error && <Alert tone="error" text={action.error} onDismiss={action.clearError} />}
      {loadError && <Alert tone="warn" text={loadError} />}

      {showActiveFirst ? (
        <>
          {activeModelsNode}
          {quickDeployNode}
        </>
      ) : (
        <>
          {quickDeployNode}
          {activeModelsNode}
        </>
      )}
    </div>
  );
}
