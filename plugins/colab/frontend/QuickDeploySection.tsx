/**
 * Quick Deploy section:
 * - Live 5-step DeployJobBanner
 * - Responsive Recommended One-Click Presets Grid
 * - Collapsible CustomDeployDrawer
 */
import { Cpu, Loader2, Rocket, Sparkles } from "lucide-react";
import type { ColabAccelerators, ColabDeployment, ColabJob, ColabPreset, ColabSession, DeployRequest } from "./api";
import { CustomDeployDrawer } from "./CustomDeployDrawer";
import { DeployJobBanner } from "./DeployJobBanner";
import { useTr } from "./i18n";
import { Pill, fmtContext, fmtEngine } from "./ui";

export type QuickDeploySectionProps = {
  presets: ColabPreset[];
  accelerators: ColabAccelerators;
  sessions: ColabSession[];
  deployments: ColabDeployment[];
  activeJob: ColabJob | null;
  sshReady: boolean;
  authenticated: boolean;
  busyKey: string | null;
  onDeploy: (req: DeployRequest) => Promise<void>;
  onRetryJob: (job: ColabJob) => Promise<void>;
  onDismissJob: (jobId: string) => void;
  onRequireAuth: () => void;
  onSelectModel?: (profileId: string) => void;
};

export function QuickDeploySection({
  presets,
  accelerators,
  sessions,
  deployments,
  activeJob,
  sshReady,
  authenticated,
  busyKey,
  onDeploy,
  onRetryJob,
  onDismissJob,
  onRequireAuth,
  onSelectModel,
}: QuickDeploySectionProps) {
  const { t, tf, pick } = useTr();
  const deployingAny = Boolean(activeJob?.status === "running" || busyKey?.startsWith("deploy"));
  const jobDeployment = activeJob?.deploymentId
    ? deployments.find((d) => d.id === activeJob.deploymentId)
    : undefined;

  const handlePresetClick = (preset: ColabPreset) => {
    if (!authenticated) {
      onRequireAuth();
      return;
    }
    void onDeploy({
      presetId: preset.id,
      createSession: true,
      engine: preset.engine,
      model: preset.model,
      gpu: preset.gpu,
      highMem: Boolean(preset.highMem),
      remotePort: preset.remotePort,
      contextWindow: preset.contextWindow ?? undefined,
      name: pick(preset.title, preset.titleEn),
    });
  };

  return (
    <section className="xn-cb-section" aria-label={t("一键部署推荐模型")}>
      {activeJob && (
        <DeployJobBanner
          job={activeJob}
          deployment={jobDeployment}
          busy={deployingAny}
          onRetry={onRetryJob}
          onDismiss={onDismissJob}
          onSelectModel={onSelectModel}
        />
      )}

      <div className="xn-cb-section__head">
        <div>
          <h3>{t("一键部署推荐模型")}</h3>
          <p className="xn-cb-muted">
            {t("选择适合你 Colab 算力等级的预设，自动创建 GPU、拉取模型并建立本机安全隧道。")}
          </p>
        </div>
      </div>

      <div className="xn-cb-preset-grid">
        {presets.map((preset) => {
          const isThisBusy = busyKey === `deploy:${preset.id}`;
          const badge = pick(preset.badge ?? "", preset.badgeEn);
          const ctxLabel = fmtContext(preset.contextWindow);
          return (
            <article key={preset.id} className="xn-cb-preset-card">
              <div className="xn-cb-preset-card__top">
                <div className="xn-cb-preset-card__tags">
                  <span className="xn-cb-gpu-tag">
                    <Cpu size={11} aria-hidden="true" />
                    {preset.gpu}
                  </span>
                  <Pill tone="neutral">{fmtEngine(preset.engine)}</Pill>
                </div>
                {badge && (
                  <Pill tone="accent">
                    <Sparkles size={10} aria-hidden="true" />
                    {badge}
                  </Pill>
                )}
              </div>

              <div className="xn-cb-preset-card__body">
                <h4>{pick(preset.title, preset.titleEn)}</h4>
                <code className="xn-cb-preset-card__model">{preset.model}</code>
                <p className="xn-cb-muted">{pick(preset.subtitle, preset.subtitleEn)}</p>
              </div>

              <div className="xn-cb-preset-card__foot">
                {ctxLabel && <span className="xn-cb-muted">{tf("{0} 上下文", [ctxLabel])}</span>}
                <button
                  type="button"
                  className={`xn-cb-btn xn-cb-btn--full ${authenticated ? "xn-cb-btn--primary" : ""}`}
                  disabled={!sshReady || deployingAny}
                  onClick={() => handlePresetClick(preset)}
                >
                  {isThisBusy ? (
                    <>
                      <Loader2 size={13} className="xn-cb-spin" aria-hidden="true" />
                      {t("部署中…")}
                    </>
                  ) : !authenticated ? (
                    t("请先登录 Google Colab")
                  ) : (
                    <>
                      <Rocket size={13} aria-hidden="true" />
                      {t("一键部署并接入")}
                    </>
                  )}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <CustomDeployDrawer
        accelerators={accelerators}
        sessions={sessions}
        sshReady={sshReady}
        authenticated={authenticated}
        deploying={deployingAny}
        onDeploy={onDeploy}
        onRequireAuth={onRequireAuth}
      />
    </section>
  );
}
