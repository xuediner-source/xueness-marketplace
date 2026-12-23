/** The program behind the gateway: which magpie Xueness uses, how it stays current, and what it may read. */
import { Download, RefreshCw, RotateCw } from "lucide-react";
import type { SettingsPatch, Status } from "./api";
import { useTr } from "./i18n";
import { Alert, Switch } from "./ui";

/** Another magpie reads the same subscription sign-ins, so each counts quota on its own. */
export const twoReaders = (status: Status): boolean => status.source === "own" && status.system?.running === true && status.accountDiscovery && status.state === "running";
/** The version the plugin's running copy changes to on its next start, when that is another one. */
export const waitingVersion = (status: Status): string | null =>
  status.source === "own" && status.state === "running" && status.version !== null && status.update && status.version !== status.update.programVersion ? status.update.programVersion : null;

export function ProgramCard({ status, busy, onSettings, onRestart }: { status: Status; busy: boolean; onSettings(patch: SettingsPatch): void; onRestart(): void }) {
  const { t, tf } = useTr();
  // An older plugin backend reports neither the installed magpie nor updates.
  const { source, system, update } = status, waiting = waitingVersion(status), theirs = source === "system";
  const moving = status.state === "starting" || status.state === "stopping";
  return <div className="xn-mp-stack">
    {source && system && update && (system.installed || theirs) && <fieldset className="xn-mp-card xn-mp-source" disabled={busy}>
      <legend>{t("使用哪一份 magpie")}</legend>
      <label data-checked={theirs || undefined}>
        <input type="radio" name="xn-mp-source" checked={theirs} disabled={!system.running && !theirs} onChange={() => onSettings({ source: "system" })} />
        <span><strong>{system.version ? tf("本机已安装的 magpie {0}", [system.version]) : t("本机已安装的 magpie")}</strong>
          <small>{system.running ? t("沿用你在 magpie 里已有的账号、密钥和路由组。Xueness 不会启动、关闭或修改它，更新也由它自己负责。") : t("它现在没有运行。打开它之后就能选用。")}</small></span>
      </label>
      <label data-checked={source === "own" || undefined}>
        <input type="radio" name="xn-mp-source" checked={source === "own"} onChange={() => onSettings({ source: "own" })} />
        <span><strong>{tf("Xueness 自带的 magpie {0}", [update.programVersion])}</strong>
          <small>{t("配置独立保存在 Xueness 里，账号和路由组要另外设置一次。")}</small></span>
      </label>
    </fieldset>}
    {twoReaders(status) && <p className="xn-mp-note" role="note">{t("现在有两份 magpie 在读取同一批订阅登录，额度会各算各的。建议改用本机那份，或关闭下面的「账号发现」。")}</p>}
    {!theirs && <section className="xn-mp-card xn-mp-settings">
      {update && <div className="xn-mp-setting">
        <Switch checked={update.auto} disabled={busy} label={t("跟随官方稳定版")} onChange={auto => onSettings({ autoUpdate: auto })} />
        <div>
          <strong>{t("跟随官方稳定版")}</strong>
          <p className="xn-mp-muted">{t("每天检查一次，验证官方签名后在后台下载，下次启动 magpie 时换上。新版启动不了会自动退回上一版。")}</p>
          {update.error && <Alert text={update.error} />}
        </div>
        <div className="xn-mp-setting__end">
          {update.updating ? <span className="xn-mp-muted" role="status">{t("正在下载新版…")}</span>
            : waiting ? <button type="button" className="xn-mp-btn xn-mp-btn--primary" disabled={busy} onClick={onRestart}><RotateCw size={13} aria-hidden="true" />{tf("重启以换上 {0}", [waiting])}</button>
            : update.available ? <button type="button" className="xn-mp-btn xn-mp-btn--primary" disabled={busy} onClick={() => onSettings({ update: "install" })}><Download size={13} aria-hidden="true" />{tf("更新到 {0}", [update.available])}</button>
            : <button type="button" className="xn-mp-btn" disabled={busy} onClick={() => onSettings({ update: "check" })}><RefreshCw size={13} aria-hidden="true" />{t("检查更新")}</button>}
          {!update.updating && !waiting && !update.available && update.checkedAt && <small className="xn-mp-muted">{tf("{0} 已是最新", [update.programVersion])}</small>}
        </div>
      </div>}
      <div className="xn-mp-setting">
        <Switch checked={status.accountDiscovery} disabled={busy || moving} label={t("账号发现")} onChange={value => onSettings({ accountDiscovery: value })} />
        <div>
          <strong>{t("账号发现")}</strong>
          <p className="xn-mp-muted">{t("读取你本机已登录的命令行工具账号，订阅登录也需要它；关闭后无法登录订阅账号。它和 magpie 控制台「设置 › 隐私」里的「订阅账号」是同一个开关。")}</p>
        </div>
      </div>
    </section>}
    {theirs && <p className="xn-mp-muted">{t("供应商、密钥、账号和路由组都在你安装的 magpie 里设置，改好后回到「在 Xueness 中使用」点「刷新」。")}</p>}
  </div>;
}
