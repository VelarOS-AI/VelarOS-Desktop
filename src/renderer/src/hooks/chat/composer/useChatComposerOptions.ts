import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { SkillSummary } from '@velaros-ai/agent/protocol'
import { isEmpty, Log } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'
import type { ChatComposerModelSelectorControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputExecutionControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import type { ChatConfig } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  buildAvailableProviderModelOptions,
  getVelarManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseVelarManagedModelOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import {
  getProviderValidationRevision,
  subscribeProviderValidation,
} from '@utils/model/providerValidation.utils'
import { useI18n } from '@/i18n'
import { useCloudAccount, useCloudManagedModelConfig } from '@/runtime/account/CloudAccountContext'

import { buildUserSelectableSkillOptions } from './skillWorkspaceScope'
import { useChatProviderModelCatalog } from './useChatProviderModelCatalog'

interface UseChatComposerOptionsInput {
  config: ChatConfig
  isAwaitingInteraction: boolean
  isModelSaving: boolean
  isStreaming: boolean
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  skills: SkillSummary[]
  workspaceSpace: WorkspaceSpaceKind
}

interface UseChatComposerOptionsReturn {
  availableSkillOptions: ChatInputSkillOption[]
  enabledSkillIds: string[]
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
  skills,
  workspaceSpace,
}: UseChatComposerOptionsInput): UseChatComposerOptionsReturn {
  const { t } = useI18n()
  const { updateManagedModelSelection } = useCloudAccount()
  const managedModel = useCloudManagedModelConfig()
  const providerValidationRevision = useSyncExternalStore(
    subscribeProviderValidation,
    getProviderValidationRevision,
    getProviderValidationRevision
  )
  const { availableSkillOptions, enabledSkillIds } = useMemo(
    () => buildUserSelectableSkillOptions(skills, workspaceSpace),
    [skills, workspaceSpace]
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
  const providerCatalog = useChatProviderModelCatalog({
    config,
    provider: effectiveSelection.provider,
    providerRuntimeConfigs,
  })
  const providerModelOptions = useMemo(
    () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider,
        selectedModel,
        managedModel,
        providerCatalogs: providerCatalog ? { [effectiveSelection.provider]: providerCatalog } : {},
        workspaceSpace,
        t,
      }),
    [
      config,
      effectiveSelection.provider,
      managedModel,
      providerCatalog,
      providerValidationRevision,
      providerRuntimeConfigs,
      selectedModel,
      selectedProvider,
      t,
      workspaceSpace,
    ]
  )
  const execution: ChatInputExecutionControl = {}
  const visibleModel =
    effectiveSelection.provider === 'velar' && managedModel
      ? getVelarManagedModelSelectionValue(
          managedModel,
          getVelarManagedModelUseCase(workspaceSpace),
          selectedModel
        )
      : effectiveSelection.model
  const handleModelSelectionChange = useCallback(
    (provider: ChatProviderId, model: string): void => {
      const managedSelection =
        provider === 'velar' ? parseVelarManagedModelOptionValue(model) : undefined
      if (managedSelection && managedModel) {
        onModelSelectionChange(provider, managedSelection)
        void updateManagedModelSelection(managedSelection).catch((error) => {
          Log.tag('cloud-account').warn('Failed to update the managed model selection', error)
        })
        return
      }
      onModelSelectionChange(provider, model)
    },
    [managedModel, onModelSelectionChange, updateManagedModelSelection]
  )
  useEffect(() => {
    if (effectiveSelection.provider === 'velar' || !providerCatalog) return
    if (visibleModel.trim() && visibleModel.trim().toLowerCase() !== 'auto') return

    const providerOptions = providerModelOptions.find(
      (entry) => entry.value === effectiveSelection.provider
    )
    const firstConcreteModel = providerOptions?.models.find((model) => !model.disabled)?.value
    if (firstConcreteModel)
      handleModelSelectionChange(effectiveSelection.provider, firstConcreteModel)
  }, [
    effectiveSelection.provider,
    handleModelSelectionChange,
    providerCatalog,
    providerModelOptions,
    visibleModel,
  ])
  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (isEmpty(providerModelOptions)) return undefined

    return {
      // `label` 是**菜单里模型段的段头**（组件库此前一格都没渲染它，等于死数据；引擎会话接线时
      // 才被接上）。段头一直显示的是「模型」，所以这里给的也必须是它，不是按钮占位文案。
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
    availableSkillOptions,
    enabledSkillIds,
    execution,
    modelSelector,
  }
}

export { buildUserSelectableSkillOptions }
