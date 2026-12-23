/**
 * Models in Xueness: what magpie's gateway offers, by provider, each one usable in a conversation. Every model wears
 * the emission lines of its own name, so models of one family look related at a glance.
 */
import { useMemo, useState } from "react";
import { Layers, MessageSquarePlus, RotateCw, Search, X } from "lucide-react";
import type { Model } from "./api";
import { GROUPS, UNNAMED, branchKey, type Branch } from "./dispersion";
import { Plate, lineColor } from "../../_shared/frontend/physics";
import { useTr } from "./i18n";
import { LoadState, fmtContext } from "./ui";

export type ModelsTabProps = {
  data: Model[] | null; loading: boolean; error: string | null; reload(): void;
  branches: readonly Branch[]; only: string | null; onOnly(key: string | null): void; onSelectModel?: (profileId: string) => void;
};

export function ModelsTab({ data, loading, error, reload, branches, only, onOnly, onSelectModel }: ModelsTabProps) {
  const { t, tf } = useTr();
  const [query, setQuery] = useState("");
  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase(), byKey = new Map<string, Model[]>();
    for (const model of data ?? []) {
      if (needle && !`${model.name} ${model.id} ${model.provider ?? ""}`.toLowerCase().includes(needle)) continue;
      const key = branchKey(model);
      if (only && key !== only) continue;
      byKey.set(key, [...byKey.get(key) ?? [], model]);
    }
    const order = (key: string): number => key === GROUPS ? -1 : key === UNNAMED ? 1 : 0;
    return [...byKey].sort((a, b) => order(a[0]) - order(b[0]) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([key, models]) => ({ key, models: models.sort((a, b) => a.name.localeCompare(b.name)) }));
  }, [data, query, only]);
  if (!data) return <LoadState loading={loading} error={error} data={data} retry={reload} />;
  const label = (key: string): string => key === GROUPS ? t("路由组") : key === UNNAMED ? t("未注明供应商") : key;
  const shown = sections.reduce((sum, section) => sum + section.models.length, 0);
  return <div className="xn-mp-stack">
    <div className="xn-mp-toolbar">
      <label className="xn-mp-search"><Search size={14} aria-hidden="true" />
        <input type="search" value={query} placeholder={t("搜索模型")} aria-label={t("搜索模型")} onChange={event => setQuery(event.currentTarget.value)} />
      </label>
      {only && <button type="button" className="xn-mp-btn xn-mp-only" onClick={() => onOnly(null)} aria-label={t("显示全部供应商")} title={t("显示全部供应商")}>{label(only)}<X size={12} aria-hidden="true" /></button>}
      <span className="xn-mp-toolbar__end">
        <span className="xn-mp-muted">{tf("{0} 个模型", [shown])}</span>
        <button type="button" className="xn-mp-btn" disabled={loading} onClick={reload}><RotateCw size={13} aria-hidden="true" />{t("刷新")}</button>
      </span>
    </div>
    {error && <p className="xn-mp-note" role="alert">{t(error)}</p>}
    {shown === 0
      ? <p className="xn-mp-muted xn-mp-pad">{data.length === 0 ? t("还没有模型。在「Magpie 控制台」里添加供应商或登录账号后，点「刷新」。") : t("没有匹配的模型。")}</p>
      : sections.map(section => {
        const nm = branches.find(branch => branch.key === section.key)?.nm ?? null;
        return <section key={section.key} className="xn-mp-family" aria-label={label(section.key)}>
          <h3><i aria-hidden="true" style={{ background: nm === null ? undefined : lineColor(nm) }} />{label(section.key)}<small>{section.models.length}</small></h3>
          <ul className="xn-mp-models">{section.models.map(model => <li key={model.id} className="xn-mp-model">
            <Plate name={model.id.split("/").pop() || model.name} height={18} />
            <strong title={model.name}>{model.group && <Layers size={13} aria-hidden="true" />}{model.name}</strong>
            <small className="xn-mp-mono" title={model.id}>{model.id}</small>
            <footer>
              <span className="xn-mp-muted" title={t("上下文窗口")}>{model.contextWindow === null ? "" : tf("上下文 {0}", [fmtContext(model.contextWindow)])}</span>
              {onSelectModel && <button type="button" className="xn-mp-btn" aria-label={`${t("在会话中使用")} · ${model.name}`} onClick={() => onSelectModel(model.profileId)}><MessageSquarePlus size={13} aria-hidden="true" />{t("使用")}</button>}
            </footer>
          </li>)}</ul>
        </section>;
      })}
    <p className="xn-mp-muted">{t("magpie 控制台里配置的模型和路由组会出现在这里，也会出现在会话的模型选择和「模型设置」里。")}</p>
  </div>;
}
