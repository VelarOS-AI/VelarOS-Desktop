import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import type { ChatComposerModelSelectorControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputExecutionControl } from '@velaros-ai/ui/conversation/composer'
import { isEmpty } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/velaros/model/contracts'

import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  buildAvailableProviderModelOptions,
  getCloudManagedModelSelectionValue,
  parseCloudManagedModelOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@/utils/model/modelOptions.utils'
import {
  getProviderValidationRevision,
  subscribeProviderValidation,
} from '@/utils/model/providerValidation.utils'

import { useChatProviderModelCatalogs } from './useChatProviderModelCatalogs'

interface UseChatComposerOptionsInput {
  config: Nullable<ChatConfig>
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
}

interface UseChatComposerOptionsReturn {
  execution: ChatInputExecutionControl
  modelSelector?: ChatComposerModelSelectorControl
}

export function useChatComposerOptions({
  config,
  onModelSelectionChange,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
}: UseChatComposerOptionsInput): UseChatComposerOptionsReturn {
  const { t } = useI18n()
  const managedModels = useCloudManagedModelConfigs()
  const providerValidationRevision = useSyncExternalStore(
    subscribeProviderValidation,
    getProviderValidationRevision,
    getProviderValidationRevision
  )
  const effectiveSelection = useMemo(
    () =>
      resolveEffectiveProviderModelSelection({
        config,
        providerRuntimeConfigs,
        selectedProvider,
        selectedModel,
      }),
    [config, providerRuntimeConfigs, selectedModel, selectedProvider]
  )
  const providerCatalogs = useChatProviderModelCatalogs({
    providerRuntimeConfigs,
  })
  const managedModel = managedModels.find(
    (entry) => entry.providerId === effectiveSelection?.provider
  )
  const providerModelOptions = useMemo(
    () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider,
        selectedModel,
        managedModels,
        providerCatalogs,
        t,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- providerValidationRevision 是有意加的重算信号：服务商校验结果变了，候选模型要跟着刷新
    [
      config,
      managedModels,
      providerCatalogs,
      providerValidationRevision,
      providerRuntimeConfigs,
      selectedModel,
      selectedProvider,
      t,
    ]
  )
  const execution: ChatInputExecutionControl = {}
  const visibleModel = managedModel
    ? getCloudManagedModelSelectionValue(managedModel, undefined, selectedModel)
    : (effectiveSelection?.model ?? '')
  const handleModelSelectionChange = useCallback(
    (provider: ChatProviderId, model: string): void => {
      const providerManagedModel = managedModels.find((entry) => entry.providerId === provider)
      const managedSelection = providerManagedModel
        ? parseCloudManagedModelOptionValue(providerManagedModel.providerId, model)
        : undefined
      onModelSelectionChange(provider, managedSelection ?? model)
    },
    [managedModels, onModelSelectionChange]
  )
  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (isEmpty(providerModelOptions)) return undefined

    return {
      // `label` 是**菜单里模型段的段头**。段头一直显示的是「模型」，所以这里给的也必须是它，
      // 不是按钮占位文案。
      label: t('chat.composerModelSection'),
      provider: effectiveSelection?.provider ?? '',
      model: visibleModel,
      providers: providerModelOptions,
      onChange: (provider, model) => handleModelSelectionChange(provider as ChatProviderId, model),
    }
  }, [
    effectiveSelection?.provider,
    handleModelSelectionChange,
    providerModelOptions,
    t,
    visibleModel,
  ])

  return {
    execution,
    modelSelector,
  }
}
