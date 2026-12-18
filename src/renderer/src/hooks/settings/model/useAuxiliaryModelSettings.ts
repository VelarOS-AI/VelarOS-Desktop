import { AuxiliaryModelTaskIds } from '@velaros/ipc'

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
  const { auxiliaryModels, isReady, providerRuntimeConfigs, setAuxiliaryModelConfig } =
    useAppConfig().modelProvider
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
  const current = auxiliaryModels?.assistant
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
    memory: {
      label: t('settings.assistantMemory'),
      enabled: !!current?.automaticMemory,
      onChange: (automaticMemory) => {
        void setAuxiliaryModelConfig('assistant', { automaticMemory })
      },
    },
    assistantModel: {
      value,
      options,
      onChange: (next): void => {
        const chosen = choices.find((item) => item.value === next)
        if (!chosen && next !== 'follow') return
        void setAuxiliaryModelConfig('assistant', {
          provider: chosen?.provider ?? '',
          model: chosen?.model ?? '',
        })
      },
    },
    items: AuxiliaryModelTaskIds.map((taskId) => ({
      taskId,
      title: t(`settings.auxiliaryModelTask.${taskId}.label`),
      description: t(`settings.auxiliaryModelTask.${taskId}.hint`),
      enabled: auxiliaryModels?.[taskId].enabled ?? false,
      disabled: !isReady,
      enabledLabel: t(`settings.auxiliaryModelTask.${taskId}.enabledLabel`),
      onEnabledChange: (enabled: boolean): void => {
        void setAuxiliaryModelConfig(taskId, { enabled })
      },
    })),
  }
}
