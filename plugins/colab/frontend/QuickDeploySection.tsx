/**
 * Quick Deploy section:
 * - Live 5-step DeployJobBanner
 * - Ranked picks for the GPU shape chosen in the level diagram (quality = capability × retention, then where the
 *   weights live and the context; generated from Xueness's model-fit ranking), one click to deploy
 * - Collapsible CustomDeployDrawer
 */
import { useEffect, useMemo, useState } from "react";
import { Cpu, Loader2, Rocket } from "lucide-react";
import type { ColabAccelerators, ColabDeployment, ColabJob, ColabModelPick, ColabPicksMeta, ColabPreset, ColabSession, ColabShape, DeployRequest } from "./api";
import { CustomDeployDrawer } from "./CustomDeployDrawer";
import { DeployJobBanner } from "./DeployJobBanner";
import { Plate } from "../../_shared/frontend/physics";
import { useTr, type Tr } from "./i18n";
import { Pill, fmtContext, fmtEngine } from "./ui";

export type QuickDeploySectionProps = {
  presets: ColabPreset[];
  /** The GPU shape to show picks for; absent from an older backend. */
  shape?: ColabShape;
  picksMeta?: ColabPicksMeta;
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

const RANK_GLYPHS = ["α", "β", "γ", "δ", "ε", "ζ", "η", "θ"];
const SHOWN = 3;
const RETENTION_LABEL: Record<string, string> = { measured: "实测", vendor_estimate: "厂商估计", estimate: "按位数估计", unknown: "未知" };

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

function noteText(note: ColabModelPick["notes"][number], { t, tf }: Tr): string | null {
  const p = note.params ?? {};
  switch (note.code) {
    case "strata_untested_on_colab": return t("Strata 还没在 Colab 上实测过；第一次启动要下载引擎和模型。");
    case "strata_kv": return tf("对话缓存用 {0} 格式，换更长的上下文。", [p["kv"]]);
    case "strata_ple_q8": return t("内存够，PLE 表用 Q8（更准，多下载约 10 GB）。");
    case "ram_assumed": return tf("Colab 没公布这一档的内存，按至少 {0} GiB 估算。", [p["gib"]]);
    case "coding_drop": return tf("编程代理任务损失 {0}%，高于平均。", [p["pct"]]);
    default: return null;
  }
}

/** Two measures of a pick: how good the model is after quantisation, and how much of the card it fills. */
function PickMeasures({ pick, best, shape, tr }: { pick: ColabModelPick; best: number; shape?: ColabShape; tr: Tr }) {
  const { t, tf } = tr, q = pick.quality, part = (value: number, of: number): string => `${Math.max(2, Math.min(100, (value / of) * 100))}%`;
  const known = q.score !== null && q.capability !== null && q.retention !== null;
  return (
    <dl className="xn-cb-measures">
      {known && (
        <div title={q.sources.map((s) => s.title).join("\n")}>
          <dt>{t("质量")}</dt>
          <dd className="xn-cb-measure">
            <span className="xn-cb-measure__track" aria-hidden="true"><i className="xn-cb-measure__was" style={{ width: part(q.capability!, best) }} /><i style={{ width: part(q.score!, best) }} /></span>
            <strong>{q.score!.toFixed(1)}</strong>
            <small>{tf("能力 {0} × 保留 {1}%（{2}）", [Number(q.capability!.toFixed(1)), Math.round(q.retention! * 100), t(RETENTION_LABEL[q.retentionBasis] ?? q.retentionBasis)])}</small>
          </dd>
        </div>
      )}
      <div>
        <dt>{t("显存")}</dt>
        <dd className="xn-cb-measure">
          <span className="xn-cb-measure__track" aria-hidden="true"><i style={{ width: part(pick.vramNeedGiB, shape?.vramGiB ?? pick.vramNeedGiB) }} /></span>
          <strong>{tf("{0} GiB", [Math.round(pick.vramNeedGiB * 10) / 10])}</strong>
          <small>{pick.placement === "resident" ? t("全部在显卡") : tf("{0} GiB 专家放内存（会慢一些）", [pick.spillGiB])}</small>
        </dd>
      </div>
    </dl>
  );
}

export function QuickDeploySection({
  presets,
  shape,
  picksMeta,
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
  const tr = useTr();
  const { t, tf, pick } = tr;
  const ranked = Boolean(shape) && presets.some((p) => p.pick);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [shape?.id]);
  const best = useMemo(() => Math.max(1, ...presets.map((p) => p.pick?.quality.capability ?? 0)), [presets]);
  const list = useMemo(
    () => (ranked ? presets.filter((p) => p.pick?.shape === shape?.id).sort((a, b) => (a.pick?.rank ?? 99) - (b.pick?.rank ?? 99)) : presets),
    [ranked, presets, shape?.id],
  );
  const visible = ranked && !showAll ? list.slice(0, SHOWN) : list;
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
          <h3>{ranked && shape ? tf("{0} 上的推荐模型", [pick(shape.label, shape.labelEn)]) : t("一键部署推荐模型")}</h3>
          <p className="xn-cb-muted">
            {ranked
              ? t("在上面的能级图里选 GPU 档位；这里按质量、显存与内存的放法和上下文长度排好序，点一下就创建运行时、部署并接入。")
              : t("选择适合你 Colab 算力等级的预设，自动创建 GPU、拉取模型并建立本机安全隧道。")}
          </p>
        </div>
      </div>

      <div className="xn-cb-preset-grid">
        {visible.map((preset) => {
          const isThisBusy = busyKey === `deploy:${preset.id}`;
          const p = preset.pick;
          const badge = p ? "" : pick(preset.badge ?? "", preset.badgeEn);
          const ctxLabel = fmtContext(preset.contextWindow);
          const notes = p ? p.notes.map((n) => noteText(n, tr)).filter((n): n is string => Boolean(n)) : [];
          return (
            <article key={preset.id} className="xn-cb-preset-card" data-rank={p?.rank}>
              <Plate name={preset.model.split("/").pop() || preset.model} height={20} />
              <div className="xn-cb-preset-card__top">
                {p && <span className="xn-cb-pick__rank xn-ph-formula" role="img" aria-label={tf("第 {0} 名", [p.rank])}>{RANK_GLYPHS[p.rank - 1] ?? p.rank}</span>}
                <div className="xn-cb-preset-card__name">
                  <h4>{pick(preset.title, preset.titleEn)}</h4>
                  <code title={preset.model}>{preset.model}</code>
                </div>
                {badge && <Pill tone="neutral">{badge}</Pill>}
              </div>
              {p && <PickMeasures pick={p} best={best} shape={shape} tr={tr} />}
              <div className="xn-cb-preset-card__body">
                <div className="xn-cb-preset-card__tags">
                  {!p && <span className="xn-cb-gpu-tag"><Cpu size={11} aria-hidden="true" />{preset.gpu}{preset.highMem ? ` · ${t("高内存")}` : ""}</span>}
                  <Pill tone="neutral">{fmtEngine(preset.engine)}</Pill>
                  {p && <Pill tone={p.verified ? "ok" : "neutral"}>{p.verified ? t("已实测") : t("未实测")}</Pill>}
                  <span className="xn-cb-muted">{p ? [tf("{0} 上下文", [ctxLabel]), tf("下载 {0}", [gb(p.downloadBytes)])].join(" · ") : pick(preset.subtitle, preset.subtitleEn)}</span>
                </div>
                {p?.verified && <p className="xn-cb-pick__note">{pick(p.verifiedNote ?? "", p.verifiedNoteEn)}</p>}
                {notes.map((n) => <p key={n} className="xn-cb-pick__note">{n}</p>)}
              </div>

              <div className="xn-cb-preset-card__foot">
                {!p && ctxLabel && <span className="xn-cb-muted">{tf("{0} 上下文", [ctxLabel])}</span>}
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

      {ranked && list.length > SHOWN && (
        <button type="button" className="xn-cb-link-btn" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("只看前三名") : tf("显示这一档全部 {0} 个", [list.length])}
        </button>
      )}

      {ranked && picksMeta && (
        <p className="xn-cb-pick__method">
          {t("排序 = 质量 × 放置系数 × 上下文系数。能力来自")}{" "}
          <a href={picksMeta.qualityScale.url} target="_blank" rel="noreferrer">{picksMeta.qualityScale.label}</a>
          {t("；保留率来自量化发布者的实测、厂商数据，或按每参数位数估计。这些不是 Xueness 的实测，只有标「已实测」的在 Colab 上跑过。")}
          {" "}{tf("数据日期 {0}", [picksMeta.qualityCheckedAt])}
        </p>
      )}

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
