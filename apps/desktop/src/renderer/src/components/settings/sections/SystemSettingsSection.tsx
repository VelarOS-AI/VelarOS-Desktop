import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { ProjectDiscoveryRootsPanel } from '@components/business/system'
import { useGitSettings, useSystemSettings } from '@hooks/settings/useSystemSettings'

/**
 * 系统 —— **这台机器怎么跑**。
 *
 * 与「偏好」分家（见 `PreferencesSettingsSection`）：那边是这个人想怎么用，本页是本机的运行
 * 方式与凭证——浏览器怎么承载、哪些目录参与项目发现、运行时的几个高风险开关、Git 凭证。
 * 桌宠那一整组已经搬去它自己的 tab（`PetSettingsSection`）。
 */
export function SystemSettingsSection(): ReactElement {
  const settings = useSystemSettings()
  const gitSettings = useGitSettings()

  return (
    <SettingsSection title={settings.title}>
      <SettingsCard>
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

        <ProjectDiscoveryRootsPanel {...settings.projectDiscoveryRoots} />
      </SettingsCard>

      <SettingsSection title={settings.advancedRuntime.title} data-settings-advanced-runtime>
        <SettingsCard aria-label={settings.advancedRuntime.title}>
          <SettingsRow
            title={settings.advancedRuntime.agentEnginesEnabled.label}
            description={settings.advancedRuntime.agentEnginesEnabled.hint}
          >
            <Switch
              size="sm"
              checked={settings.advancedRuntime.agentEnginesEnabled.value}
              onCheckedChange={settings.advancedRuntime.agentEnginesEnabled.onChange}
            />
          </SettingsRow>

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
            control="md"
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
            control="md"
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
