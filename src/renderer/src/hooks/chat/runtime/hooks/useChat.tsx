import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import type {
  ChatMessage,
  ChatPromptFeatureId,
  MemoryBackgroundJobFinishedEvent,
  MemorySaveCardBlock,
  StreamExecutionGraphPayload,
  StreamTurnContextPayload,
} from '@shared/types'
import useLatest from 'ahooks/lib/useLatest'
import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
  ChatState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  QueuedChatSubmission,
} from '@/hooks/chat/runtime/models/chatTypes'
import {
  getActiveSession,
  hasPendingSessionWorkspacePayloadHydration,
  hydrateSessionWorkspacePayload,
  loadInitialState,
  loadAllSessionsFromDisk,
  sortSessions,
  updateActiveSession,
} from '../../state/session/chatSessionState'
import { useChatExecutionActions } from '@/hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatConfig } from '@/hooks/chat'
import { useChatPersistence } from '@/hooks/chat/runtime/hooks/useChatPersistence'
import { useChatMessagePaging } from '@/hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@/hooks/chat/runtime/hooks/useChatStreaming'
import { useI18n } from '@/i18n'
import { ensureSessionWorkspaceHydrated } from '@/hooks/workspace/sessionWorkspacePersistence'
import { isActiveChatRunStatus } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  loadChatSessionWorkspacePayloadSnapshot,
  rescanChatSessionProjectDiscovery,
} from '@/hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'

