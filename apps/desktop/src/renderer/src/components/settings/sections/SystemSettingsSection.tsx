import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import {
  DefaultEditorSelectRow,
  ProjectDiscoveryRootsPanel,
  SystemPromptAppendField,
} from '@components/business/system'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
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
  const proactiveCompanion = useSystemConfig().proactiveCompanion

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
          <>
            <SettingsRow title={t('settings.petLabel')} description={t('settings.petHint')}>
              <Switch
                size="sm"
                checked={petSettings.enabled}
                onCheckedChange={petSettings.onToggle}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveLabel')}
              description={t('settings.petProactiveHint')}
            >
              <Switch
                size="sm"
                checked={proactiveCompanion.config.enabled}
                onCheckedChange={(enabled) => void proactiveCompanion.setConfig({ enabled })}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveVoiceLabel')}
              description={t('settings.petProactiveVoiceHint')}
            >
              <Switch
                size="sm"
                checked={proactiveCompanion.config.voiceEnabled}
                disabled={!proactiveCompanion.config.enabled}
                onCheckedChange={(voiceEnabled) =>
                  void proactiveCompanion.setConfig({ voiceEnabled })
                }
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveMemoryLabel')}
              description={t('settings.petProactiveMemoryHint')}
            >
              <Switch
                size="sm"
                checked={proactiveCompanion.config.observeMemory}
                disabled={!proactiveCompanion.config.enabled}
                onCheckedChange={(observeMemory) =>
                  void proactiveCompanion.setConfig({ observeMemory })
                }
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveQuietHoursLabel')}
              description={t('settings.petProactiveQuietHoursHint')}
            >
              <div className="flex items-center gap-2">
                <Switch
                  size="sm"
                  checked={proactiveCompanion.config.quietHoursEnabled}
                  disabled={!proactiveCompanion.config.enabled}
                  onCheckedChange={(quietHoursEnabled) =>
                    void proactiveCompanion.setConfig({ quietHoursEnabled })
                  }
                />
                <Input
                  className="w-16"
                  size="sm"
                  type="number"
                  min={0}
                  max={23}
                  aria-label={t('settings.petProactiveQuietHoursStart')}
                  value={proactiveCompanion.config.quietHoursStart}
                  disabled={!proactiveCompanion.config.enabled}
                  onChange={(event) =>
                    void proactiveCompanion.setConfig({
                      quietHoursStart: Math.min(23, Math.max(0, +event.target.value)),
                    })
                  }
                />
                <span aria-hidden>–</span>
                <Input
                  className="w-16"
                  size="sm"
                  type="number"
                  min={0}
                  max={23}
                  aria-label={t('settings.petProactiveQuietHoursEnd')}
                  value={proactiveCompanion.config.quietHoursEnd}
                  disabled={!proactiveCompanion.config.enabled}
                  onChange={(event) =>
                    void proactiveCompanion.setConfig({
                      quietHoursEnd: Math.min(23, Math.max(0, +event.target.value)),
                    })
                  }
                />
              </div>
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveDailyBudgetLabel')}
              description={t('settings.petProactiveDailyBudgetHint')}
            >
              <Input
                className="w-20"
                size="sm"
                type="number"
                min={0}
                max={24}
                value={proactiveCompanion.config.dailyInterruptionLimit}
                disabled={!proactiveCompanion.config.enabled}
                onChange={(event) =>
                  void proactiveCompanion.setConfig({
                    dailyInterruptionLimit: Math.min(
                      24,
                      Math.max(0, +event.target.value)
                    ),
                  })
                }
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.petProactiveCooldownLabel')}
              description={t('settings.petProactiveCooldownHint')}
            >
              <div className="flex items-center gap-2">
                <Input
                  className="w-20"
                  size="sm"
                  type="number"
                  min={1}
                  max={1440}
                  aria-label={t('settings.petProactiveGlobalCooldown')}
                  value={proactiveCompanion.config.globalCooldownMinutes}
                  disabled={!proactiveCompanion.config.enabled}
                  onChange={(event) =>
                    void proactiveCompanion.setConfig({
                      globalCooldownMinutes: Math.min(
                        1440,
                        Math.max(1, +event.target.value)
                      ),
                    })
                  }
                />
                <span>/</span>
                <Input
                  className="w-20"
                  size="sm"
                  type="number"
                  min={1}
                  max={10080}
                  aria-label={t('settings.petProactiveTopicCooldown')}
                  value={proactiveCompanion.config.topicCooldownMinutes}
                  disabled={!proactiveCompanion.config.enabled}
                  onChange={(event) =>
                    void proactiveCompanion.setConfig({
                      topicCooldownMinutes: Math.min(
                        10080,
                        Math.max(1, +event.target.value)
                      ),
                    })
                  }
                />
              </div>
            </SettingsRow>
          </>
        )}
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
