import { ReasoningLevels } from '@velaros-ai/velaros/model/contracts'
import type { AuxiliaryModelSettingsCardProps } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatProviderModelCatalogs } from '@/hooks/chat/composer/useChatProviderModelCatalogs'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  buildAvailableProviderModelOptions,
  parseCloudManagedModelOptionValue,
} from '@/utils/model/modelOptions.utils'
import { useI18n } from '@/i18n/core/I18nContext'

/** 辅助任务的开关使用统一配置写路径，已打开的会话同步更新。 */
export function useAuxiliaryModelSettings(): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { modelProvider } = useAppConfig()
  const {
    auxiliaryModel: current,
    isReady,
    providerRuntimeConfigs,
    setAuxiliaryModelConfig,
  } = modelProvider
  const managedModels = useCloudManagedModelConfigs()
  const { catalogs } = useChatProviderModelCatalogs({ providerRuntimeConfigs })
  const providers = buildAvailableProviderModelOptions({
    config: null,
    providerRuntimeConfigs,
    selectedProvider: null,
    selectedModel: '',
    managedModels,
    providerCatalogs: catalogs,
    t,
  })
  const choices = providers.flatMap((provider) => {
    const managed = managedModels.find((item) => item.providerId === provider.value)
    return provider.models.flatMap((option) => {
      const model = managed
        ? parseCloudManagedModelOptionValue(managed.providerId, option.value)
        : option.value
      if (
        !model ||
        option.disabled ||
        catalogs[provider.value]?.models.some(
          (entry) => entry.id === model && entry.mediaGeneration
        )
      )
        return []
      return [
        {
          provider: provider.value,
          model,
          value: JSON.stringify([provider.value, model]),
          label: provider.label + ' / ' + option.label,
        },
      ]
    })
  })
  const value =
    current?.provider && current.model
      ? JSON.stringify([current.provider, current.model])
      : 'follow'
  const options = [
    { value: 'follow', label: t('settings.assistantFollowMain') },
    ...choices.map(({ value, label }) => ({ value, label })),
  ]
  if (current && !options.some((item) => item.value === value))
    options.push({ value, label: current.provider + ' / ' + current.model })

  return {
    assistant: {
      label: t('settings.assistantModel'),
      description: t('settings.assistantModelHint'),
      enabled: !!current?.enabled,
      disabled: !isReady,
      onChange: (enabled) => {
        void setAuxiliaryModelConfig({ enabled })
      },
      value,
      options,
      depth: {
        label: t('chat.composerThinkingDepth'),
        value: current?.reasoningLevel ?? 'auto',
        options: [
          { value: 'auto', label: t('settings.assistantDepthAuto') },
          ...ReasoningLevels.map((value) => ({
            value,
            label: t(`chat.composerThinkingDepth_${value}`),
          })),
        ],
        onChange: (reasoningLevel) => {
          void setAuxiliaryModelConfig({ reasoningLevel })
        },
      },
      onSelect: (next) => {
        const chosen = choices.find((item) => item.value === next)
        if (!chosen && next !== 'follow') return
        void setAuxiliaryModelConfig({
          provider: chosen?.provider ?? '',
          model: chosen?.model ?? '',
        })
      },
    },
    skillCapture: {
      label: t('settings.assistantSkillCapture'),
      description: t('settings.assistantSkillCaptureHint'),
      enabled: !!current?.skillCapture,
      disabled: !isReady,
      onChange: (skillCapture) => {
        void setAuxiliaryModelConfig({ skillCapture })
      },
    },
    suggestions: {
      label: t('settings.assistantNextSuggestions'),
      description: t('settings.assistantNextSuggestionsHint'),
      enabled: !!current?.nextSuggestions,
      disabled: !isReady,
      onChange: (nextSuggestions) => {
        void setAuxiliaryModelConfig({ nextSuggestions })
      },
    },
  }
}
