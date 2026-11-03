import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import { isEmpty, Log } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/velaros/model/contracts'
import type { ChatComposerModelSelectorControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputExecutionControl } from '@velaros-ai/ui/conversation/composer'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount, useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  buildAvailableProviderModelOptions,
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@/utils/model/modelOptions.utils'
import {
  getProviderValidationRevision,
  subscribeProviderValidation,
} from '@/utils/model/providerValidation.utils'

import { useChatProviderModelCatalogs } from './useChatProviderModelCatalogs'

interface UseChatComposerOptionsInput {
  config: ChatConfig
  isAwaitingInteraction: boolean
  isModelSaving: boolean
  isStreaming: boolean
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  workspaceSpace: WorkspaceSpaceKind
}

interface UseChatComposerOptionsReturn {
  execution: ChatInputExecutionControl
  modelSelector?: ChatComposerModelSelectorControl
}

export function useChatComposerOptions({
  config,
  isAwaitingInteraction,
  isModelSaving,
  isStreaming,
  onModelSelectionChange,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
  workspaceSpace,
}: UseChatComposerOptionsInput): UseChatComposerOptionsReturn {
  const { t } = useI18n()
  const { setProviderRuntimeConfig } = useAppConfig().modelProvider
  const { updateManagedModelSelection } = useCloudAccount()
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
  const { catalogs: providerCatalogs, pendingProviders } = useChatProviderModelCatalogs({
    config,
    providerRuntimeConfigs,
  })
  const managedModel = managedModels.find(
    (entry) => entry.providerId === effectiveSelection.provider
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
        workspaceSpace,
        t,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- providerValidationRevision 是有意加的重算信号：服务商校验结果变了，候选模型要跟着刷新
    [
      config,
      effectiveSelection.provider,
      managedModels,
      providerCatalogs,
      providerValidationRevision,
      providerRuntimeConfigs,
      selectedModel,
      selectedProvider,
      t,
      workspaceSpace,
    ]
  )
  const execution: ChatInputExecutionControl = {}
  const visibleModel = managedModel
    ? getCloudManagedModelSelectionValue(
        managedModel,
        getVelarManagedModelUseCase(workspaceSpace),
        selectedModel
      )
    : effectiveSelection.model
  const handleModelSelectionChange = useCallback(
    (provider: ChatProviderId, model: string): void => {
      const providerManagedModel = managedModels.find((entry) => entry.providerId === provider)
      const managedSelection = providerManagedModel
        ? parseCloudManagedModelOptionValue(providerManagedModel.providerId, model)
        : undefined
      if (managedSelection && providerManagedModel) {
        onModelSelectionChange(provider, managedSelection)
        void setProviderRuntimeConfig(provider, {
          enabled: true,
          defaultModel: managedSelection,
        })
        if (providerManagedModel.providerId === 'velaros')
          void updateManagedModelSelection(managedSelection).catch((error) => {
            Log.tag('cloud-account').warn('Failed to update the managed model selection', error)
          })
        return
      }
      onModelSelectionChange(provider, model)
    },
    [managedModels, onModelSelectionChange, setProviderRuntimeConfig, updateManagedModelSelection]
  )
  useEffect(() => {
    if (pendingProviders.includes(effectiveSelection.provider)) return
    const providerOptions = providerModelOptions.find(
      (entry) => entry.value === effectiveSelection.provider
    )
    if (providerOptions?.models.some((model) => model.value === visibleModel && !model.disabled))
      return
    const fallback = providerOptions ?? providerModelOptions[0]
    const firstConcreteModel = fallback?.models.find((model) => !model.disabled)?.value
    if (firstConcreteModel) handleModelSelectionChange(fallback.value, firstConcreteModel)
  }, [
    effectiveSelection.provider,
    handleModelSelectionChange,
    pendingProviders,
    providerModelOptions,
    visibleModel,
  ])
  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (isEmpty(providerModelOptions)) return undefined

    return {
      // `label` 是**菜单里模型段的段头**。段头一直显示的是「模型」，所以这里给的也必须是它，
      // 不是按钮占位文案。
      label: t('chat.composerModelSection'),
      provider: effectiveSelection.provider,
      model: visibleModel,
      providers: providerModelOptions,
      disabled: isStreaming || isModelSaving || isAwaitingInteraction,
      onChange: (provider, model) => handleModelSelectionChange(provider as ChatProviderId, model),
    }
  }, [
    effectiveSelection.provider,
    handleModelSelectionChange,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    providerModelOptions,
    t,
    visibleModel,
  ])

  return {
    execution,
    modelSelector,
  }
}
