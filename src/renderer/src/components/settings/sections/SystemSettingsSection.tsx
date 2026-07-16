import type { ReactElement } from 'react'

import { Input } from '@velaros/ui/primitives/forms/Input'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui/product/layout/Settings'

import {
  DefaultEditorSelectRow,
  ProjectDiscoveryRootsPanel,
  SystemPromptAppendField,
} from '@components/business/system'
import { usePetWindowSettings } from '@hooks/settings/usePetWindowSettings'
import {
  useDefaultEditorSettings,
  useGitSettings,
  useSystemSettings,
} from '@hooks/settings/useSystemSettings'
import { useI18n } from '@/i18n'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { PrimaryColorPicker } from './PrimaryColorPicker'

export function SystemSettingsSection(): ReactElement {
  const { t } = useI18n()
  const settings = useSystemSettings()
  const defaultEditor = useDefaultEditorSettings()
  const gitSettings = useGitSettings()
  // 桌面宠物内测门控：普通账号暂不露出开关。
  const featureAccess = useCloudFeatureAccess()
  // 桌面宠物常驻开关（状态逻辑在 hooks/settings，组件保持纯渲染）。
  const petSettings = usePetWindowSettings()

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

        <SettingsRow
          title={settings.browserSearchEngine.label}
          description={settings.browserSearchEngine.hint}
        >
          <Select
            size="sm"
            value={settings.browserSearchEngine.value}
            options={settings.browserSearchEngine.options}
            onChange={settings.browserSearchEngine.onChange}
          />
        </SettingsRow>

        <SettingsRow
          title={settings.browserAutomationMode.label}
          description={settings.browserAutomationMode.hint}
        >
          <Select
            size="sm"
            value={settings.browserAutomationMode.value}
            options={settings.browserAutomationMode.options}
            onChange={settings.browserAutomationMode.onChange}
          />
        </SettingsRow>

        <SettingsRow title={settings.primaryColor.label} description={settings.primaryColor.hint}>
          <PrimaryColorPicker
            label={settings.primaryColor.label}
            value={settings.primaryColor.value}
            onChange={settings.primaryColor.onChange}
          />
        </SettingsRow>

        <DefaultEditorSelectRow
          title={defaultEditor.label}
          description={defaultEditor.hint}
          value={defaultEditor.value}
          options={defaultEditor.options}
          onChange={defaultEditor.onChange}
        />

        <ProjectDiscoveryRootsPanel {...settings.projectDiscoveryRoots} />

        <SystemPromptAppendField
          title={settings.systemPromptAppend.label}
          description={settings.systemPromptAppend.hint}
          value={settings.systemPromptAppend.value}
          rows={2}
          placeholder={settings.systemPromptAppend.placeholder}
          onChange={settings.systemPromptAppend.onChange}
        />

        {featureAccess.experimentalFeatures && (
          <SettingsRow title={t('settings.petLabel')} description={t('settings.petHint')}>
            <Switch
              size="sm"
              checked={petSettings.enabled}
              onCheckedChange={petSettings.onToggle}
            />
          </SettingsRow>
        )}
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

      <SettingsSection title={gitSettings.title}>
        <SettingsCard>
          <SettingsRow
            title={gitSettings.githubToken.label}
            description={gitSettings.githubToken.hint}
          >
            <Input
              size="sm"
              type="password"
              value={gitSettings.githubToken.value}
              placeholder={gitSettings.githubToken.placeholder}
              onChange={(event) => gitSettings.githubToken.onChange(event.target.value)}
            />
          </SettingsRow>

          <SettingsRow
            title={gitSettings.privateKeyPath.label}
            description={gitSettings.privateKeyPath.hint}
          >
            <Input
              size="sm"
              value={gitSettings.privateKeyPath.value}
              placeholder={gitSettings.privateKeyPath.placeholder}
              onChange={(event) => gitSettings.privateKeyPath.onChange(event.target.value)}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  )
}
