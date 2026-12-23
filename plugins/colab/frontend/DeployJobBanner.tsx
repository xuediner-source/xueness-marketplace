/** A deployment under way: its five stages on one line, then what to do when it is done or failed. */
import { useEffect, useState } from "react";
import { Check, Loader2, MessageSquare, RotateCw, TriangleAlert, X } from "lucide-react";
import type { ColabDeployment, ColabJob } from "./api";
import { useTr } from "./i18n";
import { Alert, Pill, fmtElapsed, fmtEngine } from "./ui";

const STEPS = [
  { id: "creating_runtime", label: "创建运行时" },
  { id: "deploying_server", label: "部署模型服务" },
  { id: "opening_tunnel", label: "建立 SSH 隧道" },
  { id: "probing_models", label: "探测模型接口" },
  { id: "ready", label: "接入完成" },
] as const;

function stepIndexOf(step: string): number {
  const idx = STEPS.findIndex((item) => item.id === step);
  return idx >= 0 ? idx : 0;
}

export type DeployJobBannerProps = {
  job: ColabJob;
  deployment?: ColabDeployment;
  busy: boolean;
  onRetry: (job: ColabJob) => Promise<void>;
  onDismiss: (jobId: string) => void;
  onSelectModel?: (profileId: string) => void;
};

export function DeployJobBanner({
  job,
  deployment,
  busy,
  onRetry,
  onDismiss,
  onSelectModel,
}: DeployJobBannerProps) {
  const { t, tf } = useTr();
  const [, setTick] = useState(0);
  const isRunning = job.status === "running";

  // Live elapsed timer ONLY while actively deploying and tab is visible.
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setTick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const effectiveStep = job.status === "error" && job.failedStep ? job.failedStep : job.step;
  const currentIdx = job.status === "done" ? STEPS.length : stepIndexOf(effectiveStep);

  return (
    <div
      className={`xn-cb-card xn-cb-job xn-cb-job--${job.status}`}
      role="status"
      aria-label={t("部署进度")}
    >
      <div className="xn-cb-job__head">
        <div className="xn-cb-job__title">
          {isRunning ? (
            <Loader2 size={15} className="xn-cb-spin" aria-hidden="true" />
          ) : job.status === "done" ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <TriangleAlert size={15} aria-hidden="true" />
          )}
          <strong>
            {isRunning ? t("正在部署模型") : job.status === "done" ? t("部署完成") : t("部署失败")}
          </strong>
          <span className="xn-cb-mono">{job.model}</span>
          {(job.gpu || job.tpu) && <Pill tone="info">{job.gpu ?? job.tpu}</Pill>}
          <Pill tone="neutral">{fmtEngine(job.engine)}</Pill>
        </div>

        <div className="xn-cb-job__meta">
          {isRunning && (
            <span className="xn-cb-muted">{tf("已用时 {0}", [fmtElapsed(job.startedAt)])}</span>
          )}
          {job.status === "done" && deployment && onSelectModel && (
            <button
              type="button"
              className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
              onClick={() => onSelectModel(deployment.profileId)}
            >
              <MessageSquare size={12} aria-hidden="true" />
              {t("立即在对话中使用")}
            </button>
          )}
          {job.status === "error" && (
            <button
              type="button"
              className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
              disabled={busy}
              onClick={() => void onRetry(job)}
            >
              <RotateCw size={12} aria-hidden="true" />
              {t("重试部署")}
            </button>
          )}
          {!isRunning && (
            <button
              type="button"
              className="xn-cb-icon"
              aria-label={t("关闭")}
              onClick={() => onDismiss(job.id)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <ol className="xn-cb-stepper" style={{ ["--done" as string]: Math.min(currentIdx, STEPS.length - 1) / (STEPS.length - 1) }}>
        {STEPS.map((step, index) => {
          const isDone = job.status === "done" || index < currentIdx;
          const isCurrent = job.status !== "done" && index === currentIdx;
          const isErrorStep = job.status === "error" && isCurrent;
          const stateClass = isErrorStep
            ? "is-error"
            : isDone
              ? "is-done"
              : isCurrent
                ? "is-active"
                : "is-pending";
          return (
            <li key={step.id} className={`xn-cb-step ${stateClass}`}>
              <span className="xn-cb-step__dot" aria-hidden="true">
                {isDone ? <Check size={11} /> : isErrorStep ? <X size={11} /> : index + 1}
              </span>
              <span className="xn-cb-step__label">{t(step.label)}</span>
            </li>
          );
        })}
      </ol>

      {job.message && job.status !== "error" && <p className="xn-cb-job__msg">{job.message}</p>}
      {job.status === "error" && job.error && <Alert tone="error" text={job.error} />}
    </div>
  );
}
