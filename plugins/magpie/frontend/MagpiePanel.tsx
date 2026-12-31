/**
 * The Magpie panel: the adapter around the original magpie program. The gateway drawn as a prism, its models for
 * Xueness conversations, magpie's own console embedded as is, and the program's own settings.
 * Nothing magpie already manages is rebuilt here. Opening the panel never starts the process by itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { EmptyState } from "@xueness/host";
import { getConsole, getModels, getStatus, getUsage, restartMagpie, saveSettings, startMagpie, stopMagpie, type Model, type SettingsPatch, type Status, type UsageReport } from "./api";
import { branchesOf } from "./dispersion";
import { useFlights } from "./flights";
import { GatewayHero } from "./GatewayHero";
import { useTr } from "./i18n";
import { ProgramCard, twoReaders, waitingVersion } from "./ProgramCard";
import { ConsoleView } from "./ConsoleView";
import { ModelsTab } from "./ModelsTab";
import { errText, useAction } from "./ui";
import "./magpie.css";

export type MagpiePanelProps = {
  embedded?: boolean;
  onModelsChanged?: () => void;
  onSelectModel?: (profileId: string) => void;
};

const VIEWS = [{ id: "models", label: "在 Xueness 中使用" }, { id: "console", label: "Magpie 控制台" }, { id: "program", label: "程序与更新" }] as const;
type ViewId = typeof VIEWS[number]["id"];

export function MagpiePanel({ embedded, onModelsChanged, onSelectModel }: MagpiePanelProps) {
  const { t, tf } = useTr();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<ViewId>("models");
  const [only, setOnly] = useState<string | null>(null);
  const [models, setModels] = useState<{ data: Model[] | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: false });
  const [usage, setUsage] = useState<UsageReport | null>(null);
  const action = useAction();
  const changed = useRef(onModelsChanged);
  changed.current = onModelsChanged;
  const previous = useRef<string | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try { const next = await getStatus(signal); if (!signal?.aborted) { setStatus(next); setLoadError(null); } }
    catch (cause) { if (!signal?.aborted) setLoadError(errText(cause)); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);

  const state = status?.state, updating = status?.update?.updating === true, source = status?.source;
  useEffect(() => {
    if (state !== "starting" && state !== "stopping" && !updating) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => void refresh(controller.signal), 2000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [state, updating, refresh]);
  // The model list changes whenever magpie goes up or down, or another one is used.
  useEffect(() => {
    if (!state) return;
    const was = previous.current, now = `${source ?? "own"}:${state === "running"}`;
    previous.current = now;
    if (was !== null && was !== now) changed.current?.();
  }, [state, source]);

  /** Read magpie's models (this also updates the list the composer shows), then tell the workbench. */
  const readModels = useCallback((signal?: AbortSignal) => {
    setModels(now => ({ ...now, loading: true, error: null }));
    void getUsage(signal).then(next => { if (!signal?.aborted) setUsage(next); }).catch(() => undefined);
    return getModels(signal).then(
      next => { if (!signal?.aborted) { setModels({ data: next.models, error: null, loading: false }); changed.current?.(); } },
      cause => { if (!signal?.aborted) setModels(now => ({ ...now, error: errText(cause), loading: false })); },
    );
  }, []);
  // Only a running magpie is asked: these routes would otherwise start it, and opening the panel must not.
  const run = state === "running" ? `${source ?? "own"}:${status?.startedAt ?? ""}` : null;
  useEffect(() => {
    if (run === null) { setModels({ data: null, error: null, loading: false }); setUsage(null); setOnly(null); return; }
    const controller = new AbortController();
    void readModels(controller.signal);
    return () => controller.abort();
  }, [run, readModels]);
  const live = useRef(false);
  live.current = state === "running";
  const syncModels = useCallback(() => {
    // The console may also have changed account discovery (its Settings › Privacy), which the program tab shows.
    void refresh();
    if (live.current) void readModels();
  }, [refresh, readModels]);
  const branches = useMemo(() => branchesOf(models.data ?? [], usage), [models.data, usage]);
  const { photons, open } = useFlights(run, models.data, branches);
  const pick = (key: string | null) => { setOnly(key); setView("models"); };
  const act = (task: (signal: AbortSignal) => Promise<Status>, pending?: Status["state"]) => {
    if (pending) setStatus(s => s && { ...s, state: pending, error: null });
    void action.run(task).then(next => { if (next) setStatus(next); else void refresh(); });
  };
  const openExternal = () => void action.run(async signal => {
    const { url } = await getConsole(signal);
    window.open(url, "_blank", "noopener");
  });

  const viewKeys = (event: KeyboardEvent) => {
    const current = VIEWS.findIndex(item => item.id === view);
    const nextIndex = event.key === "ArrowRight" ? (current + 1) % VIEWS.length
      : event.key === "ArrowLeft" ? (current - 1 + VIEWS.length) % VIEWS.length
      : event.key === "Home" ? 0
      : event.key === "End" ? VIEWS.length - 1
      : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = VIEWS[nextIndex]!.id;
    setView(next);
    document.getElementById(`xn-mp-tab-${next}`)?.focus();
  };

  if (!status) {
    return <div className="xn-mp"><EmptyState compact tone={loadError ? "error" : "neutral"}
      title={loadError ? t("无法读取 magpie 状态") : t("正在加载…")} hint={loadError ? t(loadError) : undefined}
      action={loadError ? <button type="button" className="xn-mp-btn" onClick={() => void refresh()}>{t("重试")}</button> : undefined} /></div>;
  }

  const running = status.state === "running";
  const theirs = status.source === "system";
  const waiting = waitingVersion(status), news = twoReaders(status) ? t("两份 magpie 在同时计算额度") : waiting ? tf("{0} 等待重启后换上", [waiting]) : status.update?.available && !status.update.updating && !theirs ? tf("可以更新到 {0}", [status.update.available]) : "";

  return <div className={`xn-mp${embedded ? " xn-mp--embedded" : ""}`}>
    {!embedded && <header className="xn-mp-head">
      <h2>{t("Magpie 模型网关")}</h2>
      <p>{t("原版 magpie 本机网关。在这里启动它、使用它自己的控制台，并把它的模型用在 Xueness 的会话里。")}</p>
    </header>}
    <GatewayHero status={status} busy={action.busy} error={action.error} branches={branches} photons={photons} open={open} usage={usage} active={only} onPick={pick}
      onStart={() => act(startMagpie, "starting")} onStop={() => act(stopMagpie, "stopping")} onRestart={() => act(restartMagpie, "starting")} onConsole={openExternal} />
    <div className="xn-mp-tabs" role="tablist" aria-label={t("Magpie 模型网关")} onKeyDown={viewKeys}>
      {VIEWS.map(item => <button key={item.id} id={`xn-mp-tab-${item.id}`} type="button" role="tab" className="xn-mp-tab"
        aria-selected={view === item.id} aria-controls="xn-mp-tabpanel" tabIndex={view === item.id ? 0 : -1}
        onClick={() => setView(item.id)}>{t(item.label)}{item.id === "program" && news && <i className="xn-mp-tab__news" title={news}><span>{news}</span></i>}</button>)}
    </div>
    <div id="xn-mp-tabpanel" className="xn-mp-panel" role="tabpanel" aria-labelledby={`xn-mp-tab-${view}`}>
      {view === "program"
        ? <ProgramCard status={status} busy={action.busy} onSettings={(patch: SettingsPatch) => act(signal => saveSettings(patch, signal))} onRestart={() => act(restartMagpie, "starting")} />
        : !running
        ? <EmptyState compact
          title={status.state === "starting" ? t("magpie 正在启动…") : status.state === "stopping" ? t("magpie 正在停止…") : status.state === "failed" ? t("magpie 启动失败") : t("magpie 未运行")}
          hint={status.state === "starting" || status.state === "stopping" ? t("通常需要几秒钟。") : theirs ? t("请打开你安装的 magpie，或在「程序与更新」里改用 Xueness 自带的那份。") : t("启动后即可使用 magpie 控制台，它的模型也会出现在会话的模型选择里。")} />
        : view === "console" && theirs
          ? <EmptyState compact title={t("在 magpie 自己的窗口里管理")} hint={t("供应商、密钥、账号和路由组都在你安装的 magpie 里设置，改好后回到「在 Xueness 中使用」点「刷新」。")} />
        : view === "console"
          ? <ConsoleView key={status.startedAt ?? "running"} startedAt={status.startedAt} onOpenExternal={openExternal} onLeave={syncModels} />
          : <ModelsTab {...models} reload={() => void readModels()} branches={branches} only={only} onOnly={setOnly} onSelectModel={onSelectModel} />}
    </div>
  </div>;
}
