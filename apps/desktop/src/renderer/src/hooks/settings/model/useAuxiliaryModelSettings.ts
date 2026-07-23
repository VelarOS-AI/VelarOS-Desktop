import { useCallback, useEffect, useMemo, useState } from 'react'

import { ChatProviderPresets } from '@velaros/core/constants/chat'
import type {
  AuxiliaryModelConfigs,
  AuxiliaryModelProviderTarget,
  AuxiliaryModelTaskId,
} from '@velaros/core/types'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'

import type { AuxiliaryModelSettingsCardProps } from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { isProviderAvailableForModelSelection } from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

export const GeneralAuxiliaryModelTaskOrder: AuxiliaryModelTaskId[] = [
  'thinkingTranslation',
  'gitCommitMessage',
  'subAgentGuidanceRelay',
  'sessionHandoffBrief',
  'chatSuggestions',
  'webAgentDispatch',
]

function createModelDrafts(configs: AuxiliaryModelConfigs): Record<AuxiliaryModelTaskId, string> {
  return Object.fromEntries(
    Object.entries(configs).map(([taskId, config]) => [taskId, config.model])
  ) as Record<AuxiliaryModelTaskId, string>
}

export function useAuxiliaryModelSettings(
  taskOrder: readonly AuxiliaryModelTaskId[] = GeneralAuxiliaryModelTaskOrder
): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { auxiliaryModels, providerRuntimeConfigs, thinking, setAuxiliaryModelConfig } =
    useSystemConfig().modelProvider
  const [modelDrafts, setModelDrafts] = useState(() => createModelDrafts(auxiliaryModels))

  useEffect(() => {
    setModelDrafts(createModelDrafts(auxiliaryModels))
  }, [auxiliaryModels])

  const buildProviderOptions = useCallback(
    (
      selectedProvider: AuxiliaryModelProviderTarget
    ): Array<SelectOption<AuxiliaryModelProviderTarget>> => [
      {
        value: 'chat-config',
        label: t('settings.providerFollowChatAuto'),
        description: t('settings.providerFollowChatAutoHint'),
      },
      ...ChatProviderPresets.filter(
        (preset) =>
          isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
          (!preset.debugOnly || debugFeaturesEnabled || preset.id === selectedProvider)
      ).map((preset) => ({
        value: preset.id,
        label: preset.label,
        description: preset.description,
      })),
    ],
    [debugFeaturesEnabled, providerRuntimeConfigs, t]
  )

  return useMemo(
    (): AuxiliaryModelSettingsCardProps => ({
      items: taskOrder.map((taskId) => {
        const config = auxiliaryModels[taskId]
        const providerOptions = buildProviderOptions(config.provider)
        if (taskId === 'webAgentDispatch' && providerOptions[0]) {
          providerOptions[0] = {
            ...providerOptions[0],
            label: t('settings.webAgentDispatchAuto'),
            description: t('settings.webAgentDispatchAutoHint'),
          }
        }
        const optionValueSet = new Set(providerOptions.map((option) => option.value))
        const providerSelection = optionValueSet.has(config.provider)
          ? config.provider
          : 'chat-config'
        const taskLabel = t(`settings.auxiliaryModelTask.${taskId}.label`)

        return {
          taskId,
          title: taskLabel,
          description: t(`settings.auxiliaryModelTask.${taskId}.hint`),
          ...(taskId === 'thinkingTranslation'
            ? {
                enabled: thinking.autoTranslateThinking,
                enabledLabel: t('settings.thinkingAutoTranslateLabel'),
                onEnabledChange: (enabled: boolean) => {
                  void thinking.setAutoTranslateThinking(enabled)
                },
              }
            : taskId === 'chatSuggestions'
              ? {
                  enabled: config.enabled !== false,
                  enabledLabel: t('settings.auxiliaryModelTask.chatSuggestions.enabledLabel'),
                  onEnabledChange: (enabled: boolean) => {
                    void setAuxiliaryModelConfig(taskId, { enabled })
                  },
                }
              : {}),
          providerSelection,
          providerOptions,
          modelDraft: modelDrafts[taskId],
          modelLabel: t('settings.auxiliaryModelModelLabel', { task: taskLabel }),
          modelHint: t('settings.auxiliaryModelModelHint'),
          modelPlaceholder: t('settings.auxiliaryModelModelPlaceholder'),
          setModelDraft: (value: string) => {
            setModelDrafts((current) => ({
              ...current,
              [taskId]: value,
            }))
          },
          onProviderChange: (provider: AuxiliaryModelProviderTarget) => {
            void setAuxiliaryModelConfig(taskId, { provider })
          },
          onModelDraftCommit: () => {
            const next = modelDrafts[taskId].trim()
            if (next === config.model) return

            void setAuxiliaryModelConfig(taskId, { model: next })
          },
        }
      }),
    }),
    [
      auxiliaryModels,
      buildProviderOptions,
      modelDrafts,
      setAuxiliaryModelConfig,
      t,
      taskOrder,
      thinking,
    ]
  )
}
