import { useMemo } from 'react'

import type {
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AgentSkillConfig,
  ChatConfig,
  ChatProviderId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
} from '@shared/types'
import type { ChatComposerModelSelectorControl } from '@components/chat/composer/ChatComposer'
import type { ChatInputExecutionControl } from '@components/chat/composer/ChatInput'
import type { ChatInputSkillOption } from '@components/chat/composer/chatInputTypes'
import {
  buildAvailableProviderModelOptions,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

interface UseChatComposerOptionsInput {
  agentExperienceMode: AgentExperienceMode
  config: ChatConfig
  isAwaitingInteraction: boolean
  isModelSaving: boolean
  isStreaming: boolean
  onAgentExperienceModeChange: (mode: AgentExperienceMode) => void
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  onPermissionApprovalModeChange: (mode: SessionPermissionApprovalMode) => void
  onAutoMemoryEnabledChange: (enabled: boolean) => void
  onThinkingDepthChange: (strategy: ThinkingDepth) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  skills: AgentSkillConfig[]
  permissionApprovalMode: SessionPermissionApprovalMode
  thinkingDepth: ThinkingDepth
  autoMemoryEnabled: boolean
}

interface UseChatComposerOptionsReturn {
  availableSkillOptions: ChatInputSkillOption[]
  enabledSkillIds: string[]
  execution: ChatInputExecutionControl
  modelSelector?: ChatComposerModelSelectorControl
}

export function useChatComposerOptions({
  agentExperienceMode,
  config,
  isAwaitingInteraction,
  isModelSaving,
  isStreaming,
  onAgentExperienceModeChange,
  onModelSelectionChange,
  onPermissionApprovalModeChange,
  onAutoMemoryEnabledChange,
  onThinkingDepthChange,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
  skills,
  permissionApprovalMode,
  thinkingDepth,
  autoMemoryEnabled,
}: UseChatComposerOptionsInput): UseChatComposerOptionsReturn {
  const { t } = useI18n()
  const enabledSkills = useMemo(() => skills.filter((skill) => skill.enabled), [skills])
  const enabledSkillIds = useMemo(() => enabledSkills.map((skill) => skill.id), [enabledSkills])
  const availableSkillOptions = useMemo(
    () =>
      enabledSkills.map((skill) => ({
        id: skill.id,
        label: skill.label,
        description: skill.description,
      })),
    [enabledSkills]
  )
  const thinkingDepthOptions = useMemo(
    () =>
      [
        { value: 'fast' as const, label: t('settings.thinkingDepthFast') },
        { value: 'balanced' as const, label: t('settings.thinkingDepthBalanced') },
        { value: 'deep' as const, label: t('settings.thinkingDepthDeep') },
      ] satisfies Array<{ value: ThinkingDepth; label: string }>,
    [t]
  )
  const providerModelOptions = useMemo(
    () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider,
        selectedModel,
        t,
      }),
    [config, providerRuntimeConfigs, selectedModel, selectedProvider, t]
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
  const teamModeAvailable = !providerModelOptions.isEmpty
  const execution = useMemo(
    (): ChatInputExecutionControl => ({
      agentExperienceMode,
      teamModeAvailable,
      teamModeUnavailableReason: t('chat.composerTeamProviderRequired'),
      thinkingDepth,
      thinkingDepthOptions,
      autoMemoryEnabled,
      permissionApprovalMode,
      onAgentExperienceModeChange,
      onPermissionApprovalModeChange,
      onAutoMemoryEnabledChange,
      onThinkingDepthChange,
    }),
    [
      agentExperienceMode,
      onAgentExperienceModeChange,
      onAutoMemoryEnabledChange,
      onPermissionApprovalModeChange,
      onThinkingDepthChange,
      autoMemoryEnabled,
      permissionApprovalMode,
      t,
      teamModeAvailable,
      thinkingDepth,
      thinkingDepthOptions,
    ]
  )
  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (providerModelOptions.isEmpty) {
      return undefined
    }

    return {
      label: t('chat.selectModel'),
      provider: effectiveSelection.provider,
      model: effectiveSelection.model,
      providers: providerModelOptions,
      disabled: isStreaming || isModelSaving || isAwaitingInteraction,
      onChange: onModelSelectionChange,
    }
  }, [
    effectiveSelection.model,
    effectiveSelection.provider,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    onModelSelectionChange,
    providerModelOptions,
    t,
  ])

  return {
    availableSkillOptions,
    enabledSkillIds,
    execution,
    modelSelector,
  }
}
