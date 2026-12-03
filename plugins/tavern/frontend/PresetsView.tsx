/**
 * Presets: how each request of a roleplay chat is assembled. Main prompt, the order and on/off state of
 * the sections, the card's own prompts, the author's note and its depth, post-history instructions, world
 * information scanning, and the greeting and tool switches. The built-in preset is read-only.
 */
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, GripVertical, Plus, SlidersHorizontal, Star, Trash2 } from 'lucide-react';
import { useLocale } from '@xueness/host';
import { failed, remove, savePreset, saveSettings, type Preset, type PresetSampling, type RoleplayReasoningEffort, type SectionId } from './api';
import { useTr } from './i18n';
import { ConfirmButton, Count, Empty, NumberField, Toggle, type ViewProps } from './shared';

const SECTION_LABELS: Record<SectionId, string> = {
  main: '主提示', persona: '人设', description: '描述', personality: '性格', scenario: '场景',
  worldBefore: '世界书（角色前）', examples: '示例对话', worldAfter: '世界书（角色后）',
};
const SECTION_EN: Record<SectionId, string> = {
  main: 'Main prompt', persona: 'Persona', description: 'Description', personality: 'Personality', scenario: 'Scenario',
  worldBefore: 'World info (before)', examples: 'Example dialogue', worldAfter: 'World info (after)',
};

