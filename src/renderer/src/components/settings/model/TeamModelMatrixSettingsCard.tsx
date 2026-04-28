import { useMemo, useState, type ReactElement } from 'react'
import {
  ChatProviderPresets,
  getChatProviderPreset,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import { isOpenRouterCompatibleProvider } from '@shared/constants/modelCatalog'
import { MaxExecutionStepCount, MinExecutionStepCount } from '@shared/constants/steps'
import { TeamStrategyOrder, TeamWorkerOrder } from '@shared/constants/team'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  TeamModelProviderTarget,
  TeamStrategy,
  TeamWorkerType,
} from '@shared/types'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { NumberInput, SegmentedControl, Select, SettingsCard, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/SettingsPage.module.css'
import { useChatConfig } from '@/hooks/chat'

const PROVIDER_DEFAULT_MODEL_VALUE = '__team-provider-default__'

function dedupe(values: string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []

  values.forEach((value) => {
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }

    seen.add(trimmed)
    normalized.push(trimmed)
  })

  return normalized
}

function parseAllowedModelList(value: string): string[] {
  return dedupe(value.split(/[\n,]+/))
}

function formatAllowedModelList(values: string[]): string {
  return values.join('\n')
}

function canUseOpenRouterRouting(
  providerTarget: TeamModelProviderTarget,
  chatProvider: ChatProviderId
): boolean {
  if (providerTarget === 'auto') {
    return true
  }

  if (providerTarget === 'chat-config') {
    return isOpenRouterCompatibleProvider(chatProvider)
  }

  return isOpenRouterCompatibleProvider(providerTarget)
}

function resolveWorkerLabel(
  workerType: TeamWorkerType,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (workerType) {
    case 'intake':
      return t('settings.teamWorkerIntake')
    case 'planner':
      return t('settings.teamWorkerPlanner')
    case 'scout':
      return t('settings.teamWorkerScout')
    case 'browser':
      return t('settings.teamWorkerBrowser')
    case 'executor':
      return t('settings.teamWorkerExecutor')
    case 'coder':
      return t('settings.teamWorkerCoder')
    case 'verifier':
      return t('settings.teamWorkerVerifier')
    default:
      return t('settings.teamWorkerSynthesizer')
  }
}

function resolveWorkerDescription(
  workerType: TeamWorkerType,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (workerType) {
    case 'intake':
      return t('settings.teamWorkerIntakeDescription')
    case 'planner':
      return t('settings.teamWorkerPlannerDescription')
    case 'scout':
      return t('settings.teamWorkerScoutDescription')
    case 'browser':
      return t('settings.teamWorkerBrowserDescription')
    case 'executor':
      return t('settings.teamWorkerExecutorDescription')
    case 'coder':
      return t('settings.teamWorkerCoderDescription')
    case 'verifier':
      return t('settings.teamWorkerVerifierDescription')
    default:
      return t('settings.teamWorkerSynthesizerDescription')
  }
}

function resolveStrategyLabel(strategy: TeamStrategy, t: ReturnType<typeof useI18n>['t']): string {
  switch (strategy) {
    case 'fast':
      return t('settings.teamStrategyFast')
    case 'deep':
      return t('settings.teamStrategyDeep')
    default:
      return t('settings.teamStrategyBalanced')
  }
}

function resolveModelOptions(
  providerTarget: TeamModelProviderTarget,
  currentModel: string,
  chatProvider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[],
  t: ReturnType<typeof useI18n>['t']
): Array<{ value: string; label: string }> {
  const providerIds =
    providerTarget === 'auto'
      ? ChatProviderPresets.map((preset) => preset.id)
      : [providerTarget === 'chat-config' ? chatProvider : providerTarget]

  const suggestions = dedupe([
    currentModel,
    ...providerIds.flatMap((providerId) => {
      const runtimeDefaultModel = providerRuntimeConfigs.find(
        (item) => item.provider === providerId
      )?.defaultModel
      return getVisibleProviderModels(providerId, [
        runtimeDefaultModel ?? '',
        ...getChatProviderPreset(providerId).modelSuggestions,
      ])
    }),
  ])

  return [
    { value: PROVIDER_DEFAULT_MODEL_VALUE, label: t('settings.teamMatrixUseProviderDefault') },
    ...suggestions.map((model) => ({
      value: model,
      label: model,
    })),
  ]
}

