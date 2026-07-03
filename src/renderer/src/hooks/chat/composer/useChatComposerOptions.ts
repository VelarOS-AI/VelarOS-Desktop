import { useMemo } from 'react'

import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  SkillSummary,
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
  skills: SkillSummary[]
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
  // 文件式技能：文件在即可用，没有 enabled 开关。
  const enabledSkillIds = useMemo(() => skills.map((skill) => skill.id), [skills])
  const availableSkillOptions = useMemo(
    () =>
      skills.map((skill) => ({
        id: skill.id,
        label: skill.name,
        description: skill.description,
      })),
    [skills]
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
