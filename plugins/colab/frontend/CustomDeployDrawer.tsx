/** Collapsible Custom / Advanced Deploy drawer for power users. */
import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, Rocket, SlidersHorizontal } from "lucide-react";
import type { ColabEngine, ColabSession, DeployRequest } from "./api";
import { useTr } from "./i18n";
import { Alert } from "./ui";

const ACCELERATORS = [
  { id: "T4", kind: "gpu" as const, highMemOk: true },
  { id: "L4", kind: "gpu" as const, highMemOk: false },
  { id: "G4", kind: "gpu" as const, highMemOk: true },
  { id: "A100", kind: "gpu" as const, highMemOk: true },
  { id: "H100", kind: "gpu" as const, highMemOk: true },
  { id: "v5e1", kind: "tpu" as const, highMemOk: false },
  { id: "v6e1", kind: "tpu" as const, highMemOk: false },
  { id: "CPU", kind: "cpu" as const, highMemOk: true },
] as const;

const ENGINES: { id: ColabEngine; label: string; port: number; sample: string }[] = [
  { id: "ollama", label: "Ollama", port: 11434, sample: "qwen2.5:7b" },
  { id: "vllm", label: "vLLM", port: 8000, sample: "Qwen/Qwen2.5-7B-Instruct" },
  { id: "llama", label: "llama-server", port: 8080, sample: "bartowski/Qwen2.5-7B-Instruct-GGUF:Q4_K_M" },
];

const MODEL_RE = /^[a-zA-Z0-9._:/@-]{1,160}$/;
const SESSION_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export type CustomDeployDrawerProps = {
  sessions: ColabSession[];
  cliReady: boolean;
  authenticated: boolean;
  deploying: boolean;
  onDeploy: (req: DeployRequest) => Promise<void>;
  onRequireAuth: () => void;
};

