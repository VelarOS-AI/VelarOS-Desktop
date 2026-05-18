/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

import type {
  ChatContextCompactionTrigger,
  ChatMessage,
  ChatSessionContextView,
  MemoryBackgroundJobFinishedEvent,
  StreamExecutionGraphPayload,
} from '@shared/types'
import {
  ContextUsageCompactionPercent,
  ContextUsageManualCompactionPercent,
} from '@shared/utils/contextUsage'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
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
import { buildChatContextUsageSnapshot } from '@utils/chat/chatContextUsage.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  appendTraceEvent,
  createTraceEvent,
  getActiveSession,
  createInitialState,
  serializeMessages,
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

const log = Log.tag('use-chat')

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
  requestContextCompaction: () => void
  restoreContextView: (viewId: string) => void
  resolveConfirmation: (approved: boolean, rejectionMessage?: LooseOptional<string>) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<Nullable<ChatMessage>>
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
  startNewChat: () => void
  startNewDevSession: () => void
  ensureSessionKind: (kind: ChatSession['kind']) => void
  selectSession: (sessionId: string) => void
  setSessionTeamStrategy: (strategy: ChatSession['teamStrategy']) => void
  setSessionModel: (model: string, defaultModel: string) => void
  renameSession: (sessionId: string, title: string) => void
  deletingSessionId: Nullable<string>
  deleteSession: (sessionId: string) => Promise<void>
  hasOlderMessages: boolean
  isLoadingOlderMessages: boolean
  loadOlderMessages: () => Promise<void>
  dismissStickyDockItem: (itemId: string) => void
}

const ChatContext = createContext<Nullable<UseChatReturn>>(null)
const EmptyQueuedSubmissions: QueuedChatSubmission[] = []

