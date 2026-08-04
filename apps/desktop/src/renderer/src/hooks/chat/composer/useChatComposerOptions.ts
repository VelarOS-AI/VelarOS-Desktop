import { useCallback, useMemo } from 'react'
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
  getVelarManagedTierSelectionValue,
  parseVelarManagedTierOptionValue,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'
import { useCloudAccount, useCloudManagedModelConfig } from '@/runtime/account/CloudAccountContext'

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

export interface UseChatComposerOptionsReturn {
  availableSkillOptions: ChatInputSkillOption[]
  enabledSkillIds: string[]
  execution: ChatInputExecutionControl
  modelSelector?: ChatComposerModelSelectorControl
}

function isSkillAllowedInWorkspace(
  skill: SkillSummary,
  workspaceSpace: WorkspaceSpaceKind
): boolean {
  const capabilityScopes = skill.capabilityScopes ?? []
  return isEmpty(capabilityScopes) || capabilityScopes.includes(workspaceSpace)
}

function isUserSelectableSkill(skill: SkillSummary, workspaceSpace: WorkspaceSpaceKind): boolean {
  return skill.systemKind !== 'system-bound' && isSkillAllowedInWorkspace(skill, workspaceSpace)
}

export function buildUserSelectableSkillOptions(
  skills: readonly SkillSummary[],
  workspaceSpace: WorkspaceSpaceKind
): Pick<UseChatComposerOptionsReturn, 'availableSkillOptions' | 'enabledSkillIds'> {
  const userSelectableSkills = skills.filter((skill) =>
    isUserSelectableSkill(skill, workspaceSpace)
  )
  return {
    enabledSkillIds: userSelectableSkills.map((skill) => skill.id),
    availableSkillOptions: userSelectableSkills.map((skill) => ({
      id: skill.id,
      label: skill.name,
      description: skill.description,
      builtIn: skill.sourceKind === 'builtin',
    })),
  }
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
  const { updateManagedModelTier } = useCloudAccount()
  const managedModel = useCloudManagedModelConfig()
  const { availableSkillOptions, enabledSkillIds } = useMemo(
    () => buildUserSelectableSkillOptions(skills, workspaceSpace),
    [skills, workspaceSpace]
  )
  const providerModelOptions = useMemo(
    () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider,
        selectedModel,
        managedModel,
        t,
      }),
    [config, managedModel, providerRuntimeConfigs, selectedModel, selectedProvider, t]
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
  const execution: ChatInputExecutionControl = {}
  const visibleModel =
    effectiveSelection.provider === 'velar' && managedModel
      ? getVelarManagedTierSelectionValue(managedModel)
      : effectiveSelection.model
  const handleModelSelectionChange = useCallback(
    (provider: ChatProviderId, model: string): void => {
      const tier = provider === 'velar' ? parseVelarManagedTierOptionValue(model) : undefined
      if (tier && managedModel) {
        onModelSelectionChange(provider, managedModel.defaultModel)
        void updateManagedModelTier(tier).catch((error) => {
          Log.tag('cloud-account').warn('Failed to update the managed model tier', error)
        })
        return
      }
      onModelSelectionChange(provider, model)
    },
    [managedModel, onModelSelectionChange, updateManagedModelTier]
  )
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
      onChange: (provider, model) =>
        handleModelSelectionChange(provider as ChatProviderId, model),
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
