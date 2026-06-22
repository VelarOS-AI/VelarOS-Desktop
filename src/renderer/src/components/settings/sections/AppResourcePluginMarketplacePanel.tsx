import { ArrowClockwiseIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { SettingsCard, SettingsSection } from '@velaros/ui/product/layout/Settings'

import { useAppResourcePluginSettings } from '@hooks/settings/useAppResourcePluginSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/AppResourcePluginMarketplacePanel.module.css'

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
      <SettingsCard className={styles.pluginList}>
        {model.stateMessage ? (
          <div className={styles.stateRow}>{model.stateMessage}</div>
        ) : null}

        {!model.stateMessage && model.plugins.isEmpty ? (
          <div className={styles.stateRow}>
            {model.loading ? t('settings.pluginCatalogLoading') : t('settings.pluginCatalogEmpty')}
          </div>
        ) : null}

        {model.plugins.map((plugin) => (
          <div key={plugin.id} className={styles.pluginRow}>
            <div className={styles.pluginMain}>
              <div className={styles.pluginTitleRow}>
                <div className={styles.pluginTitleGroup}>
                  <h3 className={styles.pluginTitle}>{plugin.title}</h3>
                  <p className={styles.pluginDescription}>{plugin.description}</p>
                </div>
                <Badge variant={plugin.statusBadgeVariant}>{plugin.statusLabel}</Badge>
              </div>

              <div className={styles.metaList}>
                <span>{plugin.installStateLabel}</span>
                <span>{plugin.sourceLabel}</span>
                <span>{plugin.versionLabel}</span>
              </div>

              {plugin.fallbackLabel ? (
                <p className={styles.noteText}>{plugin.fallbackLabel}</p>
              ) : null}
              {plugin.missingLabel ? (
                <p className={styles.noteText}>{plugin.missingLabel}</p>
              ) : null}

              <div className={styles.capabilityList}>
                {plugin.capabilities.map((capability) => (
                  <div key={capability.id} className={styles.capabilityItem}>
                    <span className={styles.capabilityLabel}>{capability.label}</span>
                    <Badge variant={capability.badgeVariant}>{capability.statusLabel}</Badge>
                    {capability.reason ? (
                      <span className={styles.capabilityReason}>{capability.reason}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.pluginAction}>
              <Button
                size="sm"
                variant="outline"
                disabled={plugin.installActionDisabled}
              >
                {plugin.installActionLabel}
              </Button>
            </div>
          </div>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
