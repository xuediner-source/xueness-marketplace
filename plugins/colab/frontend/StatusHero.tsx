/**
 * Top of the panel: what is ready (the SSH client, the Google account, compute units) in one line, over the GPU
 * shapes drawn as energy levels. The two sign-in methods open underneath while signed out.
 */
import { useEffect, useState } from "react";
import { LogOut, RotateCw } from "lucide-react";
import { extractAuthUrl, isAuthPending, type ColabStatus } from "./api";
import { LevelDiagram } from "./LevelDiagram";
import type { LevelState } from "./levels";
import { SignInCard } from "./SignInCard";
import { useTr } from "./i18n";
import { Alert, InlineConfirm } from "./ui";

/** Compute units as Colab reports them (many decimals) shown with at most two. */
function formatUnits(value: number | string): string {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? String(Math.round(number * 100) / 100) : String(value);
}

export type StatusHeroProps = {
  status: ColabStatus;
  levels: LevelState[];
  shapeId: string;
  onShape: (id: string) => void;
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
  levels,
  shapeId,
  onShape,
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
  const compute = [
    usage && usage.balance !== null && usage.balance !== undefined ? tf("{0} 算力单元", [formatUnits(usage.balance)]) : "",
    usage?.ratePerHour ? tf("约 {0}/时", [formatUnits(usage.ratePerHour)]) : "",
    activeModelsCount > 0 ? tf("{0} 个模型在线", [activeModelsCount]) : sessions.length > 0 ? tf("{0} 个运行时", [sessions.length]) : t("空闲"),
  ].filter(Boolean).join(" · ");

  return (
    <section className="xn-cb-hero" aria-label={t("准备状态")}>
      {!embedded && (
        <header className="xn-cb-head">
          <h2>{t("Google Colab 模型部署")}</h2>
          <p>{t("直接连接 Colab：创建 GPU 运行时、一键部署开源模型，并通过本机 SSH 隧道接入 Xueness 对话，也供 Agent 调用。")}</p>
        </header>
      )}

      <div className="xn-cb-plate xn-ph-dark">
        <div className="xn-cb-plate__bar">
          <ul className="xn-cb-ready">
            <li data-state={sshReady ? "ok" : "warn"} title={t("模型隧道需要 OpenSSH 客户端")}>
              <i aria-hidden="true" />{t("本机 SSH")}<small>{sshReady ? t("已就绪") : t("缺少 SSH")}</small>
            </li>
            <li data-state={auth.authenticated ? "ok" : pendingAuth ? "busy" : "off"}>
              <i aria-hidden="true" />{t("Google 账号")}
              <small title={auth.email ?? undefined}>{auth.authenticated ? [auth.email ?? t("已登录"), sourceLabel].filter(Boolean).join(" · ") : pendingAuth ? t("授权中") : t("未登录")}</small>
            </li>
            <li data-state={activeModelsCount > 0 ? "ok" : sessions.length > 0 ? "busy" : "off"}>
              <i aria-hidden="true" />{t("算力与连接")}<small>{compute}</small>
            </li>
          </ul>
          <div className="xn-cb-plate__actions">
            {auth.authenticated && (
              <>
                <button type="button" className="xn-cb-btn xn-cb-btn--sm" aria-expanded={signInOpen} onClick={() => setSignInOpen((v) => !v)}>
                  {signInOpen ? t("收起") : t("登录方式")}
                </button>
                <button type="button" className="xn-cb-btn xn-cb-btn--sm" disabled={busyKey === "logout"} onClick={() => setConfirmLogout((v) => !v)}>
                  <LogOut size={12} aria-hidden="true" />
                  {t("退出登录")}
                </button>
              </>
            )}
            <button type="button" className="xn-cb-btn xn-cb-btn--sm" disabled={refreshing} onClick={onRefresh}>
              <RotateCw size={12} className={refreshing ? "xn-cb-spin" : undefined} aria-hidden="true" />
              {refreshing ? t("刷新中…") : t("刷新")}
            </button>
          </div>
        </div>
        {levels.length > 0 && <LevelDiagram levels={levels} chosen={shapeId} onChoose={onShape} />}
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
