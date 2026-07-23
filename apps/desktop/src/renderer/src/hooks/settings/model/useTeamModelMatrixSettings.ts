import { useMemo, useState } from 'react'

import {
  ChatProviderPresets,
  getModelProviderManifest,
  getVisibleProviderModels,
} from '@velaros/core/constants/chat'
import { isOpenRouterCompatibleProvider } from '@velaros/core/constants/modelCatalog'
import { TeamWorkerOrder, ThinkingDepthOrder } from '@velaros/core/constants/team'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  TeamModelProviderTarget,
  TeamWorkerType,
  ThinkingDepth,
} from '@velaros/core/types'

import type {
  TeamModelMatrixCardProps,
  TeamModelMatrixProviderOption,
  TeamModelMatrixRowViewModel,
  TeamModelMatrixStrategyOption,
} from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { isProviderAvailableForModelSelection } from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

const PROVIDER_DEFAULT_MODEL_VALUE = '__team-provider-default__'

function dedupe(values: string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []

  values.forEach((value) => {
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) return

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
  switch (providerTarget) {
    case 'auto': {
      return true
    }
    case 'chat-config': {
      return isOpenRouterCompatibleProvider(chatProvider)
    }
    default: {
      return isOpenRouterCompatibleProvider(providerTarget)
    }
  }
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

function resolveStrategyLabel(strategy: ThinkingDepth, t: ReturnType<typeof useI18n>['t']): string {
  switch (strategy) {
    case 'fast':
      return t('settings.runStrategyFast')
    case 'deep':
      return t('settings.runStrategyDeep')
    default:
      return t('settings.runStrategyBalanced')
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
      ? ChatProviderPresets.filter((preset) =>
          isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs)
        ).map((preset) => preset.id)
      : [providerTarget === 'chat-config' ? chatProvider : providerTarget]

  const suggestions = dedupe([
    currentModel,
    ...providerIds.flatMap((providerId) => {
      const runtimeDefaultModel = providerRuntimeConfigs.find(
        (item) => item.provider === providerId
      )?.defaultModel
      return getVisibleProviderModels(providerId, [
        runtimeDefaultModel ?? '',
        ...getModelProviderManifest(providerId).modelSuggestions,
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

export function useTeamModelMatrixSettings(): TeamModelMatrixCardProps {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { modelProvider, teamModel } = useSystemConfig()
  const { providerRuntimeConfigs } = modelProvider
  const { teamModelMatrix, setTeamWorkerModelConfig } = teamModel
  const { config: chatConfig } = useChatConfig()
  const [editingStrategy, setEditingStrategy] = useState<ThinkingDepth>('balanced')

  const strategyOptions = useMemo(
    (): TeamModelMatrixStrategyOption[] =>
      ThinkingDepthOrder.map((strategy) => ({
        value: strategy,
        label: resolveStrategyLabel(strategy, t),
      })),
    [t]
  )

  const providerOptions = useMemo(
    (): TeamModelMatrixProviderOption[] => [
      {
        value: 'auto' as const,
        label: t('settings.teamMatrixProviderAuto'),
      },
      {
        value: 'chat-config' as const,
        label: t('settings.teamMatrixProviderChatConfig'),
      },
      ...ChatProviderPresets.filter(
        (preset) =>
          isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
          (!preset.debugOnly ||
            debugFeaturesEnabled ||
            TeamWorkerOrder.some(
              (workerType) => teamModelMatrix[editingStrategy][workerType].provider === preset.id
            ))
      ).map((preset) => ({
        value: preset.id,
        label: preset.label,
      })),
    ],
    [debugFeaturesEnabled, editingStrategy, providerRuntimeConfigs, t, teamModelMatrix]
  )

  const rows = useMemo(
    (): TeamModelMatrixRowViewModel[] =>
      TeamWorkerOrder.map((workerType) => {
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

        return {
          id: workerType,
          workerLabel: resolveWorkerLabel(workerType, t),
          workerDescription: resolveWorkerDescription(workerType, t),
          provider: {
            value: workerConfig.provider,
            options: providerOptions,
            onChange: (value) => {
              void setTeamWorkerModelConfig(editingStrategy, workerType, {
                provider: value,
                model: value === 'auto' ? '' : workerConfig.model,
              })
            },
          },
          model: isOpenRouterRouted
            ? {
                kind: 'allowed-list',
                value: formatAllowedModelList(workerConfig.allowedModels),
                placeholder: t('settings.teamMatrixAllowedModelsPlaceholder'),
                rows: 3,
                onChange: (value) => {
                  void setTeamWorkerModelConfig(editingStrategy, workerType, {
                    allowedModels: parseAllowedModelList(value),
                    model: '',
                  })
                },
              }
            : {
                kind: 'single-select',
                value: workerConfig.model || undefined,
                options: modelOptions,
                placeholder: t('settings.teamMatrixUseProviderDefault'),
                onChange: (value) => {
                  void setTeamWorkerModelConfig(editingStrategy, workerType, {
                    model: value === PROVIDER_DEFAULT_MODEL_VALUE ? '' : value,
                  })
                },
              },
        }
      }),
    [
      chatConfig.provider,
      editingStrategy,
      providerOptions,
      providerRuntimeConfigs,
      setTeamWorkerModelConfig,
      t,
      teamModelMatrix,
    ]
  )

  return {
    copy: {
      title: t('settings.teamMatrixTitle'),
      hint: t('settings.teamMatrixHint'),
      workerColumnLabel: t('settings.teamMatrixWorkerLabel'),
      providerColumnLabel: t('settings.teamMatrixProviderLabel'),
      modelColumnLabel: t('settings.teamMatrixAllowedModelsLabel'),
    },
    strategy: editingStrategy,
    strategyOptions,
    rows,
    onStrategyChange: setEditingStrategy,
  }
}
