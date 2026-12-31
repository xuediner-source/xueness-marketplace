/** The top of the panel: what the gateway is doing, as a prism, with its address and the controls that change it. */
import { ExternalLink, Play, RotateCw, Square } from "lucide-react";
import type { Status, UsageReport } from "./api";
import { compact, type Branch } from "./dispersion";
import type { Photon } from "./flights";
import { PrismFigure } from "./PrismFigure";
import { useTr } from "./i18n";
import { Alert, CopyButton } from "./ui";

const LABEL = { stopped: "已停止", starting: "启动中", running: "运行中", stopping: "停止中", failed: "失败" } as const;

export type HeroProps = {
  status: Status; busy: boolean; error: string | null; branches: readonly Branch[]; photons: readonly Photon[]; open: number; usage: UsageReport | null;
  active: string | null; onPick(key: string | null): void;
  onStart(): void; onStop(): void; onRestart(): void; onConsole(): void;
};

export function GatewayHero({ status, busy, error, branches, photons, open, usage, active, onPick, onStart, onStop, onRestart, onConsole }: HeroProps) {
  const { t, tf } = useTr();
  const moving = status.state === "starting" || status.state === "stopping", running = status.state === "running";
  const version = status.version ?? status.update?.programVersion ?? status.bundledVersion;
  // The user's own magpie is opened, closed and set up in its own window.
  const theirs = status.source === "system", totals = running ? usage?.totals : undefined;
  const today = totals && totals.requests > 0 ? [tf("今天 {0} 次请求", [totals.requests.toLocaleString()]), tf("{0} tokens", [compact(totals.inputTokens + totals.outputTokens)]),
    totals.cost ? `$${totals.cost.toFixed(totals.cost < 1 ? 3 : 2)}` : ""].filter(Boolean).join(" · ") : "";
  return <section className="xn-mp-hero xn-ph-dark" aria-label={t("运行状态")}>
    <div className="xn-mp-hero__bar">
      <p className="xn-mp-hero__state" data-state={status.state} role="status"><i aria-hidden="true" /><strong>{t(LABEL[status.state])}</strong>
        <span>{tf(theirs ? "本机已安装的 magpie {0}" : "magpie {0}", [version])}</span></p>
      {!theirs && <div className="xn-mp-hero__actions">
        {running
          ? <>
            <button type="button" className="xn-mp-btn" disabled={busy || moving} onClick={onConsole} title={t("在系统浏览器中打开 magpie 控制台")}><ExternalLink size={13} aria-hidden="true" />{t("在浏览器中打开")}</button>
            <button type="button" className="xn-mp-btn" disabled={busy || moving} onClick={onRestart}><RotateCw size={13} aria-hidden="true" />{t("重启")}</button>
            <button type="button" className="xn-mp-btn" disabled={busy || moving} onClick={onStop}><Square size={13} aria-hidden="true" />{t("停止")}</button>
          </>
          : <button type="button" className="xn-mp-btn xn-mp-btn--lit" disabled={busy || moving} onClick={onStart}><Play size={13} aria-hidden="true" />{status.state === "failed" ? t("重试启动") : t("启动")}</button>}
      </div>}
    </div>
    <PrismFigure state={status.state} branches={branches} photons={photons} active={active} onPick={onPick} />
    <div className="xn-mp-hero__foot">
      <span className="xn-mp-hero__address"><small>{t("网关地址")}</small><code>{status.gatewayUrl}</code><CopyButton text={status.gatewayUrl} label={t("复制网关地址")} /></span>
      {(open > 0 || today) && <small className="xn-mp-hero__today">{[open > 0 ? tf("{0} 个请求在路上", [open]) : "", today].filter(Boolean).join(" · ")}</small>}
    </div>
    {error && <Alert text={error} />}
    {status.state === "failed" && <>
      {status.error && <Alert text={status.error} />}
      {status.log.length > 0 && <details className="xn-mp-log"><summary>{t("最近输出")}</summary><pre>{status.log.join("\n")}</pre></details>}
    </>}
  </section>;
}
