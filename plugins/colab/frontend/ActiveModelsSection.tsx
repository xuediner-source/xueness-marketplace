/**
 * Deployed Models & Tunnels cards + RuntimesSection wrapper.
 * Destructive removal uses an inline confirmation with optional GPU runtime stop checkbox.
 */
import { useState } from "react";
import { Activity, Cpu, MessageSquare, Plug, Trash2 } from "lucide-react";
import type { ColabAccelerators, ColabDeployment, ColabSession, CreateSessionRequest, TunnelState } from "./api";
import { RuntimesSection } from "./RuntimesSection";
import { useTr } from "./i18n";
import { CopyButton, InlineConfirm, Pill, fmtEngine, type PillTone } from "./ui";

const STATE_META: Record<TunnelState, { label: string; tone: PillTone }> = {
  connected: { label: "已连接", tone: "ok" },
  connecting: { label: "连接中", tone: "info" },
  disconnected: { label: "已断开", tone: "neutral" },
  error: { label: "异常", tone: "error" },
};

export type ActiveModelsSectionProps = {
  deployments: ColabDeployment[];
  accelerators: ColabAccelerators;
  sessions: ColabSession[];
  authenticated: boolean;
  busyKey: string | null;
  onSelectModel?: (profileId: string) => void;
  onProbe: (id: string) => Promise<void>;
  onReconnect: (id: string) => Promise<void>;
  onDeleteDeployment: (id: string, stopSession: boolean) => Promise<void>;
  onCreateSession: (req: CreateSessionRequest) => Promise<boolean>;
  onStopSession: (name: string) => Promise<void>;
};

