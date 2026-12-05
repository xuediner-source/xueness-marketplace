/** Guided 2-step Google Colab OAuth2 authorization card. */
import { useState, type FormEvent } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import type { AuthMode } from "./api";
import { useTr } from "./i18n";
import { Alert, CopyButton } from "./ui";

export type OAuthLoginCardProps = {
  authMode: AuthMode;
  authUrl: string | null;
  pendingError: string | null;
  busyKey: string | null;
  onSubmitAuth: (code: string) => Promise<boolean>;
  onCancelAuth: () => Promise<void>;
};

export function OAuthLoginCard({
  authMode,
  authUrl,
  pendingError,
  busyKey,
  onSubmitAuth,
  onCancelAuth,
}: OAuthLoginCardProps) {
  const { t } = useTr();
  const [codeInput, setCodeInput] = useState("");

  const handleSubmitCode = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = codeInput.trim();
    if (!trimmed) return;
    const ok = await onSubmitAuth(trimmed);
    if (ok) setCodeInput("");
  };

  return (
    <div className="xn-cb-card xn-cb-oauth">
      <div className="xn-cb-card__head">
        <div className="xn-cb-oauth__title">
          <KeyRound size={15} aria-hidden="true" />
          <h3>{t("两步完成 Google Colab 授权")}</h3>
        </div>
        <button
          type="button"
          className="xn-cb-btn xn-cb-btn--sm"
          disabled={busyKey === "auth-cancel"}
          onClick={() => void onCancelAuth()}
        >
          {t("取消")}
        </button>
      </div>

      {authMode === "adc" ? (
        <Alert
          tone="info"
          text="当前使用 ADC 模式，请在终端执行 gcloud auth application-default login 后刷新。"
        />
      ) : (
        <>
          <div className="xn-cb-oauth-step">
            <span className="xn-cb-step-num" aria-hidden="true">1</span>
            <div className="xn-cb-oauth-step__body">
              <p>{t("第一步：在浏览器中打开 Google 授权页并同意访问")}</p>
              {authUrl ? (
                <div className="xn-cb-oauth-step__actions">
                  <a
                    className="xn-cb-btn xn-cb-btn--primary"
                    href={authUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={13} aria-hidden="true" />
                    {t("打开 Google 授权页面")}
                  </a>
                  <CopyButton text={authUrl} label={t("复制授权链接")} />
                </div>
              ) : (
                <p className="xn-cb-muted">{t("正在生成授权链接…")}</p>
              )}
            </div>
          </div>

          <form className="xn-cb-oauth-step" onSubmit={(e) => void handleSubmitCode(e)}>
            <span className="xn-cb-step-num" aria-hidden="true">2</span>
            <div className="xn-cb-oauth-step__body">
              <p>{t("第二步：复制页面显示的授权码并粘贴到下方")}</p>
              <div className="xn-cb-oauth-code-row">
                <input
                  type="text"
                  className="xn-cb-mono-input"
                  autoComplete="off"
                  spellCheck={false}
                  value={codeInput}
                  placeholder={t("粘贴 Google 授权码…")}
                  disabled={busyKey === "auth-submit"}
                  onChange={(e) => setCodeInput(e.currentTarget.value)}
                />
                <button
                  type="submit"
                  className="xn-cb-btn xn-cb-btn--primary"
                  disabled={!codeInput.trim() || busyKey === "auth-submit"}
                >
                  {busyKey === "auth-submit" ? t("正在验证授权码…") : t("提交授权码")}
                </button>
              </div>
            </div>
          </form>
        </>
      )}

      {pendingError && <Alert tone="error" text={pendingError} />}
    </div>
  );
}
