/**
 * The model monitor's panel: which model each response came back with, next to the one that was asked for. Equal
 * comparisons are one row, however often they were seen; the timeline above keeps the order they happened in.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, RefreshCw, Search, Trash2 } from 'lucide-react';
import { get, post } from '@xueness/host';
import { useTr } from './i18n';
import { comparisonKey, comparisons, countStates, filterObservations, type Comparison, type ModelObservation, type ObservationState } from './observations';
import { Spectra, Timeline } from './Spectra';
import './model-monitor.css';

export { filterObservations, observationState, type ModelObservation } from './observations';

const FILTERS = [{ id: 'all', label: '全部' }, { id: 'different', label: '返回型号不同' }, { id: 'same', label: '型号一致' }, { id: 'unreported', label: '未报告型号' }] as const;
type Filter = typeof FILTERS[number]['id'];

export function ModelMonitorPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const { t, tf } = useTr();
  const [rows, setRows] = useState<ModelObservation[]>([]), [query, setQuery] = useState(''), [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [clearing, setClearing] = useState(false), [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const active = useRef(false), pending = useRef<AbortController | null>(null), list = useRef<HTMLDivElement>(null);
  const refresh = useCallback(async (quiet = false) => {
    if (pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    if (!quiet) setLoading(true);
    try { const payload = await get<{ observations: ModelObservation[] }>('/api/model_monitor', controller.signal);
      if (active.current && !controller.signal.aborted) { setRows(payload.observations); setError(''); } }
    catch (reason) { if (active.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (pending.current === controller) pending.current = null; if (active.current && !controller.signal.aborted) setLoading(false); }
  }, []);
  useEffect(() => { active.current = true; void refresh(); const timer = setInterval(() => { if (!document.hidden) void refresh(true); }, 5000);
    return () => { active.current = false; clearInterval(timer); pending.current?.abort(); pending.current = null; }; }, [refresh]);
  const clear = async () => {
    pending.current?.abort(); const controller = new AbortController(); pending.current = controller; setClearing(true); setError('');
    try { await post('/api/model_monitor/clear', { confirmed: true }, controller.signal); if (active.current && !controller.signal.aborted) { setRows([]); setConfirm(false); } }
    catch (reason) { if (active.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (pending.current === controller) pending.current = null; if (active.current && !controller.signal.aborted) setClearing(false); }
  };
  const visible = useMemo(() => filterObservations(rows, query, filter), [rows, query, filter]);
  const groups = useMemo(() => comparisons(visible), [visible]), count = useMemo(() => countStates(rows), [rows]);
  const narrowed = query.trim() !== '' || filter !== 'all';
  const picked = useMemo(() => narrowed ? new Set(visible.map(row => row.id)) : null, [narrowed, visible]);
  const show = (row: ModelObservation) => {
    const key = comparisonKey(row);
    if (!groups.some(group => group.key === key)) { setQuery(''); setFilter('all'); }
    setOpen(key);
    requestAnimationFrame(() => list.current?.querySelector('[data-open]')?.scrollIntoView({ block: 'nearest' }));
  };
  const refreshButton = <button type="button" disabled={loading || clearing} onClick={() => void refresh()}><RefreshCw size={13} aria-hidden="true" />{t('刷新')}</button>;
  return <section className={`xn-mm${embedded ? ' xn-mm--embedded' : ''}`} data-testid="model-monitor-panel">
    {!embedded && <header className="xn-mm-head"><h2>{t('返回模型监测')}</h2><p>{t('比较请求的型号和接口返回的型号，不会多发模型请求。')}</p></header>}
    <div className="xn-mm-plate xn-ph-dark">
      <div className="xn-mm-plate__bar">
        <strong>{tf('{0} 次响应', [rows.length])}</strong>
        {rows.length > 0 && <ul className="xn-mm-legend">
          <li data-state="different">{t('返回型号不同')} <b>{count.different}</b></li><li data-state="same">{t('型号一致')} <b>{count.same}</b></li><li data-state="unreported">{t('未报告型号')} <b>{count.unreported}</b></li>
        </ul>}
        {refreshButton}
      </div>
      {rows.length > 0
        ? <><Timeline rows={rows} picked={picked} onPick={show} label={tf('最近 {0} 次响应：{1} 次一致，{2} 次不同，{3} 次未报告', [rows.length, count.same, count.different, count.unreported])} />
          <p className="xn-mm-plate__ends"><small>{t('最早')} · {new Date(rows[0]!.at).toLocaleString()}</small><small>{t('最近')} · {new Date(rows[rows.length - 1]!.at).toLocaleString()}</small></p></>
        : !error && <div className="xn-mm-plate__empty" role="status"><Spectra requested="claude-opus-5-6" returned={[]} height={16} busy /><h3>{t(loading ? '正在加载监测记录…' : '等待下一次会话响应')}</h3><p>{t('启用后自动记录新响应。历史会话中的型号不会被猜测补填。')}</p></div>}
    </div>
    {error && <p className="xn-mm-error" role="alert">{error}</p>}
    {rows.length > 0 && <div className="xn-mm-tools">
      <label className="xn-mm-search"><Search size={14} aria-hidden="true" /><input type="search" aria-label={t('搜索监测记录')} placeholder={t('搜索供应商或型号')} value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
      <div className="xn-mm-filters" role="group" aria-label={t('型号匹配状态')}>{FILTERS.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{t(item.label)}</button>)}</div>
    </div>}
    {rows.length > 0 && !visible.length && <p className="xn-mm-none" role="status">{t('没有匹配的监测记录')}</p>}
    {groups.length > 0 && <p className="xn-mm-about">{t('谱线由型号名称算出，名称里相同的部分谱线重合，不同的部分会亮出来。')}{groups.some(group => group.state === 'different') && t('接口返回的型号与请求不同，可能涉及别名或服务端路由。此记录来自响应字段，不能单独证明底层模型或灰度版本。')}</p>}
    <div className="xn-mm-list" ref={list}>{groups.map(group => <Row key={group.key} group={group} open={open === group.key} onOpen={value => setOpen(value ? group.key : null)} />)}</div>
    {rows.length > 0 && <footer className="xn-mm-foot"><small>{t('保留最近 200 条本机记录，仅保存型号与时间。')}</small>{confirm
      ? <span role="group" aria-label={t('清空监测记录？')}><span>{t('清空监测记录？')}</span><button type="button" className="xn-mm-danger" disabled={clearing} onClick={() => void clear()}>{t('确认清空')}</button><button type="button" disabled={clearing} onClick={() => setConfirm(false)}>{t('取消')}</button></span>
      : <button type="button" onClick={() => setConfirm(true)}><Trash2 size={13} aria-hidden="true" />{t('清空记录')}</button>}</footer>}
  </section>;
}

const LABEL: Record<ObservationState, string> = { same: '型号一致', different: '返回型号不同', unreported: '未报告型号' };

function Row({ group, open, onOpen }: { group: Comparison; open: boolean; onOpen(value: boolean): void }) {
  const { t, tf } = useTr(), { state, rows } = group, latest = rows[0]!, unfinished = state === 'unreported' && rows.every(row => row.outcome === 'error');
  return <article className="xn-mm-row" data-testid="model-observation" data-state={state} data-open={open || undefined}>
    <header>
      <span className="xn-mm-badge">{state === 'same' ? <Check size={13} aria-hidden="true" /> : state === 'different' ? <AlertTriangle size={13} aria-hidden="true" /> : null}{t(unfinished ? '请求未完成' : LABEL[state])}</span>
      <span>{group.providerId || t('环境模型')}</span>
      <span className="xn-mm-row__when">{tf('{0} 次', [rows.length])} · <time dateTime={latest.at}>{new Date(latest.at).toLocaleString()}</time></span>
    </header>
    <div className="xn-mm-pair">
      <dl>
        <div><dt>{t('请求模型')}</dt><dd><code>{group.requestedModel || '—'}</code></dd></div>
        <div><dt>{t('返回模型')}</dt><dd>{group.returnedModels.length ? group.returnedModels.map(model => <code key={model} data-odd={model !== group.requestedModel || undefined}>{model}</code>) : <span className="xn-mm-muted">{t(unfinished ? '请求未完成' : '上游未返回型号')}</span>}</dd></div>
      </dl>
      <Spectra requested={group.requestedModel} returned={group.returnedModels} />
    </div>
    {rows.length > 1 && <details open={open} onToggle={event => { if (event.currentTarget.open !== open) onOpen(event.currentTarget.open); }}>
      <summary>{t('每次的时间')}</summary>
      <ul>{rows.slice(0, 60).map(row => <li key={row.id}><time dateTime={row.at}>{new Date(row.at).toLocaleString()}</time></li>)}</ul>
    </details>}
  </article>;
}