export function CustomDeployDrawer({
  sessions,
  cliReady,
  authenticated,
  deploying,
  onDeploy,
  onRequireAuth,
}: CustomDeployDrawerProps) {
  const { t } = useTr();
  const [open, setOpen] = useState(false);
  const [runtimeMode, setRuntimeMode] = useState<"new" | "existing">("new");
  const [existingSession, setExistingSession] = useState("");
  const [accelerator, setAccelerator] = useState<string>("T4");
  const [highMem, setHighMem] = useState(false);
  const [sessionName, setSessionName] = useState("");
  const [engine, setEngine] = useState<ColabEngine>("ollama");
  const [modelId, setModelId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [remotePort, setRemotePort] = useState("11434");
  const [portEdited, setPortEdited] = useState(false);
  const [localPort, setLocalPort] = useState("");
  const [contextWindow, setContextWindow] = useState("8192");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.name === existingSession)) {
      setExistingSession(sessions[0]!.name);
    }
    if (sessions.length === 0 && runtimeMode === "existing") {
      setRuntimeMode("new");
    }
  }, [sessions, existingSession, runtimeMode]);

  const handleEngineChange = (next: ColabEngine) => {
    setEngine(next);
    if (!portEdited) {
      const meta = ENGINES.find((item) => item.id === next);
      if (meta) setRemotePort(String(meta.port));
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!authenticated) {
      onRequireAuth();
      return;
    }
    const cleanModel = modelId.trim();
    if (!MODEL_RE.test(cleanModel)) {
      setFormError(t("请输入有效的模型 ID（仅允许字母、数字及 . _ : / @ -）"));
      return;
    }
    const rPort = Number(remotePort);
    if (!Number.isInteger(rPort) || rPort < 1024 || rPort > 65535) {
      setFormError(t("端口号必须在 1024 到 65535 之间"));
      return;
    }
    let lPort: number | undefined;
    if (localPort.trim()) {
      const parsed = Number(localPort);
      if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
        setFormError(t("端口号必须在 1024 到 65535 之间"));
        return;
      }
      lPort = parsed;
    }
    let ctx: number | undefined;
    if (contextWindow.trim()) {
      const parsed = Number(contextWindow);
      if (!Number.isInteger(parsed) || parsed < 2048 || parsed > 131072) {
        setFormError(t("上下文窗口必须是 2048 到 131072 之间的整数"));
        return;
      }
      ctx = parsed;
    }
    const req: DeployRequest = {
      engine,
      model: cleanModel,
      remotePort: rPort,
      localPort: lPort,
      contextWindow: ctx,
      name: displayName.trim() || undefined,
    };

    if (runtimeMode === "existing") {
      if (!existingSession) {
        setFormError(t("请先选择一个已有的运行时"));
        return;
      }
      req.session = existingSession;
      req.createSession = false;
    } else {
      const cleanSession = sessionName.trim();
      if (cleanSession) {
        if (!SESSION_RE.test(cleanSession)) {
          setFormError(t("运行时名称仅支持字母、数字及 . _ -"));
          return;
        }
        req.session = cleanSession;
      }
      req.createSession = true;
      const accel = ACCELERATORS.find((a) => a.id === accelerator);
      if (accel?.kind === "gpu") req.gpu = accel.id;
      else if (accel?.kind === "tpu") req.tpu = accel.id;
      else if (accel?.kind === "cpu") req.gpu = null;
      if (highMem && accel?.highMemOk) req.highMem = true;
    }
    void onDeploy(req);
  };

  const currentAccel = ACCELERATORS.find((a) => a.id === accelerator);
  const currentEngineMeta = ENGINES.find((e) => e.id === engine) ?? ENGINES[0]!;

  return (
    <div className="xn-cb-card xn-cb-drawer">
      <button
        type="button"
        className="xn-cb-drawer__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="xn-cb-drawer__label">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>
            <strong>{t("自定义 / 高级部署")}</strong>
            <small className="xn-cb-muted">{t("按需指定 GPU/TPU、推理引擎、任意模型 ID、端口与上下文窗口。")}</small>
          </span>
        </span>
        {open ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
      </button>

      {open && (
        <form className="xn-cb-drawer__form" onSubmit={handleSubmit}>
          <div className="xn-cb-form-row">
            <div className="xn-cb-field">
              <span>{t("目标运行时")}</span>
              <div className="xn-cb-seg" role="group" aria-label={t("目标运行时")}>
                <button
                  type="button"
                  className={`xn-cb-seg__btn${runtimeMode === "new" ? " is-active" : ""}`}
                  onClick={() => setRuntimeMode("new")}
                >
                  {t("新建运行时")}
                </button>
                <button
                  type="button"
                  className={`xn-cb-seg__btn${runtimeMode === "existing" ? " is-active" : ""}`}
                  disabled={sessions.length === 0}
                  onClick={() => setRuntimeMode("existing")}
                >
                  {t("复用已有运行时")} ({sessions.length})
                </button>
              </div>
            </div>

            <div className="xn-cb-field">
              <span>{t("推理引擎")}</span>
              <div className="xn-cb-seg" role="group" aria-label={t("推理引擎")}>
                {ENGINES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`xn-cb-seg__btn${engine === item.id ? " is-active" : ""}`}
                    onClick={() => handleEngineChange(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {runtimeMode === "existing" ? (
            <label className="xn-cb-field">
              <span>{t("选择已有运行时")}</span>
              <select value={existingSession} onChange={(e) => setExistingSession(e.currentTarget.value)}>
                {sessions.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.hardware} · {s.shape})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="xn-cb-form-row xn-cb-form-row--top">
              <div className="xn-cb-field">
                <span>{t("加速器")}</span>
                <div className="xn-cb-chip-group" role="group" aria-label={t("加速器")}>
                  {ACCELERATORS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`xn-cb-choice${accelerator === item.id ? " is-active" : ""}`}
                      onClick={() => {
                        setAccelerator(item.id);
                        if (!item.highMemOk) setHighMem(false);
                      }}
                    >
                      {item.id}
                    </button>
                  ))}
                </div>
                <label className="xn-cb-check xn-cb-check--mt">
                  <input
                    type="checkbox"
                    checked={highMem}
                    disabled={!currentAccel?.highMemOk}
                    onChange={(e) => setHighMem(e.currentTarget.checked)}
                  />
                  <span>{t("高内存 (High-RAM)")}</span>
                </label>
              </div>
              <label className="xn-cb-field">
                <span>{t("运行时名称（可选）")}</span>
                <input
                  type="text"
                  value={sessionName}
                  placeholder={t("自动生成，如 colab-qwen")}
                  onChange={(e) => setSessionName(e.currentTarget.value)}
                />
              </label>
            </div>
          )}

          <div className="xn-cb-form-row">
            <label className="xn-cb-field">
              <span>{t("模型 ID")}</span>
              <input
                type="text"
                required
                className="xn-cb-mono-input"
                value={modelId}
                placeholder={currentEngineMeta.sample}
                onChange={(e) => setModelId(e.currentTarget.value)}
              />
            </label>
            <label className="xn-cb-field">
              <span>{t("显示名称（可选）")}</span>
              <input
                type="text"
                value={displayName}
                placeholder={t("默认使用模型 ID")}
                onChange={(e) => setDisplayName(e.currentTarget.value)}
              />
            </label>
          </div>

          <div className="xn-cb-form-row xn-cb-form-row--3">
            <label className="xn-cb-field">
              <span>{t("远程端口")}</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={remotePort}
                onChange={(e) => {
                  setPortEdited(true);
                  setRemotePort(e.currentTarget.value);
                }}
              />
            </label>
            <label className="xn-cb-field">
              <span>{t("本机端口（可选）")}</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={localPort}
                placeholder={t("自动分配")}
                onChange={(e) => setLocalPort(e.currentTarget.value)}
              />
            </label>
            <label className="xn-cb-field">
              <span>{t("上下文窗口")}</span>
              <input
                type="number"
                min={2048}
                max={131072}
                step={1024}
                value={contextWindow}
                onChange={(e) => setContextWindow(e.currentTarget.value)}
              />
            </label>
          </div>

          {formError && <Alert tone="error" text={formError} onDismiss={() => setFormError(null)} />}

          <div className="xn-cb-drawer__foot">
            <button type="submit" className="xn-cb-btn xn-cb-btn--primary" disabled={!cliReady || deploying}>
              <Rocket size={13} aria-hidden="true" />
              {authenticated ? t("开始部署并接入") : t("请先登录 Google Colab")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
