import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useMemorySettings } from '@hooks/settings/useMemorySettings'
import { useI18n } from '@/i18n'

export function MemorySettingsSection(): ReactElement {
  const { t } = useI18n()
  const memory = useMemorySettings()
  const diagnostics = memory.diagnostics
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
              onCheckedChange={(allowBatteryGrowth) =>
                memory.updateConfig({ allowBatteryGrowth })
              }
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
              ['workspace', 'settings.memoryCaptureWorkspaceLabel', 'settings.memoryCaptureWorkspaceHint'],
              ['computerUse', 'settings.memoryCaptureComputerUseLabel', 'settings.memoryCaptureComputerUseHint'],
              ['execution', 'settings.memoryCaptureExecutionLabel', 'settings.memoryCaptureExecutionHint'],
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
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryDiagnosticsTitle')}
        description={t('settings.memoryDiagnosticsDescription')}
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.memoryRuntimeStatusLabel')}
            description={
              diagnostics
                ? t('settings.memoryRuntimeStatusSummary', {
                    evidence: diagnostics.evidenceCount,
                    claims: diagnostics.claimCount,
                    pending: diagnostics.pendingEvidenceCount,
                    version: diagnostics.treeVersion,
                  })
                : t('settings.memoryRuntimeStatusLoading')
            }
          >
            <Inline gap="sm">
              <Button size="sm" variant="outline" disabled={memory.loading} onClick={memory.refresh}>
                {t('settings.memoryRefreshAction')}
              </Button>
              <Button size="sm" disabled={memory.running} onClick={memory.runNow}>
                {memory.running
                  ? t('settings.memoryRunInProgress')
                  : t('settings.memoryRunNowAction')}
              </Button>
            </Inline>
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryTreeStateLabel')}
            description={t('settings.memoryTreeStateHint')}
          >
            <span>
              {diagnostics
                ? t('settings.memoryTreeStateValue', {
                    concepts: diagnostics.conceptCount,
                    episodes: diagnostics.episodeCount,
                    relations: diagnostics.relationCount,
                    nodes: diagnostics.treeNodeCount,
                  })
                : '—'}
            </span>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  )
}
