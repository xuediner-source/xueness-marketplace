/**
 * The story memory of one chat, in the chat's side drawer: how it is kept (automatic, by hand, or off), what it
 * holds by kind, and the user's own corrections. It belongs to this story only and is separate from the
 * workbench's cross-session memory (记忆之海). Automatic updates run on the server after replies; while the drawer
 * is open it reads the memory again now and then to show them.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useLocale } from '@xueness/host';
import { failed, loadMemory, saveMemory, type MemoryEntry, type MemoryKind, type MemoryMode, type StoryMemory } from './api';
import { age, useTr } from './i18n';
import { ConfirmButton, NumberInput } from './shared';

const KINDS: { id: MemoryKind; label: string }[] = [
  { id: 'event', label: '事件' }, { id: 'relation', label: '关系' }, { id: 'promise', label: '约定' }, { id: 'item', label: '物品' }, { id: 'fact', label: '事实' },
];
const MODES: { id: MemoryMode; label: string; hint: string }[] = [
  { id: 'auto', label: '自动整理', hint: '每隔几轮回复，用这个故事的模型在后台整理一次（会多一次模型请求，不影响回复速度）。你写或改过的条目不会被改动。' },
  { id: 'manual', label: '仅手动', hint: '只保留你自己写的条目，不做额外的模型请求。' },
  { id: 'off', label: '关闭', hint: '不记录，也不发送给模型。' },
];
const REFRESH_MS = 10_000;

export function StoryMemoryPanel({ sessionId, running, onClose }: { sessionId: string; running: boolean; onClose(): void }) {
  const { t, tf } = useTr();
  const locale = useLocale();
  const [memory, setMemory] = useState<StoryMemory | null>(null);
  const [error, setError] = useState('');
  /** Why the memory could not be read; what is already on screen stays. */
  const [unread, setUnread] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [adding, setAdding] = useState<{ kind: MemoryKind; text: string }>({ kind: 'event', text: '' });
  const editingRef = useRef(false);
  editingRef.current = editing !== null || busy;

  useEffect(() => {
    let alive = true;
    const read = () => {
      if (editingRef.current) return;
      void loadMemory(sessionId).then(result => {
        if (!alive) return;
        if (failed(result)) setUnread(result.error.message);
        else { setUnread(''); if (!editingRef.current) setMemory(result.memory); }
      }).catch(cause => { if (alive) setUnread(cause instanceof Error ? cause.message : String(cause)); });
    };
    read();
    const timer = window.setInterval(() => { if (!document.hidden) read(); }, REFRESH_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [sessionId, running, attempt]);

  const change = async (patch: Parameters<typeof saveMemory>[1]) => {
    setBusy(true); setError('');
    try {
      const result = await saveMemory(sessionId, patch);
      if (failed(result)) setError(result.error.message); else setMemory(result.memory);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const write = (entries: MemoryEntry[]) => change({ entries });

  if (!memory) return <aside className="xn-tv-memory" aria-label={t('故事记忆')}><header className="xn-tv-memory__head"><h3>{t('故事记忆')}</h3>
    <button type="button" className="xn-tavern-icon" aria-label={t('关闭')} onClick={onClose}><X size={15} aria-hidden="true" /></button></header>
    {unread ? <p className="xn-tavern-alert" role="alert"><span>{unread}</span>
      <button type="button" onClick={() => { setUnread(''); setAttempt(count => count + 1); }}>{t('重试')}</button></p>
      : <p className="xn-tavern-muted">{t('正在读取…')}</p>}</aside>;

  const entries = memory.entries;
  const mode = MODES.find(item => item.id === memory.mode) ?? MODES[0]!;
  const status = memory.mode !== 'auto' ? ''
    : memory.coveredTurns ? tf('已整理到第 {0} 轮', [memory.coveredTurns]) + (memory.updatedAt ? ` · ${age(memory.updatedAt, locale)}` : '')
    : tf('还没有整理：故事满 {0} 轮后，每次回复结束时在后台整理', [memory.interval]);
  const problem = memory.lastError === 'model_request_failed' ? t('上次整理没有完成：模型请求失败，下一轮回复后会再试。')
    : memory.lastError ? t('上次整理没有完成：模型没有返回可用的结果，下一轮回复后会再试。') : '';

  const save = (entry: MemoryEntry, text: string) => {
    const value = text.trim();
    setEditing(null);
    if (!value || value === entry.text) return;
    // A corrected entry is the user's from now on: automatic updates leave it as it is.
    void write(entries.map(item => item.id === entry.id ? { ...item, text: value, source: 'user' } : item));
  };
  const add = () => {
    const text = adding.text.trim();
    if (!text) return;
    setAdding(current => ({ ...current, text: '' }));
    void change({ entries: [...entries, { kind: adding.kind, text, turn: memory.coveredTurns, source: 'user' }] });
  };

  return <aside className="xn-tv-memory" aria-label={t('故事记忆')} aria-busy={busy}>
    <header className="xn-tv-memory__head">
      <h3>{t('故事记忆')}</h3>
      <button type="button" className="xn-tavern-icon" aria-label={t('关闭')} title={t('关闭')} onClick={onClose}><X size={15} aria-hidden="true" /></button>
    </header>
    <p className="xn-tv-memory__about">{t('只属于这个故事，和工作台的「记忆之海」分开；每轮放在角色设定之后发给模型。')}</p>

    <div className="xn-tavern-seg xn-tv-memory__modes" role="radiogroup" aria-label={t('记忆模式')}>
      {MODES.map(item => <button key={item.id} type="button" role="radio" aria-checked={memory.mode === item.id} disabled={busy}
        onClick={() => { if (memory.mode !== item.id) void change({ mode: item.id }); }}>{t(item.label)}</button>)}
    </div>
    <p className="xn-tavern-muted">{t(mode.hint)}</p>
    {memory.mode === 'auto' && <label className="xn-tv-memory__interval">{t('每隔几轮整理一次')}
      <NumberInput onLeave min={2} max={20} value={memory.interval} disabled={busy} onChange={interval => { if (interval !== null) void change({ interval }); }} /></label>}
    {(status || problem) && <p className="xn-tv-memory__status" data-problem={problem ? true : undefined}>{problem || status}</p>}
    {error && <p className="xn-tavern-alert" role="alert"><span>{error}</span></p>}

    {memory.mode !== 'off' && <>
      {!entries.length && <p className="xn-tavern-muted xn-tv-memory__empty">{memory.mode === 'auto' ? t('还没有记忆。故事进行几轮后会自动整理出关键事件、人物关系、约定和物品；你也可以自己添加。') : t('还没有记忆。在下面写下这个故事需要一直记住的事。')}</p>}
      {KINDS.map(kind => {
        const items = entries.filter(entry => entry.kind === kind.id).sort((a, b) => a.turn - b.turn);
        return items.length ? <section key={kind.id} className="xn-tv-memory__group">
          <h4>{t(kind.label)}<small>{items.length}</small></h4>
          <ul>{items.map(entry => <li key={entry.id} className="xn-tv-memory__entry" data-source={entry.source}>
            {editing?.id === entry.id
              ? <textarea autoFocus rows={2} maxLength={240} value={editing.text} aria-label={t('修改这条记忆')}
                  onChange={event => setEditing({ id: entry.id, text: event.currentTarget.value })}
                  onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); save(entry, editing.text); } if (event.key === 'Escape') setEditing(null); }} />
              : <p>{entry.text}</p>}
            <span className="xn-tv-memory__meta">
              {entry.turn > 0 && <small>{tf('第 {0} 轮', [entry.turn])}</small>}
              {entry.source === 'user' && <small>{t('手写')}</small>}
              {editing?.id === entry.id
                ? <button type="button" className="xn-tavern-icon" aria-label={t('保存')} title={t('保存')} onClick={() => save(entry, editing.text)}><Check size={13} aria-hidden="true" /></button>
                : <button type="button" className="xn-tavern-icon" aria-label={t('修改')} title={t('修改')} disabled={busy} onClick={() => setEditing({ id: entry.id, text: entry.text })}><Pencil size={13} aria-hidden="true" /></button>}
              <button type="button" className="xn-tavern-icon" aria-label={t('删除')} title={t('删除')} disabled={busy} onClick={() => void write(entries.filter(item => item.id !== entry.id))}><Trash2 size={13} aria-hidden="true" /></button>
            </span>
          </li>)}</ul>
        </section> : null;
      })}
      <form className="xn-tv-memory__add" onSubmit={event => { event.preventDefault(); add(); }}>
        <select value={adding.kind} aria-label={t('类别')} onChange={event => { const kind = event.currentTarget.value as MemoryKind; setAdding(current => ({ ...current, kind })); }}>
          {KINDS.map(kind => <option key={kind.id} value={kind.id}>{t(kind.label)}</option>)}
        </select>
        <input type="text" value={adding.text} maxLength={240} placeholder={t('写一条需要一直记住的事')} aria-label={t('新的记忆')} onChange={event => { const text = event.currentTarget.value; setAdding(current => ({ ...current, text })); }} />
        <button type="submit" className="xn-tavern-button" disabled={busy || !adding.text.trim()}><Plus size={14} aria-hidden="true" />{t('添加')}</button>
      </form>
      {memory.mode === 'auto' && <footer className="xn-tv-memory__foot">
        <ConfirmButton label={t('从头整理')} confirm={t('确认从头整理')} icon={<RotateCcw size={14} aria-hidden="true" />} disabled={busy} onConfirm={() => void change({ rebuild: true })} />
        <small className="xn-tavern-muted">{t('清掉自动整理的条目，下一轮回复后从第一轮重新整理；手写的保留。')}</small>
      </footer>}
    </>}
  </aside>;
}
