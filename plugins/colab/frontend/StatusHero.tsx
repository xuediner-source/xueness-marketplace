/**
 * Top header and compact 3-card Readiness Strip:
 * 1) Colab CLI (version, SSH check, expandable install & custom path card)
 * 2) Google Account (signed-in email + inline logout confirm, or guided 2-step OAuth card)
 * 3) Compute & Connections (active models, active runtimes, compute units balance)
 */
import { useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Cloud,
  Cpu,
  LogIn,
  LogOut,
  RotateCw,
  Settings2,
  Terminal,
  TriangleAlert,
  UserCheck,
} from "lucide-react";
import { extractAuthUrl, isAuthPending, type AuthMode, type ColabStatus } from "./api";
import { OAuthLoginCard } from "./OAuthLoginCard";
import { useTr } from "./i18n";
import { Alert, CopyButton, InlineConfirm, Pill } from "./ui";

export type StatusHeroProps = {
  status: ColabStatus;
  embedded?: boolean;
  refreshing: boolean;
  busyKey: string | null;
  authUrl: string | null;
  authOpen: boolean;
  onRefresh: () => void;
  onSaveSettings: (binary: string | null, authMode: AuthMode) => Promise<void>;
  onStartAuth: () => Promise<void>;
  onSubmitAuth: (code: string) => Promise<boolean>;
  onCancelAuth: () => Promise<void>;
  onLogout: () => Promise<void>;
};

