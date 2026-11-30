/**
 * The Tavern's own chat view. The workbench hands it the message list and send/stop (host `ChatStageProps`);
 * everything around them is the Tavern's: the character's portrait behind the scene, the story list on the
 * left, the story memory drawer on the right, and a plain composer. No coding workbench control is shown.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, BookMarked, Brain, ChevronLeft, LogOut, PanelLeft, Square } from 'lucide-react';
import { get, useLocale } from '@xueness/host';
import { loadLibrary, type Library } from './api';
import { age, useTr } from './i18n';
import { Avatar, remembered } from './shared';
import { StoryMemoryPanel } from './StoryMemory';

type Speaker = { name: string; avatarUrl: string | null };
/** The host's `ChatStageProps` (webapp `PluginChatStage.tsx`), as far as the Tavern uses it. */
export type ChatStageProps = {
  sessionId: string; title: string;
  presentation: { plugin: string; assistant: Speaker; user: Speaker | null; reply?: { statusPanel: boolean; suggestions: boolean } | null };
  timeline: ReactNode; notices: ReactNode;
  running: boolean; stopping: boolean; disabled: boolean; sendDisabled: boolean; modelLabel: string | null; error: string;
  draft: string; setDraft(text: string): void; send(text: string): Promise<boolean>; stop(): void;
  openSession(id: string, modelId?: string | null): void; openLibrary(): void; exit(): void;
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

export function ChatStage(props: ChatStageProps) {
  const { sessionId, presentation, running, stopping, disabled, sendDisabled, draft, setDraft } = props;
  const { t, tf } = useTr();
  const locale = useLocale();
  const portrait = usePicture(presentation.assistant.avatarUrl);
  const [library, setLibrary] = useState<Library | null>(null);
  const [storedStories, storeStories] = remembered<'open' | 'closed'>('stories', 'open', ['open', 'closed']);
  const [storedMemory, storeMemory] = remembered<'open' | 'closed'>('memory', 'closed', ['open', 'closed']);
  const [storiesOpen, setStoriesOpen] = useState(storedStories === 'open');
  const [memoryOpen, setMemoryOpen] = useState(storedMemory === 'open');
  const input = useRef<HTMLTextAreaElement>(null);

  // The story list follows the library; it is read again when another story opens or a reply finishes.
  useEffect(() => {
    let alive = true;
    void loadLibrary().then(result => { if (alive) setLibrary(result); }).catch(() => undefined);
    return () => { alive = false; };
  }, [sessionId, running]);
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, [sessionId]);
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
  const title = current?.item.title ?? props.title;
  const toggleStories = () => setStoriesOpen(value => { storeStories(value ? 'closed' : 'open'); return !value; });
  const toggleMemory = () => setMemoryOpen(value => { storeMemory(value ? 'closed' : 'open'); return !value; });
  const submit = () => {
    if (running || disabled || sendDisabled || !draft.trim()) return;
    void props.send(draft);
  };
  const backdrop = portrait ?? current?.character?.avatar ?? null;

  return <section className="xn-tavern xn-tv-stage" data-testid="tavern-chat-stage" data-memory={memoryOpen || undefined} data-stories={storiesOpen || undefined}>
    {backdrop && <div className="xn-tv-stage__backdrop" aria-hidden="true" style={{ backgroundImage: `url("${backdrop}")` }} />}
    {storiesOpen && <aside className="xn-tv-stories" aria-label={t('故事')}>
      <button type="button" className="xn-tv-stories__back" onClick={props.openLibrary}><ChevronLeft size={15} aria-hidden="true" />{t('酒馆大厅')}</button>
      <h3>{t('故事')}</h3>
      <ul>{stories.map(({ item, character }) => <li key={item.id}>
        <button type="button" className="xn-tv-story" aria-current={item.sessionId === sessionId || undefined}
          onClick={() => { if (item.sessionId !== sessionId) props.openSession(item.sessionId!, item.modelId ?? null); }}>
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
        <button type="button" className="xn-tavern-button xn-tavern-button--quiet" onClick={props.openLibrary} title={t('角色、存档与预设')}><BookMarked size={14} aria-hidden="true" />{t('酒馆大厅')}</button>
        <button type="button" className="xn-tavern-button" aria-pressed={memoryOpen} onClick={toggleMemory}><Brain size={14} aria-hidden="true" />{t('故事记忆')}</button>
      </header>

      {/* The workbench paints its conversation box; here the scene behind it shows through. */}
      <div className="xn-conversation xn-tv-conversation" style={{ background: 'transparent' }}>{props.timeline}</div>

      <div className="xn-tv-dock">
        {props.notices && <div className="xn-tv-notices">{props.notices}</div>}
        {props.error && <p className="xn-tavern-alert" role="alert"><span>{props.error}</span></p>}
        <form className="xn-tv-composer" data-disabled={disabled || undefined} onSubmit={event => { event.preventDefault(); submit(); }}>
          <textarea ref={input} rows={1} value={draft} disabled={disabled} maxLength={20000} aria-label={t('你的回复')}
            placeholder={sendDisabled ? t('这个故事的模型现在不可用：在酒馆大厅的存档设置里换一个模型。') : tf('以 {0} 的身份回应…', [presentation.user?.name ?? t('你')])}
            onChange={event => setDraft(event.currentTarget.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />
          {running
            ? <button type="button" className="xn-tv-composer__send xn-tv-composer__send--stop" disabled={stopping} aria-label={t('停止')} title={t('停止')} onClick={props.stop}><Square size={14} aria-hidden="true" fill="currentColor" /></button>
            : <button type="submit" className="xn-tv-composer__send" disabled={disabled || sendDisabled || !draft.trim()} aria-label={t('发送')} title={t('发送')}><ArrowUp size={16} aria-hidden="true" /></button>}
        </form>
      </div>
    </div>

    {memoryOpen && <StoryMemoryPanel sessionId={sessionId} running={running} onClose={toggleMemory} />}
  </section>;
}
