/**
 * The Tavern's own chat view. The workbench hands it the message list and send/stop (host `ChatStageProps`);
 * everything around them is the Tavern's: the character's portrait behind the scene, the story list on the
 * left, the story memory drawer on the right, and a plain composer. No coding workbench control is shown.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, BookMarked, Brain, ChevronLeft, GitBranch, LogOut, PanelLeft, Square, X } from 'lucide-react';
import { get, post, useLocale } from '@xueness/host';
import { failed, loadLibrary, loadProviderOptions, updatePlaythrough, type Library, type ProviderOption, type RoleplayReasoningEffort } from './api';
import { age, useTr } from './i18n';
import { usePortraitHue } from './Orbital';
import { Avatar, remembered } from './shared';
import { StoryMemoryPanel } from './StoryMemory';

type Speaker = { name: string; avatarUrl: string | null };
/** The host's `ChatStageProps` (webapp `PluginChatStage.tsx`), as far as the Tavern uses it. */
export type ChatStageProps = {
  sessionId: string; title: string;
  presentation: { plugin: string; assistant: Speaker; user: Speaker | null; reply?: { statusPanel: boolean; suggestions: boolean } | null };
  timeline: ReactNode; notices: ReactNode;
  running: boolean; stopping: boolean; disabled: boolean; sendDisabled: boolean; modelLabel: string | null;
  modelControls?: ReactNode; modelId?: string | null;
  branchCount?: number; openBranches?: () => void;
  error: string;
  draft: string; setDraft(text: string): void; send(text: string): Promise<boolean>; stop(): void;
  openSession(id: string, modelId?: string | null): void; openLibrary(): void; exit(): void;
};

type SessionModelState = {
  model_selection?: { provider_id?: string | null; model?: string | null; reasoning_effort?: string | null };
  levels?: string[];
};

/** A picture the Tavern API serves (`{ avatar }`), as a data URL; null while loading or when there is none. */
function usePicture(url: string | null): string | null {
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    setPicture(null);
    if (!url) return;
    let alive = true;
    void get<{ ok?: boolean; avatar?: string }>(url).then(result => { if (alive && typeof result.avatar === 'string' && result.avatar.startsWith('data:image/')) setPicture(result.avatar); }).catch(() => undefined);
    return () => { alive = false; };
  }, [url]);
  return picture;
}

const NARROW_MEDIA = '(max-width: 960px)';
const isNarrowViewport = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_MEDIA).matches;
const isFinePointer = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;

