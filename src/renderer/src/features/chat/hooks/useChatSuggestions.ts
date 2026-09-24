import { isDesktopAuxiliaryModelConfigured } from '@shared/model/DesktopModelCatalog'
import { useEffect, useState } from 'react'
import type { AppLocale, ChatSuggestionItem } from '@velaros-ai/agent/protocol'
import { Log, toOptional } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { updateChatSession, useChatStore } from '@hooks/chat/runtime/models/chatStore'
import type { ChatRuntimeState, ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  buildNextStepSuggestionCacheKey,
  createNextStepSuggestionCache,
  resolveNextStepSuggestionCache,
} from '@hooks/chat/state/session/chatSessionSuggestionCache.pure'
import { rendererIpc } from '@/ipc'

import { buildChatSuggestionTranscript } from './chatSuggestionTranscript.pure'
import { clearChatSuggestionItems } from './chatSuggestionState.pure'

const log = Log.tag('chat-suggestions')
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
  isStreaming: boolean
  /**
   * 这条会话要不要产建议（输入区能力位 `suggestions`）。
   *
   * 与设置里那格「下一步建议」开关是**两件事**，因此合取而不是二选一：那一格是用户的
   * 全局偏好，这一格是「这条会话有没有这个能力面」。引擎会话关着它——建议正文由 Velar 的辅助模型
   * 现编，而引擎会话里显示的必须是引擎说的话；关掉的是**请求本身**，不是把结果藏起来
   * （藏起来只省像素，那一跳的模型调用照烧）。判据全文见 `ChatComposerCapabilities.suggestions`。
   */
  enabled: boolean
}

export function useChatSuggestions({
  currentSession,
  locale,
  messages,
  runtime,
  isStreaming,
  enabled: capabilityEnabled,
}: UseChatSuggestionsOptions): ChatSuggestionsState {
  const chatSuggestionConfig = useAppConfig().modelProvider.auxiliaryModels.chatSuggestions
  const diskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)
  const enabled =
    capabilityEnabled &&
    chatSuggestionConfig.enabled &&
    isDesktopAuxiliaryModelConfigured(chatSuggestionConfig)
  const modelConfigKey = `${chatSuggestionConfig.provider}:${chatSuggestionConfig.model}`
  const [landing, setLanding] = useState<ChatSuggestionItem[]>([])
  const [followUp, setFollowUp] = useState<ChatSuggestionItem[]>([])
  const [selectedFollowUpId, setSelectedFollowUpId] = useState<Nullable<string>>(null)

  useEffect(() => {
    setLanding(clearChatSuggestionItems)
    setFollowUp(clearChatSuggestionItems)
    setSelectedFollowUpId(null)
  }, [currentSession.id])

  useEffect(() => {
    if (!enabled) {
      setLanding(clearChatSuggestionItems)
      return
    }
    if (isStreaming || messages.length > 0) return

    const cacheKey = [
      'new-session',
      currentSession.id,
      currentSession.space,
      currentSession.rootPath ?? '',
      currentSession.browserSiteUrl ?? '',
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
        phase: 'new-session',
        locale,
        space: currentSession.space,
        workspaceRoot: toOptional(currentSession.rootPath),
        browserSiteUrl: toOptional(currentSession.browserSiteUrl),
        workspaceHint: currentSession.rootPath?.trim() || currentSession.browserSiteUrl?.trim(),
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
    currentSession.browserSiteUrl,
    currentSession.id,
    currentSession.rootPath,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    currentSession.space,
    enabled,
    isStreaming,
    locale,
    messages.length,
    modelConfigKey,
  ])

  useEffect(() => {
    const finishedAt = runtime.lastRunFinishedAt
    if (!enabled || isStreaming || runtime.status !== 'completed' || !finishedAt) {
      setFollowUp(clearChatSuggestionItems)
      setSelectedFollowUpId(null)
      return
    }

    const transcript = buildChatSuggestionTranscript(messages)
    if (!transcript.trim()) return

    const cacheKey = buildNextStepSuggestionCacheKey({
      sessionId: currentSession.id,
      finishedAt,
      locale,
      selectedProvider: currentSession.selectedProvider,
      selectedModel: currentSession.selectedModel,
      modelConfigKey,
    })
    setFollowUp(clearChatSuggestionItems)
    setSelectedFollowUpId(null)
    const applySuggestions = (suggestions: ChatSuggestionItem[]): void => {
      setFollowUp(suggestions)
      // 每一轮新建议默认都不选中；只有用户按 Tab 或点击完成提示词后才进入选中态。
      setSelectedFollowUpId(null)
    }
    const persisted = resolveNextStepSuggestionCache(
      currentSession.nextStepSuggestionCache,
      cacheKey
    )
    if (persisted) {
      responseCache.set(cacheKey, persisted)
      applySuggestions(persisted)
      return
    }

    const cached = responseCache.get(cacheKey)
    if (cached) {
      applySuggestions(cached)
      return
    }
    // 启动时先让完整磁盘会话水合；否则旧会话首屏请求的结果可能被随后的全量恢复覆盖。
    if (!diskSessionHydrated) return

    let active = true
    void rendererIpc.chat
      .generateChatSuggestions({
        sessionId: currentSession.id,
        phase: 'next-turn',
        locale,
        transcript,
        space: currentSession.space,
        workspaceRoot: toOptional(currentSession.rootPath),
        browserSiteUrl: toOptional(currentSession.browserSiteUrl),
        workspaceHint: currentSession.rootPath?.trim() || currentSession.browserSiteUrl?.trim(),
        provider: toOptional(currentSession.selectedProvider),
        model: currentSession.selectedModel || undefined,
      })
      .then((result) => {
        const suggestions = Result.unwrap(result).suggestions
        responseCache.set(cacheKey, suggestions)
        const suggestionCache = createNextStepSuggestionCache(cacheKey, suggestions, Date.now())
        updateChatSession(currentSession.id, (session) => {
          // 请求返回时会话可能已经开始了下一轮；旧轮次的建议不能覆盖新轮次缓存。
          if (session.runtime.lastRunFinishedAt !== finishedAt) return session
          return { ...session, nextStepSuggestionCache: suggestionCache }
        })
        if (!active) return
        applySuggestions(suggestions)
      })
      .catch((error) => {
        if (active) log.debug('下一步建议生成失败，跳过推荐抽屉', { error })
      })

    return () => {
      active = false
    }
  }, [
    currentSession.browserSiteUrl,
    currentSession.id,
    currentSession.rootPath,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    currentSession.space,
    currentSession.nextStepSuggestionCache,
    diskSessionHydrated,
    enabled,
    isStreaming,
    locale,
    messages,
    modelConfigKey,
    runtime.lastRunFinishedAt,
    runtime.status,
  ])

  return {
    landing,
    followUp,
    selectedFollowUpId,
    selectFollowUp: setSelectedFollowUpId,
  }
}