export function ActiveModelsSection({
  deployments,
  accelerators,
  sessions,
  authenticated,
  busyKey,
  onSelectModel,
  onProbe,
  onReconnect,
  onDeleteDeployment,
  onCreateSession,
  onStopSession,
}: ActiveModelsSectionProps) {
  const { t, tf } = useTr();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [stopRuntimeAlso, setStopRuntimeAlso] = useState(false);

  const attached = new Set(deployments.map((d) => d.session));
  const hasUnattached = sessions.some((s) => !attached.has(s.name));

  return (
    <div className="xn-cb-active-wrap">
      <section className="xn-cb-section" aria-label={t("已接入的模型与隧道")}>
        <div className="xn-cb-section__head">
          <div>
            <h3>{t("已接入的模型与隧道")}</h3>
            <p className="xn-cb-muted">
              {t("这些模型已自动同步到会话模型选择器与「模型设置」，可直接用于对话。")}
            </p>
          </div>
        </div>

        {deployments.length === 0 ? (
          <div className="xn-cb-empty-card">
            <strong>{t("还没有已部署的 Colab 模型")}</strong>
            <p className="xn-cb-muted">{t("从下方选择一个推荐预设，或展开自定义部署即可开始。")}</p>
          </div>
        ) : (
          <div className="xn-cb-deploy-list">
            {deployments.map((dep) => {
              const meta = STATE_META[dep.tunnelState] ?? STATE_META.disconnected;
              const isDeleting = confirmDeleteId === dep.id;
              const isBusy =
                busyKey === `probe:${dep.id}` ||
                busyKey === `reconnect:${dep.id}` ||
                busyKey === `delete:${dep.id}`;
              return (
                <article key={dep.id} className="xn-cb-card xn-cb-deploy-card">
                  <div className="xn-cb-deploy-card__top">
                    <div className="xn-cb-deploy-card__id">
                      <span className={`xn-cb-dot xn-cb-dot--${dep.tunnelState}`} aria-hidden="true" />
                      <strong className="xn-cb-deploy-card__name">{dep.name || dep.model}</strong>
                      <Pill tone={meta.tone}>{t(meta.label)}</Pill>
                    </div>

                    {onSelectModel && (
                      <button
                        type="button"
                        className="xn-cb-btn xn-cb-btn--primary xn-cb-deploy-card__cta"
                        disabled={dep.tunnelState === "error"}
                        onClick={() => onSelectModel(dep.profileId)}
                      >
                        <MessageSquare size={13} aria-hidden="true" />
                        {t("在对话中使用")}
                      </button>
                    )}
                  </div>

                  <div className="xn-cb-deploy-card__specs">
                    <div className="xn-cb-deploy-card__chips">
                      {dep.hardware && (
                        <span className="xn-cb-gpu-tag">
                          <Cpu size={11} aria-hidden="true" />
                          {dep.hardware}
                        </span>
                      )}
                      <Pill tone="neutral">{fmtEngine(dep.engine)}</Pill>
                      {dep.latencyMs !== null && dep.latencyMs !== undefined && (
                        <Pill tone="info">{tf("{0} ms", [Math.round(dep.latencyMs)])}</Pill>
                      )}
                      <span className="xn-cb-chip">
                        {t("运行时")}: {dep.session}
                      </span>
                      {dep.models && dep.models.length > 1 && (
                        <span className="xn-cb-chip">{tf("包含 {0} 个模型", [dep.models.length])}</span>
                      )}
                    </div>

                    <div className="xn-cb-deploy-card__actions">
                      <button
                        type="button"
                        className="xn-cb-btn xn-cb-btn--sm"
                        disabled={isBusy}
                        onClick={() => void onProbe(dep.id)}
                        title={t("检测连通")}
                      >
                        <Activity size={13} aria-hidden="true" />
                        {t("检测连通")}
                      </button>
                      <button
                        type="button"
                        className="xn-cb-btn xn-cb-btn--sm"
                        disabled={isBusy}
                        onClick={() => void onReconnect(dep.id)}
                        title={t("重连隧道")}
                      >
                        <Plug size={13} aria-hidden="true" />
                        {t("重连隧道")}
                      </button>
                      <button
                        type="button"
                        className="xn-cb-icon xn-cb-icon--danger"
                        disabled={isBusy}
                        aria-label={t("停止并移除")}
                        title={t("停止并移除")}
                        onClick={() => {
                          setConfirmDeleteId(isDeleting ? null : dep.id);
                          setStopRuntimeAlso(false);
                        }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="xn-cb-deploy-card__meta">
                    <div className="xn-cb-endpoint">
                      <span className="xn-cb-muted">{t("本机隧道")}</span>
                      <code>{dep.baseUrl}</code>
                      <CopyButton text={dep.baseUrl} label={t("复制本机接口地址")} compact />
                    </div>
                  </div>

                  {dep.lastError && dep.tunnelState !== "connected" && (
                    <p className="xn-cb-inline-err">{dep.lastError}</p>
                  )}

                  {isDeleting && (
                    <InlineConfirm
                      message={t("确认移除该模型接入？本机 SSH 隧道将被立即关闭。")}
                      confirmLabel={t("确认移除")}
                      busy={busyKey === `delete:${dep.id}`}
                      extra={
                        <label className="xn-cb-check xn-cb-check--subtle">
                          <input
                            type="checkbox"
                            checked={stopRuntimeAlso}
                            onChange={(e) => setStopRuntimeAlso(e.currentTarget.checked)}
                          />
                          <span>
                            <strong>{tf("同时关闭 Colab GPU 运行时（{0}）", [dep.session])}</strong>
                            <small className="xn-cb-muted">{t("勾选后将释放云端 GPU，避免继续消耗算力")}</small>
                          </span>
                        </label>
                      }
                      onCancel={() => setConfirmDeleteId(null)}
                      onConfirm={() => {
                        void onDeleteDeployment(dep.id, stopRuntimeAlso).then(() => {
                          setConfirmDeleteId(null);
                        });
                      }}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <RuntimesSection
        accelerators={accelerators}
        sessions={sessions}
        defaultOpen={hasUnattached || sessions.length > 0}
        authenticated={authenticated}
        busyKey={busyKey}
        onCreateSession={onCreateSession}
        onStopSession={onStopSession}
      />
    </div>
  );
}