export function PresetsView({ library, busy, focus, run, setLibrary, explain, notify }: ViewProps) {
  const { t, tf } = useTr();
  const activeIds = Array.isArray(library.settings.activePresetIds)
    ? library.settings.activePresetIds
    : [library.settings.activePresetId || 'default'];
  const [selectedId, setSelectedId] = useState(focus ?? activeIds[0] ?? library.presets[0]?.id ?? 'default');
  const selected = library.presets.find(item => item.id === selectedId) ?? library.presets[0]!;
  const [draft, setDraft] = useState<Preset>(selected);
  useEffect(() => { setDraft(selected); }, [selected]);
  const english = useLocale() === 'en';
  const draftOn = activeIds.includes(draft.id);
  const readOnly = !!draft.builtin;
  const dirty = JSON.stringify(draft) !== JSON.stringify(selected);

  const create = (from: Preset) => run(async () => {
    const result = await savePreset({ ...from, id: undefined, builtin: undefined, name: `${from.name} ${t('副本')}` });
    if (failed(result)) explain(result); else { setLibrary(result); if (result.itemId) setSelectedId(result.itemId); }
  });
  const save = () => run(async () => {
    const result = await savePreset(draft);
    if (failed(result)) explain(result); else { setLibrary(result); notify(t('已保存')); }
  });
  const updateActiveIds = (nextIds: string[]) => run(async () => {
    const result = await saveSettings({ activePresetIds: nextIds });
    if (failed(result)) explain(result); else setLibrary(result);
  });
  const togglePreset = (id: string) => updateActiveIds(
    activeIds.includes(id) ? activeIds.filter(item => item !== id) : [...activeIds, id],
  );
  const moveActive = (id: string, delta: -1 | 1) => {
    const index = activeIds.indexOf(id), target = index + delta;
    if (index < 0 || target < 0 || target >= activeIds.length) return;
    const next = [...activeIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    void updateActiveIds(next);
  };
  const drop = (id: string) => run(async () => {
    const result = await remove('presets', id);
    if (failed(result)) explain(result); else {
      setLibrary(result);
      const nextActive = result.settings.activePresetIds?.[0] ?? result.settings.activePresetId;
      setSelectedId(result.presets.some(item => item.id === nextActive) ? nextActive : result.presets[0]?.id ?? 'default');
    }
  });
  const set = <K extends keyof Preset>(key: K, value: Preset[K]) => setDraft(current => ({ ...current, [key]: value }));
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const move = (index: number, by: number) => setDraft(current => {
    const sections = [...current.sections], target = index + by;
    if (target < 0 || target >= sections.length) return current;
    const [item] = sections.splice(index, 1);
    sections.splice(target, 0, item!);
    return { ...current, sections };
  });
  const world = (patch: Partial<Preset['worldInfo']>) => setDraft(current => ({ ...current, worldInfo: { ...current.worldInfo, ...patch } }));
  const patchSampling = (patch: Partial<PresetSampling>) => setDraft(current => {
    const next: PresetSampling = { ...(current.sampling ?? {}), ...patch };
    for (const key of Object.keys(next) as (keyof PresetSampling)[]) {
      if (next[key] === null || next[key] === undefined) delete next[key];
    }
    const copy = { ...current };
    if (Object.keys(next).length > 0) copy.sampling = next;
    else delete copy.sampling;
    return copy;
  });

  if (!library.presets.length) return <Empty icon={<SlidersHorizontal size={20} />} title={t('在左侧选择一个预设。')} />;
  return <div className="xn-tavern-split">
    <aside className="xn-tavern-list" aria-label={t('预设')}>
      <div className="xn-tavern-list__actions">
        <button type="button" className="xn-tavern-button" disabled={busy} onClick={() => void create(library.presets[0]!)}><Plus size={14} aria-hidden="true" />{t('新建')}</button>
        <span className={`xn-tavern-pill${activeIds.length ? ' xn-tavern-pill--accent' : ''}`}>
          {activeIds.length ? tf('已启用 {0}', [activeIds.length]) : t('默认兜底')}
        </span>
      </div>
      {activeIds.length === 0 && <p className="xn-tavern-muted">{t('未启用预设时，对话将自动使用内置默认预设。')}</p>}
      {activeIds.length >= 2 && <div className="xn-tavern-preset-stack">
        <div className="xn-tavern-preset-stack__title">{t('叠加顺序（新对话默认）')}</div>
        <ol>{activeIds.map((id, index) => {
          const preset = library.presets.find(item => item.id === id);
          if (!preset) return null;
          return <li key={id} data-selected={id === selectedId || undefined}>
            <span className="xn-tavern-preset-stack__order">#{index + 1}</span>
            <button type="button" className="xn-tavern-preset-stack__name" onClick={() => setSelectedId(id)}>{preset.name}</button>
            <button type="button" className="xn-tavern-icon" aria-label={`${t('顺序上移')} ${preset.name}`} disabled={busy || index === 0} onClick={() => moveActive(id, -1)}><ArrowUp size={12} aria-hidden="true" /></button>
            <button type="button" className="xn-tavern-icon" aria-label={`${t('顺序下移')} ${preset.name}`} disabled={busy || index === activeIds.length - 1} onClick={() => moveActive(id, 1)}><ArrowDown size={12} aria-hidden="true" /></button>
          </li>;
        })}</ol>
      </div>}
      <ul>{library.presets.map(item => {
        const activeIndex = activeIds.indexOf(item.id);
        const isOn = activeIndex >= 0;
        const meta = [
          isOn && activeIds.length > 1 ? `#${activeIndex + 1}` : '',
          item.builtin ? t('内置') : new Date(item.updatedAt).toLocaleDateString(),
        ].filter(Boolean).join(' · ');
        return <li key={item.id} className="xn-tavern-list-item" data-selected={item.id === selectedId || undefined}>
          <button type="button" className="xn-tavern-row xn-tavern-row--with-switch" aria-current={item.id === selectedId || undefined} onClick={() => setSelectedId(item.id)}>
            <span className="xn-tavern-row__icon" aria-hidden="true"><SlidersHorizontal size={16} /></span>
            <span className="xn-tavern-row__text"><strong>{item.name}</strong><small>{meta}</small></span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={isOn}
            aria-label={`${isOn ? t('关闭') : t('打开')} ${item.name}`}
            title={isOn ? t('已启用（点击关闭；支持多选叠加）') : t('未启用（点击打开，可与已启用预设叠加）')}
            disabled={busy}
            className={`xn-tavern-row-switch${isOn ? ' xn-tavern-row-switch--on' : ''}`}
            onClick={() => void togglePreset(item.id)}
          >
            <span className="xn-tavern-row-switch__track" aria-hidden="true"><span className="xn-tavern-row-switch__thumb" /></span>
            <span className="xn-tavern-row-switch__label">{isOn ? t('打开') : t('关闭')}</span>
          </button>
        </li>;
      })}</ul>
    </aside>
    <article className="xn-tavern-detail xn-tavern-form">
      <header className="xn-tavern-hero xn-tavern-hero--compact">
        <div className="xn-tavern-hero__text">
          <label className="xn-tavern-field"><span>{t('名称')}</span><input type="text" value={draft.name} maxLength={60} disabled={readOnly} onChange={event => set('name', event.currentTarget.value)} /></label>
        </div>
        <div className="xn-tavern-hero__actions">
          <button type="button" className={draftOn ? 'xn-tavern-button xn-tavern-button--primary' : 'xn-tavern-button'} aria-pressed={draftOn} disabled={busy} onClick={() => void togglePreset(draft.id)}>
            <Star size={14} aria-hidden="true" fill={draftOn ? 'currentColor' : 'none'} />{draftOn ? t('已启用') : t('启用')}
          </button>
          <button type="button" className="xn-tavern-button" disabled={busy} onClick={() => void create(draft)}><Copy size={14} aria-hidden="true" />{t('复制')}</button>
          {!readOnly && <ConfirmButton label={t('删除预设')} confirm={t('确认删除')} quiet icon={<Trash2 size={15} aria-hidden="true" />} disabled={busy} onConfirm={() => void drop(draft.id)} />}
        </div>
      </header>
      {readOnly && <p className="xn-tavern-note">{t('内置预设不能直接修改，复制后编辑。')}</p>}

      <section className="xn-tavern-card">
        <header>
          <h4>{t('模型生成与思考控制')}</h4>
          <span className="xn-tavern-muted">{t('针对 Magpie 路由的推理模型（Gemini / Claude / GPT 等），调低思考强度可显著加快角色首字响应。留空则跟随模型默认。')}</span>
        </header>
        <div className="xn-tavern-grid">
          <label className="xn-tavern-field">
            <span>{t('思考强度')}</span>
            <select
              value={draft.sampling?.reasoningEffort ?? ''}
              disabled={readOnly}
              onChange={event => patchSampling({ reasoningEffort: (event.currentTarget.value || null) as RoleplayReasoningEffort | null })}
            >
              <option value="">{t('跟随会话默认')}</option>
              <option value="minimal">{t('极速响应 (minimal)')}</option>
              <option value="low">{t('轻量思考 · 推荐 (low)')}</option>
              <option value="medium">{t('均衡思考 (medium)')}</option>
              <option value="high">{t('深度推演 (high)')}</option>
              <option value="none">{t('关闭思考 (none)')}</option>
            </select>
          </label>
          <label className="xn-tavern-field">
            <span>{t('温度 (Temperature)')}</span>
            <input
              type="number"
              min={0}
              max={2}
              step={0.05}
              placeholder={t('默认')}
              value={draft.sampling?.temperature ?? ''}
              disabled={readOnly}
              onChange={event => {
                const raw = event.currentTarget.value.trim();
                const n = Number(raw);
                patchSampling({ temperature: raw === '' || !Number.isFinite(n) ? null : Math.max(0, Math.min(2, n)) });
              }}
            />
          </label>
          <label className="xn-tavern-field">
            <span>Top P</span>
            <input
              type="number"
              min={0.05}
              max={1}
              step={0.05}
              placeholder={t('默认')}
              value={draft.sampling?.topP ?? ''}
              disabled={readOnly}
              onChange={event => {
                const raw = event.currentTarget.value.trim();
                const n = Number(raw);
                patchSampling({ topP: raw === '' || !Number.isFinite(n) ? null : Math.max(0.05, Math.min(1, n)) });
              }}
            />
          </label>
          <label className="xn-tavern-field">
            <span>{t('回复上限 (Max Tokens)')}</span>
            <input
              type="number"
              min={128}
              max={32768}
              step={128}
              placeholder={t('不限')}
              value={draft.sampling?.maxOutputTokens ?? ''}
              disabled={readOnly}
              onChange={event => {
                const raw = event.currentTarget.value.trim();
                const n = Number(raw);
                patchSampling({ maxOutputTokens: raw === '' || !Number.isFinite(n) ? null : Math.max(128, Math.min(32768, Math.round(n))) });
              }}
            />
          </label>
        </div>
      </section>

      <section className="xn-tavern-card">
        <h4>{t('主提示')}</h4>
        <textarea rows={5} aria-label={t('主提示')} value={draft.mainPrompt} disabled={readOnly} onChange={event => set('mainPrompt', event.currentTarget.value)} />
        <Count text={draft.mainPrompt} />
        <small className="xn-tavern-muted">{'{{char}} {{user}} {{persona}} {{scenario}} {{time}} {{date}} {{random:a,b}}'}</small>
        <Toggle checked={draft.preferCardSystemPrompt} disabled={readOnly} onChange={value => set('preferCardSystemPrompt', value)}>{t('角色卡自带系统提示时替换主提示')}</Toggle>
      </section>

      <section className="xn-tavern-card">
        <header><h4>{t('段落顺序')}</h4><span className="xn-tavern-muted">{t('拖动或用箭头调整；越靠前越早发给模型。取消勾选的段落不发送。')}</span></header>
        <ol className="xn-tavern-sections">{draft.sections.map((section, index) => <li key={section.id} data-off={!section.enabled || undefined} data-drop={dropAt === index || undefined}
          draggable={!readOnly} onDragStart={event => { setDragFrom(index); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', section.id); }}
          onDragOver={event => { if (dragFrom === null) return; event.preventDefault(); setDropAt(index); }} onDragLeave={() => setDropAt(current => current === index ? null : current)}
          onDrop={event => { event.preventDefault(); if (dragFrom !== null && dragFrom !== index) move(dragFrom, index - dragFrom); setDragFrom(null); setDropAt(null); }}
          onDragEnd={() => { setDragFrom(null); setDropAt(null); }}>
          {!readOnly && <GripVertical size={14} aria-hidden="true" className="xn-tavern-grip" />}
          <input type="checkbox" aria-label={english ? SECTION_EN[section.id] : SECTION_LABELS[section.id]} checked={section.enabled} disabled={readOnly}
            onChange={event => { const enabled = event.currentTarget.checked; setDraft(current => ({ ...current, sections: current.sections.map(item => item.id === section.id ? { ...item, enabled } : item) })); }} />
          <span>{english ? SECTION_EN[section.id] : SECTION_LABELS[section.id]}</span>
          <button type="button" className="xn-tavern-icon" aria-label={t('上移')} disabled={readOnly || index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
          <button type="button" className="xn-tavern-icon" aria-label={t('下移')} disabled={readOnly || index === draft.sections.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
        </li>)}</ol>
      </section>

      <section className="xn-tavern-card">
        <h4>{t('作者注释')}</h4>
        <textarea rows={3} aria-label={t('作者注释')} value={draft.authorNote.text} disabled={readOnly} onChange={event => { const text = event.currentTarget.value; setDraft(current => ({ ...current, authorNote: { ...current.authorNote, text } })); }} />
        <NumberField label={t('深度')} value={draft.authorNote.depth} min={0} max={20} disabled={readOnly} onChange={depth => setDraft(current => ({ ...current, authorNote: { ...current.authorNote, depth } }))} />
      </section>

      <section className="xn-tavern-card">
        <h4>{t('后置指令')}</h4>
        <textarea rows={3} aria-label={t('后置指令')} value={draft.postHistory} disabled={readOnly} onChange={event => set('postHistory', event.currentTarget.value)} />
        <Toggle checked={draft.preferCardPostHistory} disabled={readOnly} onChange={value => set('preferCardPostHistory', value)}>{t('角色卡自带后置指令时替换后置指令')}</Toggle>
      </section>

      <section className="xn-tavern-card">
        <h4>{t('世界书扫描')}</h4>
        <div className="xn-tavern-grid">
          <NumberField label={t('扫描深度')} value={draft.worldInfo.scanDepth} min={1} max={50} disabled={readOnly} onChange={scanDepth => world({ scanDepth })} />
          <NumberField label={t('字符预算')} value={draft.worldInfo.budgetChars} min={500} max={40000} step={500} disabled={readOnly} onChange={budgetChars => world({ budgetChars })} />
          <NumberField label={t('最大递归层数')} value={draft.worldInfo.maxRecursion} min={1} max={5} disabled={readOnly || !draft.worldInfo.recursive} onChange={maxRecursion => world({ maxRecursion })} />
        </div>
        <Toggle checked={draft.worldInfo.recursive} disabled={readOnly} onChange={recursive => world({ recursive })}>{t('递归扫描')}</Toggle>
        <Toggle checked={draft.worldInfo.caseSensitive} disabled={readOnly} onChange={caseSensitive => world({ caseSensitive })}>{t('区分大小写')}</Toggle>
        <Toggle checked={draft.worldInfo.matchWholeWords} disabled={readOnly} onChange={matchWholeWords => world({ matchWholeWords })}>{t('整词匹配')}</Toggle>
        <Toggle checked={draft.worldInfo.includeCharacterBook} disabled={readOnly} onChange={includeCharacterBook => world({ includeCharacterBook })}>{t('使用角色卡内嵌世界书')}</Toggle>
      </section>

      <section className="xn-tavern-card">
        <h4>{t('回复格式')}</h4>
        <p className="xn-tavern-muted">{t('这些规则放在角色设定之后，并在每轮最新消息后附一句简短提醒；不替换角色卡内容，角色卡自带状态栏时按卡片的栏目和顺序输出。')}</p>
        <Toggle checked={draft.sceneState} disabled={readOnly} onChange={value => set('sceneState', value)}>{t('每轮附场景状态栏（对话中折叠显示）')}</Toggle>
        <Toggle checked={draft.suggestions} disabled={readOnly} onChange={value => set('suggestions', value)}>{t('每轮附三条可选回复（点击填入输入框）')}</Toggle>
        <Toggle checked={draft.continuity} disabled={readOnly} onChange={value => set('continuity', value)}>{t('保持连续性：时间不倒退，以你的最新消息为准')}</Toggle>
        <Toggle checked={draft.structuredThinking !== false} disabled={readOnly} onChange={value => set('structuredThinking', value)}>{t('5步结构化思考约束（防长会话思考死循环与超时）')}</Toggle>
        <Toggle checked={draft.epistemicFog !== false} disabled={readOnly} onChange={value => set('epistemicFog', value)}>{t('跨战区信息迷雾约束（禁止远端角色未卜先知）')}</Toggle>
      </section>

      <section className="xn-tavern-card">
        <Toggle checked={draft.greetingInHistory} disabled={readOnly} onChange={value => set('greetingInHistory', value)}>{t('把开场白作为角色的第一条消息')}</Toggle>
        <Toggle checked={draft.noTools} disabled={readOnly} onChange={value => set('noTools', value)}>{t('角色扮演时不提供工作区工具')}</Toggle>
      </section>

      {!readOnly && <footer className="xn-tavern-form__footer">
        <button type="button" className="xn-tavern-button" disabled={busy || !dirty} onClick={() => setDraft(selected)}>{t('放弃修改')}</button>
        <button type="button" className="xn-tavern-button xn-tavern-button--primary" disabled={busy || !dirty} onClick={() => void save()}>{t('保存')}</button>
      </footer>}
    </article>
  </div>;
}
