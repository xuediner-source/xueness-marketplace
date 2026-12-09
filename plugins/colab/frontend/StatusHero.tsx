/**
 * Top header and compact 3-card Readiness Strip:
 * 1) Local tunnel tools (OpenSSH client present?)
 * 2) Google Account (signed-in email and source, sign-out, or the two sign-in methods)
 * 3) Compute & Connections (active models, active runtimes, compute units balance)
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Cloud, Cpu, LogIn, LogOut, RotateCw, Terminal, TriangleAlert, UserCheck } from "lucide-react";
import { extractAuthUrl, isAuthPending, type ColabStatus } from "./api";
import { SignInCard } from "./SignInCard";
import { useTr } from "./i18n";
import { Alert, InlineConfirm, Pill } from "./ui";

/** Compute units as Colab reports them (many decimals) shown with at most two. */
function formatUnits(value: number | string): string {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : String(value);
}

export type StatusHeroProps = {
  status: ColabStatus;
  embedded?: boolean;
  refreshing: boolean;
  busyKey: string | null;
  authUrl: string | null;
  onRefresh: () => void;
  onRedetectAdc: () => Promise<void>;
  onSaveClient: (clientId: string, clientSecret: string | null) => Promise<void>;
  onStartOAuth: () => Promise<void>;
  onSubmitRedirect: (redirectUrl: string) => Promise<boolean>;
  onCancelAuth: () => Promise<void>;
  onLogout: () => Promise<void>;
};

