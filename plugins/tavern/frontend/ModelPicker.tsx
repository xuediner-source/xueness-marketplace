/**
 * Model & Magpie Routing Group selector for Tavern chats and playthroughs.
 * Surfaces Magpie routing groups (`group/*`) and Magpie models prominently,
 * with one-click Magpie wakeup/refresh and smart roleplay failover group creation.
 */
import { useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import {
  createTavernMagpieGroup,
  recommendedRoleplayMembers,
  wakeAndRefreshMagpieModels,
  type MagpieStatus,
  type ProviderOption,
} from './api';
import { useTr } from './i18n';

function formatContext(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens)) return '';
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  return `${Math.round(tokens / 1024)}K`;
}

export function optionLabel(item: ProviderOption): string {
  const ctx = formatContext(item.contextWindow);
  const cleanName = item.name.replace(/^Magpie\s*·\s*/i, '');
  return ctx ? `${cleanName} (${ctx})` : cleanName;
}

export function findModelLabel(providers: readonly ProviderOption[] | undefined, modelId?: string | null): string | null {
  if (!modelId) return null;
  const found = providers?.find(item => item.id === modelId);
  if (!found) return modelId.startsWith('magpie.') ? 'Magpie' : modelId;
  return found.name.replace(/^Magpie\s*·\s*/i, '');
}

export type ModelPickerProps = {
  value: string | null;
  providers: readonly ProviderOption[];
  magpieStatus: MagpieStatus | null;
  disabled?: boolean;
  compact?: boolean;
  onChange(modelId: string | null): void;
  onMagpieSynced?(providers: ProviderOption[], status?: MagpieStatus | null): void;
  notify?(text: string): void;
  explain?(cause: unknown): void;
};

export function ModelPicker({
  value,
  providers,
  magpieStatus,
  disabled,
  compact,
  onChange,
  onMagpieSynced,
  notify,
  explain,
}: ModelPickerProps) {
  const { t, tf } = useTr();
  const [syncing, setSyncing] = useState(false);

  const magpieGroups = providers.filter(item => item.subscriptionId === 'magpie' && (item.model.startsWith('group/') || item.model.startsWith('auto/')));
  const magpieModels = providers.filter(item => item.subscriptionId === 'magpie' && !item.model.startsWith('group/') && !item.model.startsWith('auto/'));
  const savedModels = providers.filter(item => item.subscriptionId !== 'magpie');
  const roleplayMembers = recommendedRoleplayMembers(providers);
  const hasTavernGroup = magpieGroups.some(item => /tavern/i.test(item.model) || /tavern|酒馆/i.test(item.name));

  const handleWake = async () => {
    setSyncing(true);
    try {
      const next = await wakeAndRefreshMagpieModels();
      onMagpieSynced?.(next.providers, next.status);
      const count = next.providers.filter(item => item.subscriptionId === 'magpie').length;
      notify?.(tf('Magpie 已就绪，共加载 {0} 个可用模型/路由组。', [count]));
    } catch (cause) {
      explain?.(cause);
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateGroup = async () => {
    if (roleplayMembers.length < 2) return;
    setSyncing(true);
    try {
      const { groupId, providers: updated } = await createTavernMagpieGroup(roleplayMembers);
      onMagpieSynced?.(updated);
      const created = updated.find(item => item.model === `group/${groupId}`);
      if (created) onChange(created.id);
      notify?.(tf('已创建 Magpie 酒馆防限流路由组（含 {0} 个模型）并自动选用。', [roleplayMembers.length]));
    } catch (cause) {
      explain?.(cause);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="xn-tavern-field xn-tavern-model-picker">
      <div className="xn-tavern-model-picker__head">
        <span>{t('对话模型 / 路由组')}</span>
        {magpieStatus && (
          <span className={magpieStatus.state === 'running' ? 'xn-tavern-pill xn-tavern-pill--accent' : 'xn-tavern-pill'}>
            {magpieStatus.state === 'running'
              ? tf('Magpie 运行中 · {0}', [magpieModels.length + magpieGroups.length])
              : t('Magpie 待机（对话时自动启动）')}
          </span>
        )}
      </div>
      <div className="xn-tavern-model-picker__controls">
        <select value={value ?? ''} disabled={disabled || syncing} onChange={event => onChange(event.currentTarget.value || null)}>
          <option value="">{t('跟随当前会话默认模型')}</option>
          {magpieGroups.length > 0 && (
            <optgroup label={t('Magpie 路由组（自动防限流切换）')}>
              {magpieGroups.map(item => (
                <option key={item.id} value={item.id}>{optionLabel(item)}</option>
              ))}
            </optgroup>
          )}
          {magpieModels.length > 0 && (
            <optgroup label={t('Magpie 模型')}>
              {magpieModels.map(item => (
                <option key={item.id} value={item.id}>{optionLabel(item)}</option>
              ))}
            </optgroup>
          )}
          {savedModels.length > 0 && (
            <optgroup label={t('已保存模型连接')}>
              {savedModels.map(item => (
                <option key={item.id} value={item.id}>{optionLabel(item)}</option>
              ))}
            </optgroup>
          )}
          {value && !providers.some(item => item.id === value) && (
            <option value={value}>{value}</option>
          )}
        </select>
        {magpieStatus && !compact && (
          <div className="xn-tavern-model-picker__actions">
            <button
              type="button"
              className="xn-tavern-button"
              disabled={disabled || syncing}
              title={t('启动 Magpie 网关并同步最新订阅/路由组模型')}
              onClick={() => void handleWake()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              {magpieStatus.state === 'running' ? t('刷新 Magpie') : t('唤醒 Magpie')}
            </button>
            {roleplayMembers.length >= 2 && !hasTavernGroup && (
              <button
                type="button"
                className="xn-tavern-button"
                disabled={disabled || syncing}
                title={t('将多个 Magpie 模型组合为智能路由组，单个账号限流时自动无缝切换')}
                onClick={() => void handleCreateGroup()}
              >
                <Sparkles size={13} aria-hidden="true" />
                {t('创建防限流路由组')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