function getContextViewRestoreBlocker(
  session: ChatSession,
  view: ChatSessionContextView
): Nullable<string> {
  if (view.sourceMessageCount > session.messages.length) {
    return '视图覆盖的消息数量超过当前可见会话。'
  }

  if (view.sourceMessageCount <= 0) {
    return null
  }

  const boundaryMessage = (isPresent(session.messages[view.sourceMessageCount - 1]) ? session.messages[view.sourceMessageCount - 1] : null)
  if (view.sourceLastMessageId && boundaryMessage?.id !== view.sourceLastMessageId) {
    return '视图源消息边界已经变化。'
  }

  if (
    typeof view.sourceLastMessageTimestamp === 'number' &&
    boundaryMessage?.timestamp !== view.sourceLastMessageTimestamp
  ) {
    return '视图源消息时间戳已经变化。'
  }

  return null
}

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { execution, memory, modelProvider } = useSystemConfig()
  const memoryConfig = memory.config
  const { providerRuntimeConfigs } = modelProvider
  const defaultTeamStrategy = execution.teamStrategy
  const { config: chatConfig, isReady: isChatConfigReady, replaceConfig } = useChatConfig()
  const [state, setState] = useState<ChatState>(() => createInitialState(defaultTeamStrategy))

  const isDiskSessionHydrated = useChatDiskHydrateEffect(defaultTeamStrategy, setState)

  const [conversationVersion, setConversationVersion] = useState(0)
  const [queueDrainVersion, setQueueDrainVersion] = useState(0)
  const [queuedSubmissionsBySession, setQueuedSubmissionsBySession] = useState<
    Record<string, QueuedChatSubmission[]>
  >({})
  const stateRef = useLatest(state)
  const chatConfigRef = useLatest(chatConfig)
  const autoMemoryCompletedAssistantIdsRef = useRef<Nullable<Set<string>>>(null)
  const compactingSessionIdsRef = useRef(new Set<string>())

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

  const dismissStickyDockItem = useMemoizedFn((itemId: string) => {
    const sessionId = stateRef.current.activeSessionId
    updateSession(sessionId, (session) => ({
      ...session,
      runtime: {
        ...session.runtime,
        stickyDockItems: session.runtime.stickyDockItems.filter((item) => item.id !== itemId),
      },
    }))
  })

  const compactSessionContext = useMemoizedFn(
    async (sessionId: string, trigger: ChatContextCompactionTrigger = 'manual'): Promise<void> => {
      if (compactingSessionIdsRef.current.has(sessionId)) {
        return
      }

      compactingSessionIdsRef.current.add(sessionId)
      const now = Date.now()
      updateSession(sessionId, (session) => ({
        ...session,
        runtime: {
          ...session.runtime,
          isContextCompacting: true,
          contextCompaction: {
            status: 'compacting',
            trigger,
            requestedAt: session.runtime.contextCompaction.requestedAt ?? now,
            startedAt: now,
            finishedAt: null,
            error: null,
          },
        },
      }))

      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)
        const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
        if (!session || session.messages.isEmpty) {
          throw new RendererError('当前会话没有可压缩的上下文。')
        }

        const lastMessage = (<T,>(value: T) => (isPresent(value) ? value : null))(session.messages.at(-1))
        const result = await rendererIpc.chat.compactChatContext({
          sessionId,
          messages: serializeMessages(session.messages),
          sourceMessageCount: session.messages.length,
          sourceLastMessageId: (isPresent(lastMessage?.id) ? lastMessage?.id : null),
          sourceLastMessageTimestamp: (isPresent(lastMessage?.timestamp) ? lastMessage?.timestamp : null),
          parentViewId: (isPresent(session.contextView?.id) ? session.contextView?.id : null),
          trigger,
          model: session.selectedModel || chatConfigRef.current.model,
          systemPromptAppend: chatConfigRef.current.systemPromptAppend,
          minPercent:
            trigger === 'auto'
              ? ContextUsageCompactionPercent
              : ContextUsageManualCompactionPercent,
          evidenceLedger: session.runtime.evidenceLedger,
        })

        if (!result.ok) {
          throw new RendererError(result.error.message)
        }

        const view = result.data.view
        if (!result.data.compacted || !view) {
          const skippedReason = result.data.skippedReason ?? 'no-reduction'
          throw new RendererError(`上下文压缩未产生有效视图：${skippedReason}`)
        }

        const finishedAt = Date.now()
        updateSession(sessionId, (current) => ({
          ...current,
          contextView: view,
          contextViewStore: {
            maxViews: current.contextViewStore.maxViews,
            activeViewId: view.id,
            views: [
              ...current.contextViewStore.views.filter((item) => item.id !== view.id),
              view,
            ].slice(-current.contextViewStore.maxViews),
          },
          runtime: {
            ...current.runtime,
            isContextCompacting: false,
            contextCompaction: {
              status: 'completed',
              trigger,
              requestedAt: current.runtime.contextCompaction.requestedAt,
              startedAt: current.runtime.contextCompaction.startedAt,
              finishedAt,
              error: null,
            },
            lastContextCompactionAt: finishedAt,
            lastContextUsageEstimate: {
              ...view.estimatedAfter,
              model: view.model,
              timestamp: finishedAt,
            },
          },
          trace: appendTraceEvent(
            current.trace,
            createTraceEvent('context-compaction', {
              summary: trigger === 'auto' ? '自动上下文视图已压缩' : '手动上下文视图已压缩',
            })
          ),
        }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.debug('上下文压缩失败，已写入会话运行态', {
          sessionId,
          trigger,
          error: message,
        })
        updateSession(sessionId, (session) => ({
          ...session,
          runtime: {
            ...session.runtime,
            isContextCompacting: false,
            contextCompaction: {
              status: 'failed',
              trigger,
              requestedAt: session.runtime.contextCompaction.requestedAt,
              startedAt: session.runtime.contextCompaction.startedAt,
              finishedAt: Date.now(),
              error: message,
            },
          },
        }))
      } finally {
        compactingSessionIdsRef.current.delete(sessionId)
      }
    }
  )

  const requestContextCompaction = useMemoizedFn((): void => {
    const session = getActiveSession(stateRef.current)
    const status = session.runtime.contextCompaction.status
    if (status === 'pending-after-run' || status === 'compacting' || status === 'auto-armed') {
      return
    }

    if (session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)) {
      updateSession(session.id, (current) => ({
        ...current,
        runtime: {
          ...current.runtime,
          contextCompaction: {
            status: 'pending-after-run',
            trigger: 'manual',
            requestedAt: Date.now(),
            startedAt: null,
            finishedAt: null,
            error: null,
          },
        },
      }))
      return
    }

    void compactSessionContext(session.id, 'manual')
  })

  const restoreContextView = useMemoizedFn((viewId: string): void => {
    const targetViewId = viewId.trim()
    if (!targetViewId) {
      return
    }

    const session = getActiveSession(stateRef.current)
    const view = session.contextViewStore.views.find((item) => item.id === targetViewId)
    if (!view || session.contextView?.id === view.id) {
      return
    }

    const blocker = getContextViewRestoreBlocker(session, view)
    if (blocker) {
      updateSession(session.id, (current) => ({
        ...current,
        trace: appendTraceEvent(
          current.trace,
          createTraceEvent('context-compaction', {
            summary: `Context OS 视图恢复失败：${blocker}`,
          })
        ),
      }))
      return
    }

    updateSession(session.id, (current) => ({
      ...current,
      updatedAt: Date.now(),
      contextView: view,
      contextViewStore: {
        ...current.contextViewStore,
        activeViewId: view.id,
        views: current.contextViewStore.views.some((item) => item.id === view.id)
          ? current.contextViewStore.views
          : [...current.contextViewStore.views, view].slice(-current.contextViewStore.maxViews),
      },
      trace: appendTraceEvent(
        current.trace,
        createTraceEvent('context-compaction', {
          summary: '已恢复 Context OS 视图',
        })
      ),
    }))
  })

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
      const pending = prev[sessionId]
      if (!pending || pending.isEmpty) {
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
    async (messageId: string): Promise<Nullable<ChatMessage>> => {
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
  const nextQueuedSubmission = (isPresent(queuedSubmissions[0]) ? queuedSubmissions[0] : null)

  const { isLoading: isLoadingOlderMessages, loadOlderMessages } = useChatMessagePaging({
    sessionId: currentSession.id,
    stateRef,
    updateSession,
  })

  useChatQueuedSubmissionDrainEffect({
    nextQueuedSubmission,
    currentSessionId: currentSession.id,
    runtimeStatus: currentSession.runtime.status,
    contextCompactionStatus: currentSession.runtime.contextCompaction.status,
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

  useEffect(() => {
    for (const session of state.sessions) {
      if (
        (session.runtime.contextCompaction.status !== 'pending-after-run' &&
          session.runtime.contextCompaction.status !== 'auto-armed') ||
        session.isStreaming ||
        ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)
      ) {
        continue
      }

      if (session.runtime.status === 'completed') {
        void compactSessionContext(
          session.id,
          session.runtime.contextCompaction.trigger ?? 'manual'
        )
        continue
      }

      updateSession(session.id, (current) => ({
        ...current,
        runtime: {
          ...current.runtime,
          contextCompaction: {
            status: 'failed',
            trigger: current.runtime.contextCompaction.trigger ?? 'manual',
            requestedAt: current.runtime.contextCompaction.requestedAt,
            startedAt: null,
            finishedAt: Date.now(),
            error: '任务未正常完成，已取消本次上下文压缩。',
          },
        },
      }))
    }
  }, [compactSessionContext, state.sessions, updateSession])

  useEffect(() => {
    for (const session of state.sessions) {
      const compactionStatus = session.runtime.contextCompaction.status
      if (
        compactionStatus === 'pending-after-run' ||
        compactionStatus === 'auto-armed' ||
        compactionStatus === 'compacting' ||
        compactionStatus === 'failed' ||
        compactingSessionIdsRef.current.has(session.id)
      ) {
        continue
      }

      const lastMessage = (<T,>(value: T) => (isPresent(value) ? value : null))(session.messages.at(-1))
      if (!lastMessage) {
        continue
      }

      if (
        session.contextView?.sourceLastMessageId === lastMessage.id &&
        session.contextView.coveredMessageCount >= session.messages.length
      ) {
        continue
      }

      const usage = buildChatContextUsageSnapshot({
        messages: session.messages,
        turnContexts: session.turnContexts,
        lastRuntimeEstimate: session.runtime.lastContextUsageEstimate,
        selectedModel: session.selectedModel || chatConfig.model,
        systemPromptAppend: chatConfig.systemPromptAppend,
      })
      if (!usage || usage.percent < ContextUsageCompactionPercent) {
        continue
      }

      if (session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)) {
        updateSession(session.id, (current) => ({
          ...current,
          runtime: {
            ...current.runtime,
            contextCompaction: {
              status: 'auto-armed',
              trigger: 'auto',
              requestedAt: current.runtime.contextCompaction.requestedAt ?? Date.now(),
              startedAt: null,
              finishedAt: null,
              error: null,
            },
          },
        }))
        continue
      }

      void compactSessionContext(session.id, 'auto')
    }
  }, [
    chatConfig.model,
    chatConfig.systemPromptAppend,
    compactSessionContext,
    state.sessions,
    updateSession,
  ])

  const value: UseChatReturn = ({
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
    requestContextCompaction,
    restoreContextView,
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
    dismissStickyDockItem,
  })

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

function useChat(): UseChatReturn {
  const context = useContext(ChatContext)

  if (!context) {
    throw new RendererError('useChat must be used within ChatProvider')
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