export function StatusHero({
  status,
  embedded,
  refreshing,
  busyKey,
  authUrl,
  onRefresh,
  onRedetectAdc,
  onSaveClient,
  onStartOAuth,
  onSubmitRedirect,
  onCancelAuth,
  onLogout,
}: StatusHeroProps) {
  const { t, tf } = useTr();
  const { local, settings, auth, usage, deployments, sessions } = status;
  const sshReady = local.sshAvailable && local.sshKeygenAvailable;
  const pendingAuth = isAuthPending(auth);
  const resolvedAuthUrl = authUrl ?? extractAuthUrl(auth);
  const pendingError = auth.pending && typeof auth.pending === "object" ? auth.pending.error ?? null : null;

  const [signInOpen, setSignInOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    if (auth.authenticated) setConfirmLogout(false);
  }, [auth.authenticated]);

  const activeModelsCount = deployments.filter((d) => d.tunnelState === "connected").length;
  const showSignIn = !auth.authenticated || signInOpen;
  const sourceLabel = auth.source === "adc" ? "gcloud ADC" : auth.source === "oauth" ? t("自有 OAuth 客户端") : "";

  return (
    <section className="xn-cb-hero" aria-label={t("准备状态")}>
      <div className="xn-cb-head">
        {!embedded ? (
          <div className="xn-cb-head__title">
            <span className="xn-cb-brand-mark" aria-hidden="true">
              <Cloud size={18} />
            </span>
            <div>
              <h2>{t("Google Colab 模型部署")}</h2>
              <p>{t("直接连接 Colab：创建 GPU 运行时、一键部署开源模型，并通过本机 SSH 隧道接入 Xueness 对话，也供 Agent 调用。")}</p>
            </div>
          </div>
        ) : (
          <span className="xn-cb-eyebrow">{t("准备状态")}</span>
        )}
        <button type="button" className="xn-cb-btn" disabled={refreshing} onClick={onRefresh}>
          <RotateCw size={13} className={refreshing ? "xn-cb-spin" : undefined} aria-hidden="true" />
          {refreshing ? t("刷新中…") : t("刷新")}
        </button>
      </div>

      <div className="xn-cb-readiness">
        <div className={`xn-cb-pill-card${!sshReady ? " xn-cb-pill-card--warn" : ""}`}>
          <div className="xn-cb-pill-card__top">
            <span className="xn-cb-pill-card__label">
              <Terminal size={14} aria-hidden="true" />
              {t("本机 SSH")}
            </span>
            {sshReady ? (
              <Pill tone="ok">
                <CheckCircle2 size={11} aria-hidden="true" />
                {t("已就绪")}
              </Pill>
            ) : (
              <Pill tone="warn">
                <TriangleAlert size={11} aria-hidden="true" />
                {t("缺少 SSH")}
              </Pill>
            )}
          </div>
          <div className="xn-cb-pill-card__bottom">
            <span className="xn-cb-muted">{t("模型隧道需要 OpenSSH 客户端")}</span>
          </div>
        </div>

        <div className="xn-cb-pill-card xn-cb-pill-card--account">
          <div className="xn-cb-pill-card__top">
            <span className="xn-cb-pill-card__label">
              <UserCheck size={14} aria-hidden="true" />
              {t("Google 账号")}
            </span>
            {auth.authenticated ? (
              <Pill tone="ok">{t("已登录")}</Pill>
            ) : pendingAuth ? (
              <Pill tone="info">{t("授权中")}</Pill>
            ) : (
              <Pill tone="neutral">{t("未登录")}</Pill>
            )}
          </div>
          {auth.authenticated ? (
            <div className="xn-cb-pill-card__account-body">
              <span className="xn-cb-account-email" title={auth.email ?? undefined}>
                {auth.email ?? t("已登录")}
              </span>
              <div className="xn-cb-pill-card__bottom">
                <span className="xn-cb-muted">{sourceLabel}</span>
                <button type="button" className="xn-cb-link-btn" onClick={() => setSignInOpen((v) => !v)}>
                  {signInOpen ? t("收起") : t("登录方式")}
                </button>
                <button
                  type="button"
                  className="xn-cb-link-btn"
                  disabled={busyKey === "logout"}
                  onClick={() => setConfirmLogout((v) => !v)}
                >
                  <LogOut size={12} aria-hidden="true" />
                  {t("退出登录")}
                </button>
              </div>
            </div>
          ) : (
            <div className="xn-cb-pill-card__bottom">
              <span className="xn-cb-muted">{t("选择下方任一登录方式")}</span>
              <span className="xn-cb-chip">
                <LogIn size={12} aria-hidden="true" />
              </span>
            </div>
          )}
        </div>

        <div className="xn-cb-pill-card">
          <div className="xn-cb-pill-card__top">
            <span className="xn-cb-pill-card__label">
              <Cpu size={14} aria-hidden="true" />
              {t("算力与连接")}
            </span>
            <Pill tone={activeModelsCount > 0 ? "ok" : "neutral"}>
              {activeModelsCount > 0
                ? tf("{0} 个模型在线", [activeModelsCount])
                : sessions.length > 0 ? tf("{0} 个运行时", [sessions.length]) : t("空闲")}
            </Pill>
          </div>
          <div className="xn-cb-pill-card__bottom">
            <span className="xn-cb-muted">
              {usage && usage.balance !== null && usage.balance !== undefined
                ? tf("{0} 算力单元", [formatUnits(usage.balance)])
                : deployments.length > 0
                  ? tf("{0} 个运行时", [sessions.length])
                  : t("暂无在线模型")}
            </span>
            <span className="xn-cb-chip">
              {usage?.ratePerHour ? tf("约 {0}/时", [formatUnits(usage.ratePerHour)]) : tf("{0} 个运行时", [sessions.length])}
            </span>
          </div>
        </div>
      </div>

      {confirmLogout && auth.authenticated && (
        <InlineConfirm
          message={t("确认退出 Google Colab 登录？运行中的云端 GPU 不会受影响。")}
          confirmLabel={t("确认退出")}
          busy={busyKey === "logout"}
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => void onLogout()}
        />
      )}

      {!sshReady && (
        <Alert tone="warn" text="未检测到本机 ssh 或 ssh-keygen，请先安装 OpenSSH 客户端（Windows 可在“可选功能”中启用）以建立安全隧道。" />
      )}
      {!auth.authenticated && auth.problem && auth.problem !== auth.adc.problem && <Alert tone="warn" text={auth.problem} />}

      {showSignIn && (
        <SignInCard
          auth={auth}
          settings={settings}
          authUrl={resolvedAuthUrl}
          pendingError={pendingError}
          pendingActive={pendingAuth}
          busyKey={busyKey}
          onRedetectAdc={onRedetectAdc}
          onSaveClient={onSaveClient}
          onStartOAuth={onStartOAuth}
          onSubmitRedirect={onSubmitRedirect}
          onCancel={onCancelAuth}
        />
      )}
    </section>
  );
}
