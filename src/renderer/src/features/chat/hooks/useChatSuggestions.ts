import { useEffect, useState } from 'react'
import {
  isConversationTurnInputMessage,
  type AppLocale,
  type ChatSuggestionItem,
} from '@velaros/ipc/protocol'

import { isFalse, Log, toOptional } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import {
  isDesktopAuxiliaryModelConfigured,
  listDesktopModelProviderPresets,
} from '@shared/DesktopModelCatalog'
import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import type { ChatRuntimeState, ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'
import { resolveEffectiveProviderModelSelection } from '@/utils/model/modelOptions.utils'

import { clearChatSuggestionItems, FollowUpOwnership } from './chatSuggestionState.pure'

const log = Log.tag('chat-suggestions')
const followUpOwnership = new FollowUpOwnership()
const responseCache = new Map<string, ChatSuggestionItem[]>()

export interface ChatSuggestionsState {
  landing: ChatSuggestionItem[]
  followUp: ChatSuggestionItem[]
  selectedFollowUpId: Nullable<string>
  selectFollowUp: (id: string) => void
}

interface UseChatSuggestionsOptions {
  currentSession: ChatSession
  locale: AppLocale
  messages: ChatSession['messages']
  runtime: ChatRuntimeState
  nextStepStarted: boolean
  isStreaming: boolean
}

export function useChatSuggestions({
  currentSession,
  locale,
  messages,
  runtime,
  isStreaming,
  nextStepStarted,
}: UseChatSuggestionsOptions): ChatSuggestionsState {
  const { modelProvider } = useAppConfig()
  const { features } = useFeatureCatalog()
  const personId = hasEnabledFeature(features, DesktopFeatureIds.people)
    ? currentSession.personId
    : null
  const assistant = modelProvider.auxiliaryModel
  const diskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)
  const { config: chatConfig } = useChatConfig()
  const selection =
    assistant && isDesktopAuxiliaryModelConfigured(assistant)
      ? assistant
      : resolveEffectiveProviderModelSelection({
          config: chatConfig,
          providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
          selectedProvider: currentSession.selectedProvider,
          selectedModel: currentSession.selectedModel,
        })
  const enabled =
    hasEnabledFeature(features, DesktopFeatureIds.memory) &&
    !!assistant?.enabled &&
    modelProvider.isReady &&
    !!selection &&
    listDesktopModelProviderPresets(modelProvider.providerRuntimeConfigs).some(
      (preset) =>
        preset.id === selection.provider &&
        !isFalse(
          modelProvider.providerRuntimeConfigs.find((runtime) => runtime.provider === preset.id)
            ?.enabled
        )
    )
  const modelConfigKey = [
    assistant?.provider,
    assistant?.model,
    selection?.provider,
    selection?.model,
  ].join(':')
  const [landing, setLanding] = useState<ChatSuggestionItem[]>([])
  const [followUp, setFollowUp] = useState<{ key: string; suggestions: ChatSuggestionItem[] }>()
  const [selectedFollowUpId, setSelectedFollowUpId] = useState<Nullable<string>>(null)

  useEffect(() => {
    setLanding(clearChatSuggestionItems)
    setFollowUp(undefined)
    setSelectedFollowUpId(null)
  }, [currentSession.id, personId])

  useEffect(() => {
    if (!enabled) {
      setLanding(clearChatSuggestionItems)
      return
    }
    if (isStreaming || messages.length > 0) return

    const cacheKey = [
      'new-session',
      currentSession.id,
      personId ?? '',
      locale,
      modelConfigKey,
    ].join(':')
    setLanding(clearChatSuggestionItems)
    const cached = responseCache.get(cacheKey)
    if (cached) {
      setLanding(cached)
      return
    }

    let active = true
    void rendererIpc.chat
      .generateChatSuggestions({
        sessionId: currentSession.id,
        personId,
        phase: 'new-session',
        locale,
        provider: toOptional(currentSession.selectedProvider),
        model: currentSession.selectedModel || undefined,
      })
      .then((result) => {
        if (!active) return
        const suggestions = Result.unwrap(result).suggestions
        responseCache.set(cacheKey, suggestions)
        setLanding(suggestions)
      })
      .catch((error) => {
        if (active) log.debug('新会话记忆建议生成失败，保持空态', { error })
      })

    return () => {
      active = false
    }
  }, [
    currentSession.id,
    personId,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    enabled,
    isStreaming,
    locale,
    messages.length,
    modelConfigKey,
  ])

  const inputId = messages.findLast(isConversationTurnInputMessage)?.id
  const followUpKey = JSON.stringify([
    currentSession.id,
    inputId,
    locale,
    runtime.lastRunFinishedAt,
  ])
  const followUpEnabled = !!assistant?.enabled && assistant.nextSuggestions && modelProvider.isReady
  useEffect(() => {
    setFollowUp(undefined)
    setSelectedFollowUpId(null)
    if (inputId && runtime.status === 'completed' && nextStepStarted)
      followUpOwnership.discard(currentSession.id, inputId)
    if (
      nextStepStarted ||
      (inputId && !followUpOwnership.accepts(currentSession.id, inputId)) ||
      !followUpEnabled ||
      !diskSessionHydrated ||
      isStreaming ||
      runtime.status !== 'completed' ||
      !runtime.lastRunFinishedAt ||
      !inputId
    )
      return
    let active = true
    void rendererIpc.chat
      .generateChatSuggestions({
        sessionId: currentSession.id,
        phase: 'next-turn',
        locale,
        inputId,
      })
      .then((result) => {
        if (active && followUpOwnership.accepts(currentSession.id, inputId))
          setFollowUp({ key: followUpKey, suggestions: Result.unwrap(result).suggestions })
      })
      .catch((error) => {
        if (active) log.debug('读取工作简报建议失败', { error })
      })
    return () => {
      active = false
    }
  }, [
    currentSession.id,
    personId,
    diskSessionHydrated,
    nextStepStarted,
    followUpEnabled,
    followUpKey,
    inputId,
    isStreaming,
    locale,
    runtime.lastRunFinishedAt,
    runtime.status,
  ])

  return {
    landing: enabled ? landing : [],
    followUp:
      followUpEnabled &&
      !nextStepStarted &&
      !isStreaming &&
      runtime.status === 'completed' &&
      followUp?.key === followUpKey
        ? followUp.suggestions
        : [],
    selectedFollowUpId: followUpEnabled ? selectedFollowUpId : null,
    selectFollowUp: setSelectedFollowUpId,
  }
}
