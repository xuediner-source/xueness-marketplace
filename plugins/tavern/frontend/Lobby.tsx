/** The first thing in the Tavern: the story played last, open at the line it stopped on, with the others beside it. */
import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { useLocale } from '@xueness/host';
import { loadLastLine, type CharacterRow, type Persona, type Playthrough } from './api';
import { age, useTr } from './i18n';
import { usePortraitHue } from './Orbital';
import { Avatar, Cover, Prose, fillNames } from './shared';

const BESIDE = 5;
type Story = Pick<Playthrough, 'id' | 'title' | 'characterId' | 'greeting' | 'personaId' | 'sessionId' | 'lastUsedAt' | 'modelId'>;
/** What the lobby needs of a library; the phone's smaller one has it too. */
export type LobbyLibrary = { characters: (Pick<CharacterRow, 'id' | 'name' | 'avatar'> & { greetings?: string[] })[]; playthroughs: Story[]; personas: Pick<Persona, 'id' | 'name'>[] };

export function Lobby({ library, onOpenSession }: { library: LobbyLibrary; onOpenSession(id: string, modelId?: string | null): void }) {
  const { t, tf } = useTr(), locale = useLocale();
  const stories = library.playthroughs.filter(item => item.sessionId), last = stories[0];
  const character = last && library.characters.find(row => row.id === last.characterId), name = character?.name ?? last?.title ?? '';
  const hue = usePortraitHue(character?.avatar, name), [line, setLine] = useState<{ id: string; text: string } | null>(null);
  const sessionId = last?.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    void loadLastLine(sessionId).then(text => { if (alive && text) setLine({ id: sessionId, text }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [sessionId, last?.lastUsedAt]);
  if (!last || !sessionId) return null;
  const you = library.personas.find(item => item.id === last.personaId)?.name ?? t('你');
  const quote = line?.id === sessionId ? line.text : fillNames(character?.greetings?.[last.greeting] ?? character?.greetings?.[0] ?? '', name, you);
  const open = (item: Story) => onOpenSession(item.sessionId!, item.modelId ?? null);
  return <section className="xn-tavern-lobby" aria-label={t('继续故事')} style={{ ['--hue' as string]: hue }}>
    {character?.avatar && <div className="xn-tavern-lobby__mood" aria-hidden="true" style={{ backgroundImage: `url("${character.avatar}")` }} />}
    <Cover src={character?.avatar} name={name} className="xn-tavern-lobby__cover" />
    <div className="xn-tavern-lobby__scene">
      <small>{tf('上次玩：{0}', [age(last.lastUsedAt, locale)])}</small>
      <h3>{last.title}</h3>
      {quote && <blockquote><Prose text={quote} /></blockquote>}
      <button type="button" data-story-open className="xn-tavern-lobby__play" onClick={() => open(last)}><Play size={14} aria-hidden="true" fill="currentColor" />{t('继续故事')}</button>
    </div>
    {stories.length > 1 && <ul className="xn-tavern-lobby__others" aria-label={t('其他故事')}>{stories.slice(1, 1 + BESIDE).map(item => {
      const who = library.characters.find(row => row.id === item.characterId);
      return <li key={item.id}><button type="button" onClick={() => open(item)}>
        <Avatar src={who?.avatar} name={who?.name ?? item.title} size={36} />
        <span><strong>{item.title}</strong><small>{[who?.name !== item.title ? who?.name : '', age(item.lastUsedAt, locale)].filter(Boolean).join(' · ')}</small></span>
      </button></li>;
    })}</ul>}
  </section>;
}
