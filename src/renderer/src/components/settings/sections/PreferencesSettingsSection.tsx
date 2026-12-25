import { useI18n } from '@/i18n/core/I18nContext'
import { useEnvironmentSettings } from '@/hooks/settings/useEnvironmentSettings'
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { usePreferencesSettings } from '@/hooks/settings/usePreferencesSettings'

import { PrimaryColorPicker } from './PrimaryColorPicker'

/**
 * 偏好 —— 用户可直接理解和调整的产品表现。
 *
 * 具体 Mod 可以把自己的偏好分区贡献到同一页；宿主分区只保留跨 Mod 的基础偏好。
 */
export function PreferencesSettingsSection(): ReactElement {
  const settings = usePreferencesSettings()
  const { t } = useI18n()
  const { environment, setup, updating, setEnvironment } = useEnvironmentSettings()
  return (
    <SettingsSection title={settings.title}>
      <SettingsCard>
        <SettingsRow title={settings.language.label} description={settings.language.hint}>
          <Select
            aria-label={settings.language.label}
            size="sm"
            value={settings.language.value}
            options={settings.language.options}
            onChange={settings.language.onChange}
          />
        </SettingsRow>

        <SettingsRow title={settings.primaryColor.label} description={settings.primaryColor.hint}>
          <PrimaryColorPicker
            label={settings.primaryColor.label}
            value={settings.primaryColor.value}
            onChange={settings.primaryColor.onChange}
          />
        </SettingsRow>

        <SettingsRow
          title={settings.productAnalytics.label}
          description={settings.productAnalytics.hint}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconButton
              label={settings.productAnalytics.detailsLabel}
              size="icon-sm"
              variant="ghost"
              onClick={settings.productAnalytics.openDetails}
            >
              <ArrowSquareOutIcon size={16} />
            </IconButton>
            <Switch
              aria-label={settings.productAnalytics.label}
              checked={settings.productAnalytics.value}
              disabled={settings.productAnalytics.disabled}
              onCheckedChange={settings.productAnalytics.onChange}
            />
          </div>
        </SettingsRow>
      </SettingsCard>

      {environment && setup && (
        <SettingsSection
          title={t('settings.environmentTitle')}
          description={t('settings.environmentHint')}
        >
          <SettingsCard aria-label={t('settings.environmentTitle')}>
            <SettingsRow
              title={t('settings.environmentAuto')}
              description={t('settings.environmentApproval')}
            >
              <Switch
                aria-label={t('settings.environmentAuto')}
                checked={setup.enabled !== false}
                disabled={updating}
                onCheckedChange={(value) => void setEnvironment(value)}
              />
            </SettingsRow>
            {environment.map(({ tool, available }) => (
              <SettingsRow
                key={tool}
                title={
                  tool === 'python3'
                    ? 'Python'
                    : tool === 'brew'
                      ? 'Homebrew'
                      : tool === 'rg'
                        ? 'ripgrep'
                        : tool
                }
              >
                {t(
                  available
                    ? 'settings.environmentReady'
                    : tool === 'brew'
                      ? 'settings.environmentMissing'
                      : 'settings.environmentDemand'
                )}
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}
      <SettingsSection title={settings.advancedRuntime.title} data-settings-advanced-runtime>
        <AppConfigStatus status={settings.configStatus} />
        <SettingsCard aria-label={settings.advancedRuntime.title}>
          <SettingsRow
            title={settings.advancedRuntime.permissionConfirmationMode.label}
            description={settings.advancedRuntime.permissionConfirmationMode.hint}
          >
            <Select
              aria-label={settings.advancedRuntime.permissionConfirmationMode.label}
              size="sm"
              value={settings.advancedRuntime.permissionConfirmationMode.value}
              disabled={settings.advancedRuntime.permissionConfirmationMode.disabled}
              options={settings.advancedRuntime.permissionConfirmationMode.options}
              onChange={settings.advancedRuntime.permissionConfirmationMode.onChange}
            />
          </SettingsRow>

          <SettingsRow
            title={settings.advancedRuntime.systemNotificationsEnabled.label}
            description={settings.advancedRuntime.systemNotificationsEnabled.hint}
          >
            <Switch
              aria-label={settings.advancedRuntime.systemNotificationsEnabled.label}
              size="sm"
              checked={settings.advancedRuntime.systemNotificationsEnabled.value}
              disabled={settings.advancedRuntime.systemNotificationsEnabled.disabled}
              onCheckedChange={settings.advancedRuntime.systemNotificationsEnabled.onChange}
            />
          </SettingsRow>

          <SettingsRow
            title={settings.advancedRuntime.debugFeaturesEnabled.label}
            description={settings.advancedRuntime.debugFeaturesEnabled.hint}
          >
            <Switch
              aria-label={settings.advancedRuntime.debugFeaturesEnabled.label}
              size="sm"
              checked={settings.advancedRuntime.debugFeaturesEnabled.value}
              onCheckedChange={settings.advancedRuntime.debugFeaturesEnabled.onChange}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  )
}