export function TeamModelMatrixSettingsCard(): ReactElement {
  const { t } = useI18n()
  const { teamModelMatrix, providerRuntimeConfigs, setTeamWorkerModelConfig } = useSystemConfig()
  const { config: chatConfig } = useChatConfig()
  const [editingStrategy, setEditingStrategy] = useState<TeamStrategy>('balanced')

  const strategyOptions = useMemo(
    () =>
      TeamStrategyOrder.map((strategy) => ({
        value: strategy,
        label: resolveStrategyLabel(strategy, t),
      })),
    [t]
  )

  const providerOptions = useMemo(
    () => [
      {
        value: 'auto' as const,
        label: t('settings.teamMatrixProviderAuto'),
      },
      {
        value: 'chat-config' as const,
        label: t('settings.teamMatrixProviderChatConfig'),
      },
      ...ChatProviderPresets.map((preset) => ({
        value: preset.id,
        label: preset.label,
      })),
    ],
    [t]
  )

  return (
    <SettingsCard className={styles.teamMatrixCard}>
      <div className={styles.teamMatrixHeader}>
        <div className={styles.teamMatrixCopy}>
          <p className={styles.teamMatrixTitle}>{t('settings.teamMatrixTitle')}</p>
          <p className={styles.note}>{t('settings.teamMatrixHint')}</p>
        </div>
        <div className={styles.teamMatrixStrategyPicker}>
          <SegmentedControl
            value={editingStrategy}
            options={strategyOptions}
            onChange={setEditingStrategy}
          />
        </div>
      </div>

      <div className={styles.teamMatrixTable}>
        <div className={styles.teamMatrixTableHeader}>
          <span>{t('settings.teamMatrixWorkerLabel')}</span>
          <span>{t('settings.teamMatrixProviderLabel')}</span>
          <span>{t('settings.teamMatrixAllowedModelsLabel')}</span>
          <span>{t('settings.teamMatrixMaxStepsLabel')}</span>
        </div>

        {TeamWorkerOrder.map((workerType) => {
          const workerConfig = teamModelMatrix[editingStrategy][workerType]
          const isOpenRouterRouted = canUseOpenRouterRouting(
            workerConfig.provider,
            chatConfig.provider
          )
          const modelOptions = resolveModelOptions(
            workerConfig.provider,
            workerConfig.model,
            chatConfig.provider,
            providerRuntimeConfigs,
            t
          )

          return (
            <div key={`${editingStrategy}:${workerType}`} className={styles.teamMatrixRow}>
              <div className={styles.teamMatrixWorkerCopy}>
                <span className={styles.teamMatrixWorkerLabel}>
                  {resolveWorkerLabel(workerType, t)}
                </span>
                <span className={styles.teamMatrixWorkerDescription}>
                  {resolveWorkerDescription(workerType, t)}
                </span>
              </div>

              <Select
                className={styles.selectControl}
                size="sm"
                value={workerConfig.provider}
                options={providerOptions}
                onChange={(value) => {
                  void setTeamWorkerModelConfig(editingStrategy, workerType, {
                    provider: value as TeamModelProviderTarget,
                    model: value === 'auto' ? '' : workerConfig.model,
                  })
                }}
              />

              {isOpenRouterRouted ? (
                <Textarea
                  className={styles.teamMatrixModelList}
                  size="sm"
                  value={formatAllowedModelList(workerConfig.allowedModels)}
                  placeholder={t('settings.teamMatrixAllowedModelsPlaceholder')}
                  rows={3}
                  onChange={(event) => {
                    void setTeamWorkerModelConfig(editingStrategy, workerType, {
                      allowedModels: parseAllowedModelList(event.target.value),
                      model: '',
                    })
                  }}
                />
              ) : (
                <Select
                  className={styles.selectControl}
                  size="sm"
                  value={workerConfig.model || undefined}
                  options={modelOptions}
                  placeholder={t('settings.teamMatrixUseProviderDefault')}
                  onChange={(value) => {
                    void setTeamWorkerModelConfig(editingStrategy, workerType, {
                      model: value === PROVIDER_DEFAULT_MODEL_VALUE ? '' : value,
                    })
                  }}
                />
              )}

              <NumberInput
                className={styles.inputControl}
                size="sm"
                min={MinExecutionStepCount}
                max={MaxExecutionStepCount}
                value={workerConfig.maxSteps}
                onChange={(value) => {
                  void setTeamWorkerModelConfig(editingStrategy, workerType, {
                    maxSteps: value,
                  })
                }}
              />
            </div>
          )
        })}
      </div>
    </SettingsCard>
  )
}