export function ChatStage(props: ChatStageProps) {
  const { sessionId, presentation, running, stopping, disabled, sendDisabled, draft, setDraft } = props;
  const { t, tf } = useTr();
  const locale = useLocale();
  const portrait = usePicture(presentation.assistant.avatarUrl);
  const [library, setLibrary] = useState<Library | null>(null);
  const [storedStories, storeStories] = remembered<'open' | 'closed'>('stories', 'open', ['open', 'closed']);
  const [storedMemory, storeMemory] = remembered<'open' | 'closed'>('memory', 'closed', ['open', 'closed']);
  const [storiesOpen, setStoriesOpen] = useState(() => !isNarrowViewport() && storedStories === 'open');
  const [memoryOpen, setMemoryOpen] = useState(() => !isNarrowViewport() && storedMemory === 'open');
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [fallbackEffort, setFallbackEffort] = useState<string>('');
  const [fallbackLevels, setFallbackLevels] = useState<string[]>([]);
  const [effortRefused, setEffortRefused] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const prevSessionRef = useRef<string>(sessionId);
  const prevModelRef = useRef<string | null | undefined>(props.modelId);

  // The story list follows the library; it is read again when another story opens or a reply finishes.
  useEffect(() => {
    let alive = true;
    void loadLibrary().then(result => { if (alive) setLibrary(result); }).catch(() => undefined);
    return () => { alive = false; };
  }, [sessionId, running]);

  // Fallback data load only when running inside an older host without `props.modelControls`.
  useEffect(() => {
    if (props.modelControls) return;
    let alive = true;
    void loadProviderOptions().then(list => { if (alive) setProviders(list); }).catch(() => undefined);
    void get<SessionModelState>(`/api/sessions/${encodeURIComponent(sessionId)}/model`).then(state => {
      if (!alive || !state) return;
      setFallbackEffort(state.model_selection?.reasoning_effort ?? '');
      setFallbackLevels(Array.isArray(state.levels) ? state.levels : []);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [sessionId, running, props.modelControls]);

  useEffect(() => {
    if (isFinePointer()) input.current?.focus({ preventScroll: true });
  }, [sessionId]);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_MEDIA);
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setStoriesOpen(false);
        setMemoryOpen(false);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  // The composer grows with its text, up to a few lines.
  useEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight + 1, 200)}px`;
    box.style.overflowY = box.scrollHeight > 200 ? 'auto' : 'hidden';
  }, [draft]);

  const stories = useMemo(() => (library?.playthroughs ?? []).filter(item => item.sessionId).slice(0, 60).map(item => ({
    item, character: library?.characters.find(row => row.id === item.characterId) ?? null,
  })), [library]);
  const current = stories.find(story => story.item.sessionId === sessionId) ?? null;

  // Keep the playthrough's preferred model in sync when the user switches model in the stage toolbar.
  useEffect(() => {
    if (prevSessionRef.current !== sessionId) {
      prevSessionRef.current = sessionId;
      prevModelRef.current = props.modelId;
      return;
    }
    if (props.modelId === undefined || props.modelId === prevModelRef.current) return;
    prevModelRef.current = props.modelId;
    if (!current || (current.item.modelId ?? null) === props.modelId) return;
    void updatePlaythrough(current.item.id, { modelId: props.modelId }).then(result => {
      if (!failed(result)) setLibrary(result);
    }).catch(() => undefined);
  }, [sessionId, props.modelId, current]);

  const title = current?.item.title ?? props.title;
  const closeStories = () => {
    setStoriesOpen(false);
    storeStories('closed');
  };
  const closeMemory = () => {
    setMemoryOpen(false);
    storeMemory('closed');
  };
  const closeDrawers = () => {
    if (storiesOpen) closeStories();
    if (memoryOpen) closeMemory();
  };
  const toggleStories = () => {
    const narrow = isNarrowViewport();
    const next = !storiesOpen;
    setStoriesOpen(next);
    if (!next || !narrow) storeStories(next ? 'open' : 'closed');
    if (next && narrow) setMemoryOpen(false);
  };
  const toggleMemory = () => {
    const narrow = isNarrowViewport();
    const next = !memoryOpen;
    setMemoryOpen(next);
    if (!next || !narrow) storeMemory(next ? 'open' : 'closed');
    if (next && narrow) setStoriesOpen(false);
  };
  const submit = () => {
    if (running || disabled || sendDisabled || !draft.trim()) return;
    void props.send(draft);
  };
  const backdrop = portrait ?? current?.character?.avatar ?? null, hue = usePortraitHue(backdrop, presentation.assistant.name);
  const fallbackModelId = current?.item.modelId ?? '';
  const handleFallbackModel = async (nextId: string) => {
    const picked = providers.find(item => item.id === nextId);
    if (current) {
      const updated = await updatePlaythrough(current.item.id, { modelId: nextId || null }).catch(() => null);
      if (updated && !failed(updated)) setLibrary(updated);
    }
    if (picked) {
      await post(`/api/sessions/${encodeURIComponent(sessionId)}/model`, { provider_id: picked.id, model: picked.model }).catch(() => undefined);
    }
    props.openSession(sessionId, nextId || null);
  };
  const handleFallbackEffort = async (nextEffort: string) => {
    const previous = fallbackEffort;
    setFallbackEffort(nextEffort);
    setEffortRefused(false);
    if (!nextEffort) return;
    // A model that does not declare this effort is refused by the host: show the old value again and say so.
    const applied = await post<SessionModelState>(`/api/sessions/${encodeURIComponent(sessionId)}/model`, {
      reasoning_effort: nextEffort as RoleplayReasoningEffort,
    }).then(() => true, () => false);
    if (!applied) { setFallbackEffort(previous); setEffortRefused(true); }
  };
  const effortOptions = fallbackLevels.length ? fallbackLevels : ['none', 'minimal', 'low', 'medium', 'high'];
  const effortLabel = (level: string): string => ({
    none: t('关闭思考 (none)'),
    minimal: t('极速响应 (minimal)'),
    low: t('轻量思考 · 推荐 (low)'),
    medium: t('均衡思考 (medium)'),
    high: t('深度推演 (high)'),
    xhigh: t('更深推演 (xhigh)'),
    max: t('最大思考 (max)'),
  }[level] ?? level);

  const fallbackControls = <div className="xn-tv-stage-fallback">
    <select aria-label={t('切换模型')} title={t('切换模型')} disabled={disabled || running || !providers.length} value={fallbackModelId}
      onChange={event => void handleFallbackModel(event.currentTarget.value)}>
      {!fallbackModelId && <option value="">{props.modelLabel ?? t('默认模型')}</option>}
      {providers.map(item => <option key={item.id} value={item.id}>{item.name || item.model}</option>)}
    </select>
    <select aria-label={t('切换思考强度')} title={t('思考强度')} disabled={disabled || running} value={fallbackEffort}
      onChange={event => void handleFallbackEffort(event.currentTarget.value)}>
      <option value="">{t('跟随会话默认')}</option>
      {effortOptions.map(level => <option key={level} value={level}>{effortLabel(level)}</option>)}
    </select>
    {effortRefused && <small className="xn-tv-stage-fallback__note" role="status">{t('这个模型不支持所选的思考强度，已保持原设置。')}</small>}
  </div>;

  return <section className="xn-tavern xn-tv-stage" data-testid="tavern-chat-stage" data-memory={memoryOpen || undefined} data-stories={storiesOpen || undefined} style={{ ['--hue' as string]: hue }}>
    {backdrop && <div className="xn-tv-stage__backdrop" aria-hidden="true" style={{ backgroundImage: `url("${backdrop}")` }} />}
    {(storiesOpen || memoryOpen) && <button type="button" className="xn-tv-scrim" aria-label={t('关闭')} onClick={closeDrawers} />}
    {storiesOpen && <aside className="xn-tv-stories" aria-label={t('故事')}>
      <header className="xn-tv-stories__head">
        <button type="button" className="xn-tv-stories__back" onClick={props.openLibrary}><ChevronLeft size={15} aria-hidden="true" />{t('酒馆大厅')}</button>
        <button type="button" className="xn-tavern-icon xn-tv-stories__close" aria-label={t('关闭')} title={t('关闭')} onClick={closeStories}><X size={15} aria-hidden="true" /></button>
      </header>
      <h3>{t('故事')}</h3>
      <ul>{stories.map(({ item, character }) => <li key={item.id}>
        <button type="button" className="xn-tv-story" aria-current={item.sessionId === sessionId || undefined}
          onClick={() => {
            if (isNarrowViewport()) closeStories();
            if (item.sessionId !== sessionId) props.openSession(item.sessionId!, item.modelId ?? null);
          }}>
          <Avatar src={character?.avatar} name={character?.name ?? item.title} size={34} />
          <span><strong>{item.title}</strong><small>{[character?.name, age(item.lastUsedAt, locale)].filter(Boolean).join(' · ')}</small></span>
        </button>
      </li>)}</ul>
      <button type="button" className="xn-tv-stories__exit" onClick={props.exit}><LogOut size={14} aria-hidden="true" />{t('离开酒馆')}</button>
    </aside>}

    <div className="xn-tv-main">
      <header className="xn-tv-head">
        <button type="button" className="xn-tavern-icon" aria-pressed={storiesOpen} aria-label={t('故事列表')} title={t('故事列表')} onClick={toggleStories}><PanelLeft size={16} aria-hidden="true" /></button>
        <Avatar src={portrait ?? current?.character?.avatar} name={presentation.assistant.name} size={36} />
        <div className="xn-tv-head__text">
          <strong>{presentation.assistant.name}</strong>
          <small>{[title !== presentation.assistant.name ? title : '', presentation.user ? tf('你是 {0}', [presentation.user.name]) : '', props.modelLabel ?? ''].filter(Boolean).join(' · ')}</small>
        </div>
        {!storiesOpen && <button type="button" className="xn-tavern-button xn-tavern-button--quiet" onClick={props.openLibrary} title={t('角色、存档与预设')}><BookMarked size={14} aria-hidden="true" />{t('酒馆大厅')}</button>}
        {props.openBranches && <button type="button" className="xn-tavern-button" onClick={props.openBranches} title={t('查看和切换会话分支')}>
          <GitBranch size={14} aria-hidden="true" />
          {t('会话分支')}
          {(props.branchCount ?? 0) > 1 && <span className="xn-tavern-badge">{props.branchCount}</span>}
        </button>}
        <button type="button" className="xn-tavern-button" aria-pressed={memoryOpen} onClick={toggleMemory}><Brain size={14} aria-hidden="true" />{t('故事记忆')}</button>
      </header>

      {/* The workbench paints its conversation box; here the scene behind it shows through. */}
      <div className="xn-conversation xn-tv-conversation" style={{ background: 'transparent' }}>{props.timeline}</div>

      <div className="xn-tv-dock">
        {props.notices && <div className="xn-tv-notices">{props.notices}</div>}
        {props.error && <p className="xn-tavern-alert" role="alert"><span>{props.error}</span></p>}
        <form className="xn-tv-composer" data-disabled={disabled || undefined} onSubmit={event => { event.preventDefault(); submit(); }}>
          <textarea ref={input} rows={1} value={draft} disabled={disabled} maxLength={20000} aria-label={t('你的回复')}
            placeholder={sendDisabled ? t('当前模型不可用：可在上方直接切换模型。') : presentation.user ? tf('以 {0} 的身份回应…', [presentation.user.name]) : t('写下你的回应…')}
            onChange={event => setDraft(event.currentTarget.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />
          <div className="xn-tv-stage-bar">{props.modelControls ?? fallbackControls}</div>
          {running
            ? <button type="button" className="xn-tv-composer__send xn-tv-composer__send--stop" disabled={stopping} aria-label={t('停止')} title={t('停止')} onClick={props.stop}><Square size={14} aria-hidden="true" fill="currentColor" /></button>
            : <button type="submit" className="xn-tv-composer__send" disabled={disabled || sendDisabled || !draft.trim()} aria-label={t('发送')} title={t('发送')}><ArrowUp size={16} aria-hidden="true" /></button>}
        </form>
      </div>
    </div>

    {memoryOpen && <StoryMemoryPanel sessionId={sessionId} running={running} onClose={closeMemory} />}
  </section>;
}
