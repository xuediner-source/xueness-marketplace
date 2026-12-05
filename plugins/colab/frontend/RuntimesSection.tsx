/** Collapsible Colab Cloud Runtimes management panel with inline create and stop confirmation. */
import { useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, Cpu, ExternalLink, Plus, Power, Server } from "lucide-react";
import type { ColabSession, CreateSessionRequest } from "./api";
import { useTr } from "./i18n";
import { InlineConfirm, Pill, type PillTone } from "./ui";

const ACCELS = [
  { id: "T4", kind: "gpu" as const, highMemOk: true },
  { id: "L4", kind: "gpu" as const, highMemOk: false },
  { id: "G4", kind: "gpu" as const, highMemOk: true },
  { id: "A100", kind: "gpu" as const, highMemOk: true },
  { id: "H100", kind: "gpu" as const, highMemOk: true },
  { id: "v5e1", kind: "tpu" as const, highMemOk: false },
  { id: "v6e1", kind: "tpu" as const, highMemOk: false },
] as const;

export type RuntimesSectionProps = {
  sessions: ColabSession[];
  defaultOpen: boolean;
  cliReady: boolean;
  authenticated: boolean;
  busyKey: string | null;
  onCreateSession: (req: CreateSessionRequest) => Promise<boolean>;
  onStopSession: (name: string) => Promise<void>;
};

export function RuntimesSection({
  sessions,
  defaultOpen,
  cliReady,
  authenticated,
  busyKey,
  onCreateSession,
  onStopSession,
}: RuntimesSectionProps) {
  const { t } = useTr();
  const [open, setOpen] = useState(defaultOpen);
  const [newOpen, setNewOpen] = useState(false);
  const [accel, setAccel] = useState("T4");
  const [highMem, setHighMem] = useState(false);
  const [name, setName] = useState("");
  const [confirmStopName, setConfirmStopName] = useState<string | null>(null);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const item = ACCELS.find((a) => a.id === accel);
    const ok = await onCreateSession({
      name: name.trim() || undefined,
      gpu: item?.kind === "gpu" ? item.id : undefined,
      tpu: item?.kind === "tpu" ? item.id : undefined,
      highMem: highMem && Boolean(item?.highMemOk),
    });
    if (ok) {
      setName("");
      setNewOpen(false);
    }
  };

  return (
    <section className="xn-cb-card xn-cb-runtimes" aria-label={t("Colab 云端运行时")}>
      <div className="xn-cb-runtimes__bar">
        <button
          type="button"
          className="xn-cb-drawer__toggle xn-cb-drawer__toggle--flush"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="xn-cb-drawer__label">
            <Server size={14} aria-hidden="true" />
            <span>
              <strong>
                {t("Colab 云端运行时")}{" "}
                <Pill tone={sessions.length > 0 ? "info" : "neutral"}>{sessions.length}</Pill>
              </strong>
              <small className="xn-cb-muted">{t("随时查看并关闭闲置 GPU，避免浪费算力配额。")}</small>
            </span>
          </span>
          {open ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
        </button>

        {cliReady && authenticated && (
          <button
            type="button"
            className="xn-cb-btn xn-cb-btn--sm"
            onClick={() => {
              setOpen(true);
              setNewOpen((v) => !v);
            }}
          >
            <Plus size={12} aria-hidden="true" />
            {t("新建空运行时")}
          </button>
        )}
      </div>

      {open && (
        <div className="xn-cb-runtimes__body">
          {newOpen && (
            <form className="xn-cb-mini-form" onSubmit={(e) => void handleCreate(e)}>
              <div className="xn-cb-chip-group" role="group" aria-label={t("加速器")}>
                {ACCELS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`xn-cb-choice${accel === item.id ? " is-active" : ""}`}
                    onClick={() => {
                      setAccel(item.id);
                      if (!item.highMemOk) setHighMem(false);
                    }}
                  >
                    {item.id}
                  </button>
                ))}
              </div>
              <div className="xn-cb-mini-form__row">
                <input
                  type="text"
                  value={name}
                  placeholder={t("运行时名称（可选）")}
                  onChange={(e) => setName(e.currentTarget.value)}
                />
                <label className="xn-cb-check">
                  <input
                    type="checkbox"
                    checked={highMem}
                    disabled={!ACCELS.find((a) => a.id === accel)?.highMemOk}
                    onChange={(e) => setHighMem(e.currentTarget.checked)}
                  />
                  <span>{t("高内存 (High-RAM)")}</span>
                </label>
                <button
                  type="submit"
                  className="xn-cb-btn xn-cb-btn--primary xn-cb-btn--sm"
                  disabled={busyKey === "create-session"}
                >
                  {busyKey === "create-session" ? t("正在创建…") : t("创建运行时并启动")}
                </button>
              </div>
            </form>
          )}

          {sessions.length === 0 ? (
            <p className="xn-cb-muted xn-cb-pad">{t("当前没有运行中的 Colab 运行时。")}</p>
          ) : (
            <ul className="xn-cb-runtime-rows">
              {sessions.map((session) => {
                const stopping = confirmStopName === session.name;
                const upper = (session.status ?? "").toUpperCase();
                const tone: PillTone = upper.startsWith("BUSY") ? "info" : upper === "IDLE" ? "ok" : "neutral";
                const statusText = upper.startsWith("BUSY")
                  ? t("执行中")
                  : upper === "IDLE"
                    ? t("空闲中")
                    : session.status || t("待部署");
                return (
                  <li key={session.name} className="xn-cb-runtime-row">
                    <div className="xn-cb-runtime-row__main">
                      <div className="xn-cb-runtime-row__id">
                        <strong>{session.name}</strong>
                        <span className="xn-cb-gpu-tag">
                          <Cpu size={11} aria-hidden="true" />
                          {session.hardware}
                        </span>
                        <span className="xn-cb-chip">{session.shape}</span>
                        <Pill tone={tone}>{statusText}</Pill>
                      </div>
                      <div className="xn-cb-runtime-row__actions">
                        {session.url && (
                          <a
                            className="xn-cb-btn xn-cb-btn--sm"
                            href={session.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <ExternalLink size={12} aria-hidden="true" />
                            {t("在 Colab 中打开")}
                          </a>
                        )}
                        <button
                          type="button"
                          className="xn-cb-btn xn-cb-btn--sm"
                          disabled={busyKey === `stop-session:${session.name}`}
                          onClick={() => setConfirmStopName(stopping ? null : session.name)}
                        >
                          <Power size={12} aria-hidden="true" />
                          {t("停止运行时")}
                        </button>
                      </div>
                    </div>

                    {stopping && (
                      <InlineConfirm
                        message={t("确认停止此云端运行时？未保存的内存状态将丢失，关联隧道也会断开。")}
                        confirmLabel={t("确认停止")}
                        busy={busyKey === `stop-session:${session.name}`}
                        onCancel={() => setConfirmStopName(null)}
                        onConfirm={() => {
                          void onStopSession(session.name).then(() => setConfirmStopName(null));
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
