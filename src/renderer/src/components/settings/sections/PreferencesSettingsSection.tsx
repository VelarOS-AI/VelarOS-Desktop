import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import { usePreferencesSettings } from '@/hooks/settings/usePreferencesSettings'

import { PrimaryColorPicker } from './PrimaryColorPicker'

/**
 * 偏好 —— 用户可直接理解和调整的产品表现。
 *
 * 具体 Mod 可以把自己的偏好分区贡献到同一页；宿主分区只保留跨 Mod 的基础偏好。
 */
export function PreferencesSettingsSection(): ReactElement {
  const settings = usePreferencesSettings()

  return (
    <SettingsSection title={settings.title}>
      <SettingsCard>
        <SettingsRow title={settings.language.label} description={settings.language.hint}>
          <Select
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
              checked={settings.productAnalytics.value}
              onCheckedChange={settings.productAnalytics.onChange}
            />
          </div>
        </SettingsRow>
      </SettingsCard>

      <SettingsSection title={settings.advancedRuntime.title} data-settings-advanced-runtime>
        <SettingsCard aria-label={settings.advancedRuntime.title}>
          <SettingsRow
            title={settings.advancedRuntime.permissionConfirmationMode.label}
            description={settings.advancedRuntime.permissionConfirmationMode.hint}
          >
            <Select
              size="sm"
              value={settings.advancedRuntime.permissionConfirmationMode.value}
              options={settings.advancedRuntime.permissionConfirmationMode.options}
              onChange={settings.advancedRuntime.permissionConfirmationMode.onChange}
            />
          </SettingsRow>

          <SettingsRow
            title={settings.advancedRuntime.workspaceSandboxEnabled.label}
            description={settings.advancedRuntime.workspaceSandboxEnabled.hint}
          >
            <Switch
              size="sm"
              checked={settings.advancedRuntime.workspaceSandboxEnabled.value}
              disabled={settings.advancedRuntime.workspaceSandboxEnabled.disabled}
              onCheckedChange={settings.advancedRuntime.workspaceSandboxEnabled.onChange}
            />
          </SettingsRow>

          <SettingsRow
            title={settings.advancedRuntime.systemNotificationsEnabled.label}
            description={settings.advancedRuntime.systemNotificationsEnabled.hint}
          >
            <Switch
              size="sm"
              checked={settings.advancedRuntime.systemNotificationsEnabled.value}
              disabled={settings.advancedRuntime.systemNotificationsEnabled.disabled}
              onCheckedChange={settings.advancedRuntime.systemNotificationsEnabled.onChange}
            />
          </SettingsRow>

          {import.meta.env.DEV && (
            <SettingsRow
              title={settings.advancedRuntime.debugFeaturesEnabled.label}
              description={settings.advancedRuntime.debugFeaturesEnabled.hint}
            >
              <Switch
                size="sm"
                checked={settings.advancedRuntime.debugFeaturesEnabled.value}
                onCheckedChange={settings.advancedRuntime.debugFeaturesEnabled.onChange}
              />
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  )
}
