import {
  ArrowClockwiseIcon,
  ChatCircleDotsIcon,
  DownloadSimpleIcon,
  GithubLogoIcon,
  ShieldCheckIcon,
} from '@phosphor-icons/react'
import { isEmpty,isNull } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Progress } from '@velaros-ai/ui/primitives/display/Progress'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import type {
  AppResourcePluginActionViewModel,
  AppResourcePluginCardViewModel,
} from '@hooks/settings/useAppResourcePluginSettings'
import { useAppResourcePluginSettings } from '@hooks/settings/useAppResourcePluginSettings'
import { requestInsertChatDraft } from '@utils/chat/chatDraftInsertion.utils'
import { useI18n } from '@/i18n'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'
import { CloudPlanFeatureGate } from '@/runtime/account/CloudPlanFeatureGate'

import styles from '@/styles/components/settings/AppResourcePluginMarketplacePanel.module.css'

function PluginActionZone(props: {
  plugin: AppResourcePluginCardViewModel
  action: AppResourcePluginActionViewModel
  onInstall: () => void
  onToggle: (enabled: boolean) => void
  onAskModel: () => void
  askModelLabel: string
}): ReactElement {
  const { plugin, action, onInstall, onToggle, onAskModel, askModelLabel } = props

  switch (action.kind) {
    case 'install':
      return (
        <>
          <BubbleTooltip content={action.label}>
            <IconButton label={action.label} variant="ghost" size="icon-sm" onClick={onInstall}>
              <DownloadSimpleIcon size={17} />
            </IconButton>
          </BubbleTooltip>
          {plugin.canAskModel && (
            <BubbleTooltip content={askModelLabel}>
              <IconButton label={askModelLabel} variant="ghost" size="icon-sm" onClick={onAskModel}>
                <ChatCircleDotsIcon size={17} />
              </IconButton>
            </BubbleTooltip>
          )}
        </>
      )
    case 'progress':
      return (
        <div className={styles.progressZone}>
          <Progress size="sm" value={action.percent ?? 0} indeterminate={isNull(action.percent)} />
          <span className={styles.progressLabel}>{action.phaseLabel}</span>
        </div>
      )
    case 'toggle':
      return (
        <Switch
          size="sm"
          checked={action.enabled}
          aria-label={`${action.label} · ${plugin.title}`}
          onCheckedChange={onToggle}
        />
      )
  }
}

export function AppResourcePluginMarketplacePanel(): ReactElement {
  const featureAccess = useCloudFeatureAccess()
  if (!featureAccess.pluginMarketplace) return <CloudPlanFeatureGate feature="pluginMarketplace" />
  return <AuthorizedPluginMarketplacePanel />
}

function AuthorizedPluginMarketplacePanel(): ReactElement {
  const { t } = useI18n()
  const model = useAppResourcePluginSettings()
  const navigate = useNavigate()
  const timers = useTimerScope('AppResourcePluginMarketplacePanel')

  // 跳到聊天页并预填「让模型帮我装 X」：聊天页懒加载，输入框挂载前重试派发。
  const askModelToInstall = useMemoizedFn((plugin: AppResourcePluginCardViewModel): void => {
    const prompt = t('settings.pluginAskModelPrompt', { plugin: plugin.title })
    void navigate('/chat')

    const tryInsert = (attempt: number): void => {
      if (requestInsertChatDraft(prompt) || attempt >= 15) return
      timers.after(200, () => tryInsert(attempt + 1), {
        label: 'pluginMarketplace.askModelDraftRetry',
      })
    }
    tryInsert(0)
  })

  return (
    <SettingsSection
      title={t('settings.pluginMarketplaceTitle')}
      description={t('settings.pluginMarketplaceDescription')}
      titleAddon={
        <IconButton
          label={t('common.refresh')}
          variant="ghost"
          size="icon-sm"
          disabled={model.loading}
          onClick={model.refresh}
        >
          <ArrowClockwiseIcon size={17} />
        </IconButton>
      }
    >
      <div data-tour-id="plugin-marketplace-options">
        {!!model.stateMessage && (
          <SettingsCard>
            <div className={styles.stateRow}>{model.stateMessage}</div>
          </SettingsCard>
        )}

        {!model.stateMessage && isEmpty(model.plugins) && (
          <SettingsCard>
            <div className={styles.stateRow}>
              {model.loading
                ? t('settings.pluginCatalogLoading')
                : t('settings.pluginCatalogEmpty')}
            </div>
          </SettingsCard>
        )}

        {model.plugins.map((plugin) => (
          <SettingsCard
            key={plugin.id}
            className={styles.pluginCard}
            data-tour-id={`plugin-card-${plugin.id}`}
          >
            <div className={styles.pluginMain}>
              <div className={styles.pluginTitleRow}>
                {!!plugin.upstreamUrl && (
                  <BubbleTooltip content={plugin.upstreamLabel}>
                    <a
                      className={styles.upstreamLink}
                      href={plugin.upstreamUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${plugin.upstreamLabel} · ${plugin.title}`}
                    >
                      <GithubLogoIcon size={16} />
                    </a>
                  </BubbleTooltip>
                )}
                <h3 className={styles.pluginTitle}>{plugin.title}</h3>
                {!!plugin.badgeLabel && (
                  <span className={styles.officialBadge}>
                    <ShieldCheckIcon size={13} weight="fill" />
                    {plugin.badgeLabel}
                  </span>
                )}
                {!!plugin.versionLabel && (
                  <span className={styles.pluginVersion}>{plugin.versionLabel}</span>
                )}
              </div>
              <p className={styles.pluginDescription}>{plugin.description}</p>
              {!!plugin.errorLabel && <p className={styles.errorText}>{plugin.errorLabel}</p>}
            </div>

            <div className={styles.pluginAction}>
              <PluginActionZone
                plugin={plugin}
                action={plugin.action}
                onInstall={() => model.install(plugin.id)}
                onToggle={(enabled) => model.setEnabled(plugin.id, enabled)}
                onAskModel={() => askModelToInstall(plugin)}
                askModelLabel={t('settings.pluginAskModelAction')}
              />
            </div>
          </SettingsCard>
        ))}
      </div>
    </SettingsSection>
  )
}
