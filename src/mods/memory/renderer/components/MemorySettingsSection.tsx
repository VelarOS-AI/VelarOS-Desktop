import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useI18n } from '@/i18n'

import { useMemorySettings } from '../hooks/useMemorySettings'

/**
 * 记忆 —— **只留要用户拨的开关**。
 *
 * 诊断读数（Evidence 条数 / 树版本 / 上次同步 / 后端支持哪些动词）与知识库索引统计已整体删除：
 * 它们是运行态读数，对用户没有可执行含义，却占了整页三分之二。要看运行态走 headless 与调试面板。
 */
export function MemorySettingsSection(): ReactElement {
  const { t } = useI18n()
  const memory = useMemorySettings()
  const disabled = !memory.config.enabled

  return (
    <SettingsSection
      title={t('settings.memoryTitle')}
      description={t('settings.memoryDescription')}
    >
      <SettingsSection
        title={t('settings.memoryOverviewTitle')}
        data-tour-id="memory-settings-options"
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.memoryEnabledLabel')}
            description={t('settings.memoryEnabledHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.enabled}
              onCheckedChange={(enabled) => memory.updateConfig({ enabled })}
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryBackgroundGrowthLabel')}
            description={t('settings.memoryBackgroundGrowthHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.backgroundGrowthEnabled}
              disabled={disabled}
              onCheckedChange={(backgroundGrowthEnabled) =>
                memory.updateConfig({ backgroundGrowthEnabled })
              }
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryAllowBatteryGrowthLabel')}
            description={t('settings.memoryAllowBatteryGrowthHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.allowBatteryGrowth}
              disabled={disabled || !memory.config.backgroundGrowthEnabled}
              onCheckedChange={(allowBatteryGrowth) => memory.updateConfig({ allowBatteryGrowth })}
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryAutomaticDeepRecallLabel')}
            description={t('settings.memoryAutomaticDeepRecallHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.automaticDeepRecallEnabled}
              onCheckedChange={(automaticDeepRecallEnabled) =>
                memory.updateConfig({ automaticDeepRecallEnabled })
              }
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryCaptureTitle')}
        description={t('settings.memoryCaptureDescription')}
      >
        <SettingsCard>
          {(
            [
              ['chat', 'settings.memoryCaptureChatLabel', 'settings.memoryCaptureChatHint'],
              [
                'workspace',
                'settings.memoryCaptureWorkspaceLabel',
                'settings.memoryCaptureWorkspaceHint',
              ],
              [
                'computerUse',
                'settings.memoryCaptureComputerUseLabel',
                'settings.memoryCaptureComputerUseHint',
              ],
              [
                'execution',
                'settings.memoryCaptureExecutionLabel',
                'settings.memoryCaptureExecutionHint',
              ],
            ] as const
          ).map(([source, label, hint]) => (
            <SettingsRow key={source} title={t(label)} description={t(hint)}>
              <Switch
                size="sm"
                checked={memory.config.capture[source]}
                disabled={disabled}
                onCheckedChange={(enabled) =>
                  memory.updateConfig({ capture: { [source]: enabled } })
                }
              />
            </SettingsRow>
          ))}
          {/* 采集是全局开关，撤回粒度在会话上——这里把那个入口指出来，否则用户只能整个关掉采集。 */}
          <SettingsRow
            title={t('settings.memoryCaptureExcludeSessionTitle')}
            description={t('settings.memoryCaptureExcludeSessionHint')}
          />
        </SettingsCard>
      </SettingsSection>

      {/*
        诊断 / 知识库 / 后端能力三块已删：它们是**读数**，不是决策。
        「Evidence 0 条」「上次同步 …」「这个后端支持哪些动词」对用户没有可执行含义，
        却占了整页三分之二。真要看运行态走 headless 与调试面板，设置页只留要拨的开关。
      */}
    </SettingsSection>
  )
}