export function StatusHero({
  status,
  embedded,
  refreshing,
  busyKey,
  authUrl,
  authOpen,
  onRefresh,
  onSaveSettings,
  onStartAuth,
  onSubmitAuth,
  onCancelAuth,
  onLogout,
}: StatusHeroProps) {
  const { t, tf } = useTr();
  const { cli, settings, auth, usage, deployments, sessions } = status;
  const cliReady = cli.installed && cli.minVersionOk;
  const sshReady = cli.sshAvailable && cli.sshKeygenAvailable;
  const pendingAuth = isAuthPending(auth);
  const resolvedAuthUrl = authUrl ?? extractAuthUrl(auth);
  const pendingError =
    auth.pending && typeof auth.pending === "object" ? auth.pending.error ?? null : null;

  const [setupOpen, setSetupOpen] = useState(!cliReady);
  const [binaryInput, setBinaryInput] = useState(settings.colabBinary ?? "");
  const [authModeInput, setAuthModeInput] = useState<AuthMode>(settings.authMode);
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    setBinaryInput(settings.colabBinary ?? "");
    setAuthModeInput(settings.authMode);
  }, [settings.colabBinary, settings.authMode]);

  useEffect(() => {
    if (!cliReady) setSetupOpen(true);
  }, [cliReady]);

  useEffect(() => {
    if (auth.authenticated) setConfirmLogout(false);
  }, [auth.authenticated]);

  const activeModelsCount = deployments.filter((d) => d.tunnelState === "connected").length;
  const showOAuthCard = !auth.authenticated && (authOpen || pendingAuth);

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = binaryInput.trim();
    await onSaveSettings(trimmed ? trimmed : null, authModeInput);
  };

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
              <p>{t("一键在 Colab GPU 运行时部署开源模型，通过本机 SSH 隧道直连 Xueness 对话。")}</p>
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

      {/* Compact 3-pill Readiness Strip */}
      <div className="xn-cb-readiness">
        <div className={`xn-cb-pill-card${!cliReady ? " xn-cb-pill-card--warn" : ""}`}>
          <div className="xn-cb-pill-card__top">
            <span className="xn-cb-pill-card__label">
              <Terminal size={14} aria-hidden="true" />
              {t("Colab CLI")}
            </span>
            {cliReady ? (
              <Pill tone="ok">
                <CheckCircle2 size={11} aria-hidden="true" />
                {cli.version ? `v${cli.version.replace(/^v/i, "")}` : t("已就绪")}
              </Pill>
            ) : (
              <Pill tone="warn">
                <TriangleAlert size={11} aria-hidden="true" />
                {cli.installed ? t("版本过低") : t("未安装")}
              </Pill>
            )}
          </div>
          <div className="xn-cb-pill-card__bottom">
            <span className="xn-cb-muted">
              {cliReady ? (sshReady ? t("SSH 就绪") : t("缺少 SSH")) : t("需要 >= 0.8.1")}
            </span>
            <button
              type="button"
              className="xn-cb-link-btn"
              aria-expanded={setupOpen}
              onClick={() => setSetupOpen((open) => !open)}
            >
              <Settings2 size={12} aria-hidden="true" />
              {setupOpen ? t("收起") : cliReady ? t("配置") : t("安装指引")}
            </button>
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
            ) : pendingAuth || authOpen ? (
              <Pill tone="info">{t("授权中")}</Pill>
            ) : (
              <Pill tone="neutral">{t("未登录")}</Pill>
            )}
          </div>
          {auth.authenticated ? (
            <div className="xn-cb-pill-card__account-body">
              <span className="xn-cb-account-email" title={auth.email ?? undefined}>
                {auth.email ?? auth.provider ?? t("已登录")}
              </span>
              <div className="xn-cb-pill-card__bottom">
                <span className="xn-cb-muted">
                  {auth.expiresIn ? tf("有效期 {0}", [auth.expiresIn]) : settings.authMode.toUpperCase()}
                </span>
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
              <span className="xn-cb-muted">
                {auth.expiresIn ? tf("有效期 {0}", [auth.expiresIn]) : settings.authMode.toUpperCase()}
              </span>
              <button
                type="button"
                className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
                disabled={!cliReady || busyKey === "auth-start"}
                onClick={() => void onStartAuth()}
              >
                <LogIn size={12} aria-hidden="true" />
                {showOAuthCard ? t("继续授权") : t("登录 Google Colab")}
              </button>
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
              {activeModelsCount > 0 ? tf("{0} 个模型在线", [activeModelsCount]) : t("空闲")}
            </Pill>
          </div>
          <div className="xn-cb-pill-card__bottom">
            <span className="xn-cb-muted">
              {usage && usage.balance !== null && usage.balance !== undefined
                ? tf("{0} 算力单元", [usage.balance])
                : deployments.length > 0
                  ? tf("{0} 个运行时", [sessions.length])
                  : t("暂无在线模型")}
            </span>
            <span className="xn-cb-chip">
              {usage?.ratePerHour ? tf("约 {0}/时", [usage.ratePerHour]) : tf("{0} 个运行时", [sessions.length])}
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

      {cliReady && !sshReady && (
        <Alert tone="warn" text="未检测到本机 ssh 或 ssh-keygen，请先安装 OpenSSH 客户端以建立安全隧道。" />
      )}

      {setupOpen && (
        <div className="xn-cb-card xn-cb-setup">
          <div className="xn-cb-card__head">
            <div>
              <h3>{t("安装或升级 google-colab-cli")}</h3>
              <p className="xn-cb-muted">
                {t("在终端执行以下任一命令安装官方 CLI（需要 Python 3.12+ 与 >= 0.8.1），完成后点击「重新检测」。")}
              </p>
            </div>
          </div>

          <div className="xn-cb-cmd-list">
            <div className="xn-cb-cmd-row">
              <Pill tone="accent">{t("推荐")}</Pill>
              <code>{cli.installCommands.uv}</code>
              <CopyButton text={cli.installCommands.uv} label={t("复制 uv 安装命令")} />
            </div>
            <div className="xn-cb-cmd-row">
              <Pill tone="neutral">{t("备选")}</Pill>
              <code>{cli.installCommands.pip}</code>
              <CopyButton text={cli.installCommands.pip} label={t("复制 pip 安装命令")} />
            </div>
          </div>

          <form className="xn-cb-settings-form" onSubmit={(e) => void handleSaveSettings(e)}>
            <label className="xn-cb-field">
              <span>{t("自定义 CLI 路径（可选）")}</span>
              <input
                type="text"
                value={binaryInput}
                placeholder={cli.binary ?? t("留空则自动从 PATH 与常见安装目录查找")}
                onChange={(e) => setBinaryInput(e.currentTarget.value)}
              />
            </label>
            <label className="xn-cb-field">
              <span>{t("认证方式")}</span>
              <select value={authModeInput} onChange={(e) => setAuthModeInput(e.currentTarget.value as AuthMode)}>
                <option value="oauth2">{t("OAuth2（推荐，免装 gcloud）")}</option>
                <option value="adc">{t("ADC（gcloud 应用默认凭据）")}</option>
              </select>
            </label>
            <div className="xn-cb-settings-form__actions">
              <button type="submit" className="xn-cb-btn xn-cb-btn--primary" disabled={busyKey === "settings"}>
                {t("保存并重新检测")}
              </button>
            </div>
          </form>
        </div>
      )}

      {showOAuthCard && (
        <OAuthLoginCard
          authMode={settings.authMode}
          authUrl={resolvedAuthUrl}
          pendingError={pendingError}
          busyKey={busyKey}
          onSubmitAuth={onSubmitAuth}
          onCancelAuth={onCancelAuth}
        />
      )}
    </section>
  );
}
