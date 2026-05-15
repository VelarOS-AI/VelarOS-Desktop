/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 */
import React, { createContext, useCallback, useContext, useRef, useState } from 'react'

import type {
  ChatMessage,
  MemoryBackgroundJobFinishedEvent,
  StreamExecutionGraphPayload,
} from '@shared/types'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
  ChatState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n/core/I18nProvider'

import {
  getActiveSession,
  loadInitialState,
  sortSessions,
  updateActiveSession,
} from '../../../state/session/chatSessionState'

import { buildMemorySaveCardBlock } from './pure'
import { useChatAutoMemoryFromAssistantEffect } from './useChatAutoMemory'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useMemoryBackgroundJobSubscription } from './useChatMemoryBridge'
import { useChatQueuedSubmissionDrainEffect } from './useChatQueuedSubmissionDrain'
import { useChatRuntimeModelSyncCallbacks } from './useChatRuntimeModelCallbacks'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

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
  executionGraph: LooseOptional<StreamExecutionGraphPayload>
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
  hasOlderMessages: boolean
  isLoadingOlderMessages: boolean
  loadOlderMessages: () => Promise<void>
}

const ChatContext = createContext<UseChatReturn | null>(null)
const EmptyQueuedSubmissions: QueuedChatSubmission[] = []

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const {
    memory: memoryConfig,
    providerRuntimeConfigs,
    teamStrategy: defaultTeamStrategy,
  } = useSystemConfig()
  const { config: chatConfig, isReady: isChatConfigReady, replaceConfig } = useChatConfig()
  const [state, setState] = useState<ChatState>(() => loadInitialState(defaultTeamStrategy))

  const isDiskSessionHydrated = useChatDiskHydrateEffect(defaultTeamStrategy, setState)

  const [conversationVersion, setConversationVersion] = useState(0)
  const [queueDrainVersion, setQueueDrainVersion] = useState(0)
  const [queuedSubmissionsBySession, setQueuedSubmissionsBySession] = useState<
    Record<string, QueuedChatSubmission[]>
  >({})
  const stateRef = useLatest(state)
  const chatConfigRef = useLatest(chatConfig)
  const autoMemoryCompletedAssistantIdsRef = useRef<Set<string> | null>(null)

  const bumpConversationVersion = useMemoizedFn((): void => {
    setConversationVersion((value) => value + 1)
  })

  const updateCurrentSession = useMemoizedFn(
    (updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => updateActiveSession(prev, updater))
    }
  )

  const updateSession = useMemoizedFn(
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
    }
  )

  const appendMemorySaveCard = useMemoizedFn((event: MemoryBackgroundJobFinishedEvent): void => {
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
  })

  useMemoryBackgroundJobSubscription(appendMemorySaveCard)

  useChatAutoMemoryFromAssistantEffect({
    autoMemoryEnabled: memoryConfig.autoMemoryEnabled,
    sessions: state.sessions,
    completedAssistantIdsRef: autoMemoryCompletedAssistantIdsRef,
  })

  const ensureSessionWorkspacePayloadsHydrated = useEnsureSessionWorkspacePayloadsHydrated(
    stateRef,
    setState
  )

  const enqueueDeferredSubmission = useMemoizedFn((queued: QueuedChatSubmission): void => {
    setQueuedSubmissionsBySession((prev) => ({
      ...prev,
      [queued.sessionId]: [...(prev[queued.sessionId] ?? []), queued],
    }))
  })

  const clearQueuedSubmissionsForSession = useMemoizedFn((sessionId: string): void => {
    setQueuedSubmissionsBySession((prev) => {
      if (!prev[sessionId]?.length) {
        return prev
      }

      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  })

  const { syncFallbackRuntimeModel, emitPromptFeaturesEnabled } = useChatRuntimeModelSyncCallbacks({
    chatConfigRef,
    providerRuntimeConfigs,
    replaceConfig,
    updateSession,
  })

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

  useChatQueuedSubmissionDrainEffect({
    nextQueuedSubmission,
    currentSessionId: currentSession.id,
    runtimeStatus: currentSession.runtime.status,
    currentSessionIsStreaming: currentSession.isStreaming,
    sendMessageRef,
    queueDrainVersion,
    setQueuedSubmissionsBySession,
    setQueueDrainVersion,
  })

  useChatSupportedModelsGateEffect({
    chatProvider: chatConfig.provider,
    isChatConfigReady,
    setState,
  })

  // Wait for disk sessions before syncing workspace roots. Otherwise the initial
  // placeholder session makes disk restore look like a user session switch and
  // triggers a full project-discovery rescan on startup.
  useChatWorkspaceSessionSyncEffect({
    enabled: isDiskSessionHydrated,
    sessionId: currentSession.id,
    workspaceVersion: currentSession.workspaceVersion,
    ensureSessionWorkspacePayloadsHydrated,
  })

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
    executionGraph: currentSession.executionGraph,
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
} from '@hooks/chat/runtime/models/chatTypes'
