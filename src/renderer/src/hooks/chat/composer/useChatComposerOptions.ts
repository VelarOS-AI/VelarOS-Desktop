import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { SkillSummary } from '@velaros-ai/agent/protocol'
import { isEmpty, Log } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'
import type { ChatComposerModelSelectorControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputExecutionControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import type { ChatConfig } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import {
  buildAvailableProviderModelOptions,
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import {
  getProviderValidationRevision,
  subscribeProviderValidation,
} from '@utils/model/providerValidation.utils'
import { useI18n } from '@/i18n'
import { useCloudAccount, useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'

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
  /** `null` = 技能目录还没到（见 useInstalledSkills）。 */
  skills: Nullable<SkillSummary[]>
  workspaceSpace: WorkspaceSpaceKind
}

interface UseChatComposerOptionsReturn {
  availableSkillOptions: ChatInputSkillOption[]
  /** `null` = 本空间可选技能尚未知，已选技能此时不得按它收敛。 */
  enabledSkillIds: Nullable<string[]>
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
  const { setProviderRuntimeConfig } = useAppConfig().modelProvider
  const { updateManagedModelSelection } = useCloudAccount()
  const managedModels = useCloudManagedModelConfigs()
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
        providerCatalogs: providerCatalog ? { [effectiveSelection.provider]: providerCatalog } : {},
        workspaceSpace,
        t,
      }),
    [
      config,
      effectiveSelection.provider,
      managedModels,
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
    if (managedModel || !providerCatalog) return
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
    managedModel,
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
