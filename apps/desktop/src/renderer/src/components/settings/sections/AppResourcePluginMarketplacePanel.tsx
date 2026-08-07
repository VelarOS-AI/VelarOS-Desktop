import {
  ArrowClockwiseIcon,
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

import type {
  AppResourcePluginActionViewModel,
  AppResourcePluginCardViewModel,
} from '@hooks/settings/useAppResourcePluginSettings'
import { useAppResourcePluginSettings } from '@hooks/settings/useAppResourcePluginSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/AppResourcePluginMarketplacePanel.module.css'

function PluginActionZone(props: {
  plugin: AppResourcePluginCardViewModel
  action: AppResourcePluginActionViewModel
  onInstall: () => void
  onToggle: (enabled: boolean) => void
}): ReactElement {
  const { plugin, action, onInstall, onToggle } = props

  switch (action.kind) {
    // 「让模型帮我装」的聊天气泡按钮已删（产品判决）：官方插件是一键安装，多一个跳聊天的
    // 入口只是给同一件事第二条更绕的路。
    case 'install':
      return (
        <BubbleTooltip content={action.label}>
          <IconButton label={action.label} variant="ghost" size="icon-sm" onClick={onInstall}>
            <DownloadSimpleIcon size={17} />
          </IconButton>
        </BubbleTooltip>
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

// 这里曾包一层 `CloudPlanFeatureGate`(按云端计划判「有没有资格看插件市场」)。软件已完全免费,
// 该门在所有构造点上恒为 true——是一道永远打不开红灯的死门,留着只会让人误以为插件要付费。整条摘除。
export function AppResourcePluginMarketplacePanel(): ReactElement {
  const { t } = useI18n()
  const model = useAppResourcePluginSettings()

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
              />
            </div>
          </SettingsCard>
        ))}
      </div>
    </SettingsSection>
  )
}
