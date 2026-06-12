import { useMemo } from 'react'

import type {
  AgentProviderRuntimeConfig,
  AgentSkillConfig,
  ChatConfig,
  ChatProviderId,
} from '@velaros/core/types'

import type { ChatComposerModelSelectorControl } from '@components/chat/composer/ChatComposer'
import type { ChatInputExecutionControl } from '@components/chat/composer/ChatInput'
import type { ChatInputSkillOption } from '@components/chat/composer/chatInputTypes'
import {
  buildAvailableProviderModelOptions,
  resolveEffectiveProviderModelSelection,
} from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

interface UseChatComposerOptionsInput {
  config: ChatConfig
  isAwaitingInteraction: boolean
  isModelSaving: boolean
  isStreaming: boolean
  onModelSelectionChange: (provider: ChatProviderId, model: string) => void
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  skills: AgentSkillConfig[]
}

export interface UseChatComposerOptionsReturn {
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
  const execution: ChatInputExecutionControl = {}
  const modelSelector = useMemo((): ChatComposerModelSelectorControl | undefined => {
    if (providerModelOptions.isEmpty) return undefined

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
