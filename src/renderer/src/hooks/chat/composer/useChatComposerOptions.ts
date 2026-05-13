import { useMemo } from 'react'
import type {
  AgentExperienceMode,
  AgentSkillConfig,
  ChatProviderId,
  TeamStrategy,
} from '@shared/types'
import type { ChatComposerSelectControl } from '@components/chat/composer/ChatComposer'
import type { ChatInputSkillOption } from '@components/chat/composer/chatInputTypes'
import { useI18n } from '@/i18n'
import {
  buildComposerModelOptions,
  type ModelSelectOption,
} from '@utils/model/modelOptions.utils'

interface UseChatComposerOptionsInput {
  agentExperienceMode: AgentExperienceMode
  defaultModel: string
  isAwaitingInteraction: boolean
  isModelSaving: boolean
  isStreaming: boolean
  modelOptions: ModelSelectOption[]
  onModelChange: (model: string) => void
  onTeamStrategyChange: (strategy: TeamStrategy) => void
  provider: ChatProviderId
  selectedModel: string
  skills: AgentSkillConfig[]
  teamStrategy: TeamStrategy
}

interface UseChatComposerOptionsReturn {
  availableSkillOptions: ChatInputSkillOption[]
  enabledSkillIds: string[]
  selector: ChatComposerSelectControl | undefined
}

export function useChatComposerOptions({
  agentExperienceMode,
  defaultModel,
  isAwaitingInteraction,
  isModelSaving,
  isStreaming,
  modelOptions,
  onModelChange,
  onTeamStrategyChange,
  provider,
  selectedModel,
  skills,
  teamStrategy,
}: UseChatComposerOptionsInput): UseChatComposerOptionsReturn {
  const { t } = useI18n()
  const enabledSkills = useMemo(
    () => skills.filter((skill) => skill.enabled),
    [skills]
  )
  const enabledSkillIds = useMemo(
    () => enabledSkills.map((skill) => skill.id),
    [enabledSkills]
  )
  const availableSkillOptions = useMemo(
    () =>
      enabledSkills.map((skill) => ({
        id: skill.id,
        label: skill.label,
        description: skill.description,
      })),
    [enabledSkills]
  )
  const teamStrategyOptions = useMemo(
    () =>
      [
        { value: 'fast' as const, label: t('settings.teamStrategyFast') },
        { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
        { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
      ] satisfies Array<{ value: TeamStrategy; label: string }>,
    [t]
  )
  const composerModelOptions = useMemo(
    () =>
      buildComposerModelOptions({
        provider,
        defaultModel,
        selectedModel,
        options: modelOptions,
      }),
    [defaultModel, modelOptions, provider, selectedModel]
  )
  const selector = useMemo((): ChatComposerSelectControl | undefined => {
    if (agentExperienceMode === 'team') {
      return {
        label: t('settings.teamStrategyLabel'),
        value: teamStrategy,
        options: teamStrategyOptions,
        disabled: isStreaming || isAwaitingInteraction,
        onChange: (strategy: string) => {
          onTeamStrategyChange(strategy as TeamStrategy)
        },
      }
    }

    if (agentExperienceMode !== 'solo' || !composerModelOptions.length) {
      return undefined
    }

    return {
      kind: 'model',
      label: t('chat.selectModel'),
      value: selectedModel || defaultModel,
      options: composerModelOptions,
      disabled: isStreaming || isModelSaving || isAwaitingInteraction,
      onChange: onModelChange,
    }
  }, [
    agentExperienceMode,
    composerModelOptions,
    defaultModel,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    onModelChange,
    onTeamStrategyChange,
    selectedModel,
    t,
    teamStrategy,
    teamStrategyOptions,
  ])

  return {
    availableSkillOptions,
    enabledSkillIds,
    selector,
  }
}
