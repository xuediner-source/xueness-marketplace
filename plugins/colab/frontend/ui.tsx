/** Shared UI primitives for the Colab panel: alerts, pills, copy button, inline confirm, formatters. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CheckCircle2, Copy, Info, TriangleAlert, X } from "lucide-react";
import { useTr } from "./i18n";

export const errText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export function useAction() {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current?.abort();
  }, []);

  const run = useCallback(async <R,>(
    key: string,
    task: (signal: AbortSignal) => Promise<R>,
  ): Promise<R | undefined> => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return undefined;
    setBusyKey(key);
    setError(null);
    try {
      return await task(signal);
    } catch (cause) {
      if (!signal.aborted) setError(errText(cause));
      return undefined;
    } finally {
      if (!signal.aborted) setBusyKey((curr) => (curr === key ? null : curr));
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { busyKey, busy: busyKey !== null, error, run, clearError };
}

export type PillTone = "neutral" | "ok" | "warn" | "error" | "info" | "accent";

export function Pill({ tone = "neutral", children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={`xn-cb-pill xn-cb-pill--${tone}`}>{children}</span>;
}

export function Alert({
  text,
  tone = "error",
  onDismiss,
}: {
  text: string;
  tone?: "error" | "ok" | "info" | "warn";
  onDismiss?: () => void;
}) {
  const { t } = useTr();
  const Icon = tone === "ok" ? CheckCircle2 : tone === "info" ? Info : TriangleAlert;
  return (
    <div className={`xn-cb-alert xn-cb-alert--${tone}`} role={tone === "error" ? "alert" : "status"}>
      <Icon size={14} className="xn-cb-alert__icon" aria-hidden="true" />
      <span className="xn-cb-alert__body">{t(text)}</span>
      {onDismiss && (
        <button type="button" className="xn-cb-icon xn-cb-icon--sm" aria-label={t("关闭")} onClick={onDismiss}>
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function CopyButton({
  text,
  label,
  compact = false,
}: {
  text: string;
  label: string;
  compact?: boolean;
}) {
  const { t } = useTr();
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1600);
    } catch {
      /* clipboard unavailable in restricted contexts */
    }
  };

  if (compact) {
    return (
      <button type="button" className="xn-cb-icon" aria-label={label} title={done ? t("已复制") : label} onClick={() => void copy()}>
        {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      </button>
    );
  }
  return (
    <button type="button" className="xn-cb-btn xn-cb-btn--sm" aria-label={label} onClick={() => void copy()}>
      {done ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      {done ? t("已复制") : t("复制")}
    </button>
  );
}

export function InlineConfirm({
  message,
  confirmLabel,
  busy = false,
  danger = true,
  extra,
  onCancel,
  onConfirm,
}: {
  message: string;
  confirmLabel: string;
  busy?: boolean;
  danger?: boolean;
  extra?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTr();
  return (
    <div className="xn-cb-confirm" role="region" aria-label={confirmLabel}>
      <div className="xn-cb-confirm__copy">
        <p>{message}</p>
        {extra}
      </div>
      <div className="xn-cb-confirm__actions">
        <button type="button" className="xn-cb-btn xn-cb-btn--sm" disabled={busy} onClick={onCancel}>
          {t("取消")}
        </button>
        <button
          type="button"
          className={`xn-cb-btn xn-cb-btn--sm ${danger ? "xn-cb-btn--danger" : "xn-cb-btn--primary"}`}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

export function fmtContext(n: number | null | undefined): string {
  if (!n || n <= 0) return "";
  if (n >= 1_048_576 && n % 1_048_576 === 0) return `${n / 1_048_576}M`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1024 && n % 1024 === 0) return `${n / 1024}K`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

export function fmtElapsed(startedAt: string): string {
  const ms = Math.max(0, Date.now() - Date.parse(startedAt));
  if (!Number.isFinite(ms)) return "0s";
  const secs = Math.floor(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
}

export function fmtEngine(engine: string): string {
  if (engine === "ollama") return "Ollama";
  if (engine === "vllm") return "vLLM";
  if (engine === "llama" || engine === "llama-server") return "llama-server";
  if (engine === "strata") return "Strata";
  return engine;
}
