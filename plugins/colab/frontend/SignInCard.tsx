/** Google sign-in card: gcloud ADC and Xueness's own OAuth client, side by side. */
import { useEffect, useState, type FormEvent } from "react";
import { ExternalLink, KeyRound, RotateCw, Terminal } from "lucide-react";
import type { ColabAuthStatus, ColabSettings } from "./api";
import { useTr } from "./i18n";
import { Alert, CopyButton } from "./ui";

export type SignInCardProps = {
  auth: ColabAuthStatus;
  settings: ColabSettings;
  authUrl: string | null;
  pendingError: string | null;
  pendingActive: boolean;
  busyKey: string | null;
  onRedetectAdc: () => Promise<void>;
  onSaveClient: (clientId: string, clientSecret: string | null) => Promise<void>;
  onStartOAuth: () => Promise<void>;
  onSubmitRedirect: (redirectUrl: string) => Promise<boolean>;
  onCancel: () => Promise<void>;
};

export function SignInCard({
  auth,
  settings,
  authUrl,
  pendingError,
  pendingActive,
  busyKey,
  onRedetectAdc,
  onSaveClient,
  onStartOAuth,
  onSubmitRedirect,
  onCancel,
}: SignInCardProps) {
  const { t } = useTr();
  const [clientId, setClientId] = useState(settings.oauthClientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [redirectUrl, setRedirectUrl] = useState("");

  useEffect(() => {
    setClientId(settings.oauthClientId ?? "");
  }, [settings.oauthClientId]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    await onSaveClient(clientId.trim(), clientSecret.trim() || null);
    setClientSecret("");
  };

  const handleSubmitRedirect = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = redirectUrl.trim();
    if (!trimmed) return;
    if (await onSubmitRedirect(trimmed)) setRedirectUrl("");
  };

  return (
    <div className="xn-cb-signin" id="xn-cb-signin">
      <div className="xn-cb-card xn-cb-signin__method">
        <div className="xn-cb-oauth__title">
          <Terminal size={15} aria-hidden="true" />
          <h3>{t("gcloud 应用默认凭据（ADC）")}</h3>
        </div>
        <p className="xn-cb-muted">{t("在终端运行下面的命令登录（需要已安装 gcloud），然后点击「重新检测」。")}</p>
        <div className="xn-cb-cmd-row">
          <code>{auth.adcCommand}</code>
          <CopyButton text={auth.adcCommand} label={t("复制 gcloud 登录命令")} />
        </div>
        <div className="xn-cb-signin__row">
          <button
            type="button"
            className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
            disabled={busyKey === "adc-detect"}
            onClick={() => void onRedetectAdc()}
          >
            <RotateCw size={12} aria-hidden="true" />
            {t("重新检测")}
          </button>
          <span className="xn-cb-muted">
            {auth.adc.detected && !auth.adc.problem ? t("已找到 ADC 凭据文件") : t("未找到可用的 ADC 凭据")}
          </span>
        </div>
        {auth.adc.problem && <Alert tone="warn" text={auth.adc.problem} />}
      </div>

      <div className="xn-cb-card xn-cb-signin__method">
        <div className="xn-cb-oauth__title">
          <KeyRound size={15} aria-hidden="true" />
          <h3>{t("Xueness OAuth 客户端")}</h3>
        </div>
        <p className="xn-cb-muted">
          {t("填写你在 Google Cloud 注册的「桌面应用」OAuth 客户端。登录通过本机回环地址完成，不会借用 gcloud 的客户端。")}
        </p>
        <form className="xn-cb-signin__method" onSubmit={(e) => void handleSave(e)}>
          <label className="xn-cb-field">
            <span>{t("客户端 ID")}</span>
            <input
              type="text"
              className="xn-cb-mono-input"
              autoComplete="off"
              spellCheck={false}
              value={clientId}
              onChange={(e) => setClientId(e.currentTarget.value)}
            />
          </label>
          <label className="xn-cb-field">
            <span>{t("客户端密钥")}</span>
            <input
              type="password"
              className="xn-cb-mono-input"
              autoComplete="off"
              spellCheck={false}
              value={clientSecret}
              placeholder={settings.oauthClientSecretSet ? t("已保存（留空则不修改）") : ""}
              onChange={(e) => setClientSecret(e.currentTarget.value)}
            />
          </label>
          <div className="xn-cb-signin__row">
            <button
              type="submit"
              className="xn-cb-btn xn-cb-btn--sm"
              disabled={busyKey === "settings" || (!clientId.trim() && !clientSecret.trim())}
            >
              {t("保存")}
            </button>
            <button
              type="button"
              className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
              disabled={!auth.oauthConfigured || busyKey === "auth-start"}
              onClick={() => void onStartOAuth()}
            >
              {t("登录")}
            </button>
            {pendingActive && (
              <button type="button" className="xn-cb-btn xn-cb-btn--sm" disabled={busyKey === "auth-cancel"} onClick={() => void onCancel()}>
                {t("取消")}
              </button>
            )}
          </div>
        </form>

        {pendingActive && (
          <>
            {authUrl ? (
              <div className="xn-cb-signin__row">
                <a className="xn-cb-btn xn-cb-btn--primary" href={authUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={13} aria-hidden="true" />
                  {t("打开 Google 授权页面")}
                </a>
                <CopyButton text={authUrl} label={t("复制授权链接")} />
              </div>
            ) : (
              <p className="xn-cb-muted">{t("正在生成授权链接…")}</p>
            )}
            <form className="xn-cb-signin__method" onSubmit={(e) => void handleSubmitRedirect(e)}>
              <p className="xn-cb-muted">{t("若授权后浏览器没有自动完成，请把地址栏里的 http://127.0.0.1 开头的完整地址粘贴到这里：")}</p>
              <div className="xn-cb-signin__row">
                <input
                  type="text"
                  className="xn-cb-mono-input"
                  autoComplete="off"
                  spellCheck={false}
                  value={redirectUrl}
                  placeholder="http://127.0.0.1:…/callback?…"
                  disabled={busyKey === "auth-submit"}
                  onChange={(e) => setRedirectUrl(e.currentTarget.value)}
                />
                <button type="submit" className="xn-cb-btn xn-cb-btn--sm" disabled={!redirectUrl.trim() || busyKey === "auth-submit"}>
                  {busyKey === "auth-submit" ? t("正在验证…") : t("提交地址")}
                </button>
              </div>
            </form>
          </>
        )}
        {pendingError && <Alert tone="error" text={pendingError} />}
      </div>
    </div>
  );
}