interface UseChatReturn {
  sessions: ChatSession[]
  activeSessionId: string
  currentSession: ChatSession
  messages: ChatMessage[]
  queuedMessages: ChatMessage[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph?: StreamExecutionGraphPayload
  conversationVersion: number
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (approved: boolean, rejectionMessage?: string | null) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<ChatMessage | null>
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
  startNewChat: () => void
  startNewDevSession: () => void
  ensureSessionKind: (kind: ChatSession['kind']) => void
  selectSession: (sessionId: string) => void
  setSessionTeamStrategy: (strategy: ChatSession['teamStrategy']) => void
  setSessionModel: (model: string, defaultModel: string) => void
  renameSession: (sessionId: string, title: string) => void
  deletingSessionId: string | null
  deleteSession: (sessionId: string) => Promise<void>
  /** 当前 session 是否有更旧的消息尚未加载 */
  hasOlderMessages: boolean
  /** 正在加载更旧消息 */
  isLoadingOlderMessages: boolean
  /** 触发加载更旧消息 */
  loadOlderMessages: () => Promise<void>
}

const ChatContext = createContext<UseChatReturn | null>(null)
const EmptyQueuedSubmissions: QueuedChatSubmission[] = []
const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

function removeQueuedSubmission(
  queue: Record<string, QueuedChatSubmission[]>,
  sessionId: string,
  queuedId: string
): Record<string, QueuedChatSubmission[]> {
  const existing = queue[sessionId]
  if (!existing?.length) {
    return queue
  }

  const nextQueue = existing.filter((item) => item.id !== queuedId)
  const nextBySession = { ...queue }

  if (nextQueue.length) {
    nextBySession[sessionId] = nextQueue
  } else {
    delete nextBySession[sessionId]
  }

  return nextBySession
}

function buildMemorySaveCardBlock(event: MemoryBackgroundJobFinishedEvent): MemorySaveCardBlock | null {
  if (!event.ok || !event.memory) {
    return null
  }

  return {
    type: 'memory-save-card',
    jobId: event.jobId,
    trigger: event.trigger,
    savedAt: event.completedAt,
    memory: {
      id: event.memory.id,
      kind: event.memory.kind,
      title: event.memory.title,
      summary: event.memory.summary,
      source: event.memory.source,
      tags: event.memory.tags,
      updatedAt: event.memory.updatedAt,
    },
  }
}

function readMessageText(message: ChatMessage): string {
  return message.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .filter((text) => !!text.trim())
    .join('\n\n')
}

function hasMemorySaveCard(message: ChatMessage): boolean {
  return message.blocks.some((block) => block.type === 'memory-save-card')
}

function collectCompletedAssistantMessageIds(sessions: ChatSession[]): Set<string> {
  const ids = new Set<string>()

  for (const session of sessions) {
    for (const marker of session.messageRunMarkers) {
      if (marker.status === 'completed') {
        ids.add(marker.messageId)
      }
    }
  }

  return ids
}

function findQuestionForAssistant(
  messages: ChatMessage[],
  assistantIndex: number
): ChatMessage | null {
  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') {
      return message
    }
  }

  return null
}

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const {
    memory: memoryConfig,
    providerRuntimeConfigs,
    teamStrategy: defaultTeamStrategy,
  } = useSystemConfig()
  const { config: chatConfig, isReady: isChatConfigReady, replaceConfig } = useChatConfig()
  const [state, setState] = useState<ChatState>(() => loadInitialState(defaultTeamStrategy))

  // 启动后从磁盘加载全量 session 数据
  useEffect(() => {
    void loadAllSessionsFromDisk(defaultTeamStrategy).then((diskState) => {
      if (!diskState) return
      setState((prev) => {
        const diskIds = new Set(diskState.sessions.map((s) => s.id))
        // 过滤掉启动时自动生成的空占位 session（无消息且不在磁盘上）
        // 只保留用户在磁盘数据加载完成前实际新建并发送过消息的 session
        const onlyInMemory = prev.sessions.filter(
          (s) => !diskIds.has(s.id) && s.messages.length > 0
        )
        const merged = sortSessions([...diskState.sessions, ...onlyInMemory])
        const hasActive = merged.some((s) => s.id === prev.activeSessionId)
        return {
          sessions: merged,
          activeSessionId: hasActive ? prev.activeSessionId : (merged[0]?.id ?? prev.activeSessionId),
        }
      })
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [conversationVersion, setConversationVersion] = useState(0)
  const [queueDrainVersion, setQueueDrainVersion] = useState(0)
  const [queuedSubmissionsBySession, setQueuedSubmissionsBySession] = useState<
    Record<string, QueuedChatSubmission[]>
  >({})
  const stateRef = useLatest(state)
  const chatConfigRef = useLatest(chatConfig)
  const previousSessionIdRef = useRef<string | null>(null)
  const workspaceSyncTokenRef = useRef(0)
  const workspacePayloadHydrationRef = useRef(new Map<string, Promise<void>>())
  const isDrainingQueuedSubmissionRef = useRef(false)
  const autoMemoryCompletedAssistantIdsRef = useRef<Set<string> | null>(null)

  const bumpConversationVersion = useCallback((): void => {
    setConversationVersion((value) => value + 1)
  }, [])

  const updateCurrentSession = useCallback(
    (updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => updateActiveSession(prev, updater))
    },
    []
  )

  const updateSession = useCallback(
    (sessionId: string, updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => {
        let didUpdate = false
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) {
            return session
          }

          didUpdate = true
          return updater(session)
        })

        return didUpdate
          ? {
              ...prev,
              sessions: sortSessions(sessions),
            }
          : prev
      })
    },
    []
  )

  const appendMemorySaveCard = useCallback(
    (event: MemoryBackgroundJobFinishedEvent): void => {
      const block = buildMemorySaveCardBlock(event)
      if (!block) {
        return
      }

      updateSession(event.input.sessionId, (session) => {
        let didAppend = false
        const messages = session.messages.map((message) => {
          if (message.id !== event.input.assistantMessageId || message.role !== 'assistant') {
            return message
          }

          const hasSameCard = message.blocks.some(
            (item) =>
              item.type === 'memory-save-card' &&
              (item.jobId === event.jobId || item.memory.id === block.memory.id)
          )
          if (hasSameCard) {
            return message
          }

          didAppend = true
          return {
            ...message,
            blocks: [...message.blocks, block],
          }
        })

        return didAppend
          ? {
              ...session,
              updatedAt: Date.now(),
              messages,
            }
          : session
      })
    },
    [updateSession]
  )

  useEffect(() => {
    if (!window.api?.onMemoryBackgroundJobFinished) {
      return
    }

    return window.api.onMemoryBackgroundJobFinished((event) => {
      appendMemorySaveCard(event)
    })
  }, [appendMemorySaveCard])

  useEffect(() => {
    const completedIds = collectCompletedAssistantMessageIds(state.sessions)
    const seenIds = autoMemoryCompletedAssistantIdsRef.current

    if (!seenIds) {
      autoMemoryCompletedAssistantIdsRef.current = completedIds
      return
    }

    for (const session of state.sessions) {
      for (const [assistantIndex, assistantMessage] of session.messages.entries()) {
        if (
          assistantMessage.role !== 'assistant' ||
          !completedIds.has(assistantMessage.id) ||
          seenIds.has(assistantMessage.id)
        ) {
          continue
        }

        seenIds.add(assistantMessage.id)
        if (
          !memoryConfig.autoMemoryEnabled ||
          !window.api?.createMemoryFromChatQaBackground ||
          hasMemorySaveCard(assistantMessage)
        ) {
          continue
        }

        const questionMessage = findQuestionForAssistant(session.messages, assistantIndex)
        if (!questionMessage) {
          continue
        }

        const question = readMessageText(questionMessage).trim()
        const answer = readMessageText(assistantMessage).trim()
        if (!question || !answer) {
          continue
        }

        void window.api
          .createMemoryFromChatQaBackground({
            sessionId: session.id,
            userMessageId: questionMessage.id,
            assistantMessageId: assistantMessage.id,
            question,
            answer,
            trigger: 'model',
          })
          .then((result) => {
            if (!result.ok) {
              seenIds.delete(assistantMessage.id)
            }
          })
          .catch(() => {
            seenIds.delete(assistantMessage.id)
          })
      }
    }
  }, [memoryConfig.autoMemoryEnabled, state.sessions])

  const ensureSessionWorkspacePayloadsHydrated = useCallback(
    async (sessionId: string): Promise<void> => {
      const existingPromise = workspacePayloadHydrationRef.current.get(sessionId)
      if (existingPromise) {
        await existingPromise
        return
      }

      const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
      if (!session || !hasPendingSessionWorkspacePayloadHydration(session)) {
        return
      }

      const hydrationPromise = (async () => {
        const snapshot = await loadChatSessionWorkspacePayloadSnapshot(sessionId)

        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.map((entry) =>
            entry.id === sessionId ? hydrateSessionWorkspacePayload(entry, snapshot) : entry
          ),
        }))
      })().finally(() => {
        workspacePayloadHydrationRef.current.delete(sessionId)
      })

      workspacePayloadHydrationRef.current.set(sessionId, hydrationPromise)
      await hydrationPromise
    },
    [stateRef]
  )

  const enqueueDeferredSubmission = useCallback((queued: QueuedChatSubmission): void => {
    setQueuedSubmissionsBySession((prev) => ({
      ...prev,
      [queued.sessionId]: [...(prev[queued.sessionId] ?? []), queued],
    }))
  }, [])

  const clearQueuedSubmissionsForSession = useCallback((sessionId: string): void => {
    setQueuedSubmissionsBySession((prev) => {
      if (!prev[sessionId]?.length) {
        return prev
      }

      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  }, [])

  const syncFallbackRuntimeModel = useCallback(
    (runtimeModel: StreamTurnContextPayload['roleRuntimeModel'], sessionId: string): void => {
      if (!runtimeModel) {
        return
      }

      const currentConfig = chatConfigRef.current
      const shouldSyncAirJellyRuntimeModel =
        currentConfig.provider === 'airjelly' &&
        runtimeModel.provider === 'airjelly' &&
        !runtimeModel.model.isBlank &&
        runtimeModel.model !== currentConfig.model

      if (!runtimeModel.fallbackReason && !shouldSyncAirJellyRuntimeModel) {
        return
      }

      const needsProviderUpdate = currentConfig.provider !== runtimeModel.provider

      if (!needsProviderUpdate) {
        updateSession(sessionId, (session) =>
          session.selectedModel === runtimeModel.model
            ? session
            : {
                ...session,
                selectedModel: runtimeModel.model,
                updatedAt: Date.now(),
              }
        )
        return
      }

      const runtimeConfig =
        providerRuntimeConfigs.find((item) => item.provider === runtimeModel.provider) ??
        getDefaultProviderRuntimeConfig(runtimeModel.provider)

      void replaceConfig(
        {
          ...currentConfig,
          provider: runtimeModel.provider,
          model: runtimeModel.model,
          apiKey: needsProviderUpdate ? runtimeConfig.apiKey : currentConfig.apiKey,
          baseURL: needsProviderUpdate ? runtimeConfig.baseURL : currentConfig.baseURL,
        },
        {
          persist: 'immediate',
        }
      )

      updateSession(sessionId, (session) =>
        session.selectedModel.isBlank
          ? session
          : {
              ...session,
              selectedModel: '',
              updatedAt: Date.now(),
            }
      )
    },
    [chatConfigRef, providerRuntimeConfigs, replaceConfig, updateSession]
  )

  const emitPromptFeaturesEnabled = useCallback(
    (features: ChatPromptFeatureId[], sessionId: string): void => {
      if (!features.length) {
        return
      }

      window.dispatchEvent(
        new CustomEvent(PromptFeaturesEnabledEventName, {
          detail: {
            sessionId,
            promptFeatures: features,
          },
        })
      )
    },
    []
  )

  const {
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    flushAllPendingText,
  } = useChatStreaming({
    locale,
    stateRef,
    updateSession,
    onRuntimeModelFallback: syncFallbackRuntimeModel,
    onPromptFeaturesEnabled: emitPromptFeaturesEnabled,
  })

  useChatPersistence(state, stateRef, flushAllPendingText)

  const {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    clearMessages: clearSessionMessages,
    rewindToMessage: rewindSessionToMessage,
  } = useChatExecutionActions({
    locale,
    stateRef,
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    updateCurrentSession,
    updateSession,
    bumpConversationVersion,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
  })
  const sendMessageRef = useLatest(sendMessage)

  const clearMessages = useCallback(async (): Promise<void> => {
    const sessionId = stateRef.current.activeSessionId
    await clearSessionMessages()
    clearQueuedSubmissionsForSession(sessionId)
  }, [clearQueuedSubmissionsForSession, clearSessionMessages, stateRef])

  const rewindToMessage = useCallback(
    async (messageId: string): Promise<ChatMessage | null> => {
      const sessionId = stateRef.current.activeSessionId
      const rewoundMessage = await rewindSessionToMessage(messageId)
      clearQueuedSubmissionsForSession(sessionId)

      return rewoundMessage
    },
    [clearQueuedSubmissionsForSession, rewindSessionToMessage, stateRef]
  )

  const {
    startNewChat,
    startNewDevSession,
    ensureSessionKind,
    selectSession,
    setSessionTeamStrategy,
    setSessionModel,
    renameSession,
    deletingSessionId,
    deleteSession,
  } = useChatSessionActions({
    locale,
    setState,
    stateRef,
    defaultTeamStrategy,
    flushSessionCache,
    bumpConversationVersion,
  })

  const currentSession = getActiveSession(state)
  const queuedSubmissions = queuedSubmissionsBySession[currentSession.id] ?? EmptyQueuedSubmissions
  const queuedMessages = queuedSubmissions.map((item) => item.message)
  const nextQueuedSubmission = queuedSubmissions[0] ?? null

  const { isLoading: isLoadingOlderMessages, loadOlderMessages } = useChatMessagePaging({
    sessionId: currentSession.id,
    stateRef,
    updateSession,
  })

  useEffect(() => {
    if (
      !nextQueuedSubmission ||
      isDrainingQueuedSubmissionRef.current ||
      isActiveChatRunStatus(currentSession.runtime.status)
    ) {
      return
    }

    isDrainingQueuedSubmissionRef.current = true
    setQueuedSubmissionsBySession((prev) =>
      removeQueuedSubmission(prev, currentSession.id, nextQueuedSubmission.id)
    )

    void sendMessageRef.current(nextQueuedSubmission.submission).finally(() => {
      isDrainingQueuedSubmissionRef.current = false
      setQueueDrainVersion((value) => value + 1)
    })
  }, [
    currentSession.id,
    currentSession.isStreaming,
    currentSession.runtime.status,
    nextQueuedSubmission,
    queueDrainVersion,
    sendMessageRef,
  ])

  useEffect(() => {
    if (!isChatConfigReady) {
      return
    }

    const supportedModels = new Set(
      getVisibleProviderModels(
        chatConfig.provider,
        getChatProviderPreset(chatConfig.provider).modelSuggestions
      )
    )

    setState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        if (
          session.selectedModel.isBlank ||
          supportedModels.has(session.selectedModel) ||
          chatConfig.provider === 'airjelly'
        ) {
          return session
        }

        didChange = true
        return {
          ...session,
          selectedModel: '',
        }
      })

      return didChange
        ? {
            ...prev,
            sessions,
          }
        : prev
    })
  }, [chatConfig.provider, isChatConfigReady])

  useEffect(() => {
    const sessionId = currentSession.id
    const shouldRefreshProjectDiscovery =
      previousSessionIdRef.current !== null && previousSessionIdRef.current !== sessionId
    const syncToken = workspaceSyncTokenRef.current + 1

    previousSessionIdRef.current = sessionId
    workspaceSyncTokenRef.current = syncToken

    void (async () => {
      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)
        await ensureSessionWorkspaceHydrated(sessionId)

        if (!shouldRefreshProjectDiscovery || workspaceSyncTokenRef.current !== syncToken) {
          return
        }

        await rescanChatSessionProjectDiscovery(sessionId)
      } catch {
        return
      }
    })()
  }, [currentSession.id, currentSession.workspaceVersion, ensureSessionWorkspacePayloadsHydrated])

  const value: UseChatReturn = {
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    currentSession,
    messages: currentSession.messages,
    queuedMessages,
    isStreaming: currentSession.isStreaming,
    runtime: currentSession.runtime,
    trace: currentSession.trace,
    turnContexts: currentSession.turnContexts,
    executionGraph:
      currentSession.executionGraph === null ? undefined : currentSession.executionGraph,
    conversationVersion,
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    clearMessages,
    rewindToMessage,
    appendMemorySaveCard,
    startNewChat,
    startNewDevSession,
    ensureSessionKind,
    selectSession,
    setSessionTeamStrategy,
    setSessionModel,
    renameSession,
    deletingSessionId,
    deleteSession,
    hasOlderMessages: (currentSession.messagePaging?.loadedFromIndex ?? 0) > 0,
    isLoadingOlderMessages,
    loadOlderMessages,
  }

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

function useChat(): UseChatReturn {
  const context = useContext(ChatContext)

  if (!context) {
    throw new Error('useChat must be used within ChatProvider')
  }

  return context
}

export { ChatProvider, useChat }
export type {
  ChatMessageRunMarker,
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatRunStatus,
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatTraceEvent,
  ChatTraceEventKind,
  ChatTurnContextSnapshot,
} from '@/hooks/chat/runtime/models/chatTypes'
