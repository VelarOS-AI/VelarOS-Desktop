/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 * Provider 退化为装配层，具体关注点（上下文压缩 / 自动记忆 / 思考翻译 / 网关会话）下沉到同目录子 hook。
 */
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { ChatMessage } from '@velaros/core/types'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import type {
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { registerDebugTracePersistenceSink } from '@hooks/debug/debugTracePersistence'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'

import { saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { shouldPersistChatSessionToDisk } from '../../../state/session/chatSessionPersistencePolicy.pure'
import { getActiveSession, sortSessions } from '../../../state/session/chatSessionState'
import { useWorkspaceMutationLock } from '../workspaceMutationLock'

import { ChatContext, type ChatContextValue, type UseChatReturn } from './chatContext'
import {
  publishChatProviderHmrSnapshot,
  readChatProviderHmrSnapshot,
} from './chatProviderHmrState.pure'
import { EmptyQueuedSubmissions } from './pure'
import { useChatAutoMemory } from './useChatAutoMemory'
import { useChatContextCompaction } from './useChatContextCompaction'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useChatGatewayDevSession } from './useChatGatewayDevSession'
import { useChatQueuedSubmissionDrainEffect } from './useChatQueuedSubmissionDrain'
import { useChatRuntimeModelSyncCallbacks } from './useChatRuntimeModelCallbacks'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatThinkingTranslation } from './useChatThinkingTranslation'
import { useChatWorkspaceFilesChangedSyncEffect } from './useChatWorkspaceFilesChangedSync'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { execution } = useSystemConfig()
  const defaultRunStrategy = execution.defaultRunStrategy
  const { config: chatConfig, isReady: isChatConfigReady } = useChatConfig()
  const initialHmrSnapshotRef =
    useRef<Nullable<ReturnType<typeof readChatProviderHmrSnapshot>>>(null)
  if (!initialHmrSnapshotRef.current) {
    initialHmrSnapshotRef.current = readChatProviderHmrSnapshot(defaultRunStrategy)
  }
  const initialHmrSnapshot = initialHmrSnapshotRef.current
  const [state, setState] = useState<ChatState>(() => initialHmrSnapshot.state)
  const [conversationVersion, setConversationVersion] = useState(
    initialHmrSnapshot.conversationVersion
  )

  const isDiskSessionHydrated = useChatDiskHydrateEffect(defaultRunStrategy, setState, {
    initiallyHydrated: initialHmrSnapshot.diskSessionHydrated,
  })

  const [queueDrainVersion, setQueueDrainVersion] = useState(0)
  const [queuedSubmissionsBySession, setQueuedSubmissionsBySession] = useState<
    Record<string, QueuedChatSubmission[]>
  >({})
  const stateRef = useLatest(state)
  const chatConfigRef = useLatest(chatConfig)

  useEffect(() => {
    publishChatProviderHmrSnapshot({
      state,
      conversationVersion,
      diskSessionHydrated: isDiskSessionHydrated,
    })
  }, [conversationVersion, isDiskSessionHydrated, state])

  const bumpConversationVersion = useMemoizedFn((): void => {
    setConversationVersion((value) => value + 1)
  })

  const updateSession = useMemoizedFn(
    (sessionId: string, updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => {
        let didUpdate = false
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) return session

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

  const ensureSessionWorkspacePayloadsHydrated = useEnsureSessionWorkspacePayloadsHydrated(
    stateRef,
    setState
  )

  const { requestContextCompaction, restoreContextView } = useChatContextCompaction({
    state,
    stateRef,
    chatConfig,
    chatConfigRef,
    updateSession,
    ensureSessionWorkspacePayloadsHydrated,
  })

  const { appendMemorySaveCard } = useChatAutoMemory({
    state,
    isDiskSessionHydrated,
    updateSession,
  })

  const { translateThinkingBlock } = useChatThinkingTranslation({
    locale,
    defaultRunStrategy,
    stateRef,
    updateSession,
  })

  const enqueueDeferredSubmission = useMemoizedFn((queued: QueuedChatSubmission): void => {
    setQueuedSubmissionsBySession((prev) => ({
      ...prev,
      [queued.sessionId]: [...(prev[queued.sessionId] ?? []), queued],
    }))
  })

  const clearQueuedSubmissionsForSession = useMemoizedFn((sessionId: string): void => {
    setQueuedSubmissionsBySession((prev) => {
      const pending = prev[sessionId]
      if (!pending || pending.isEmpty) return prev

      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  })

  const { syncFallbackRuntimeModel, emitPromptFeaturesEnabled } = useChatRuntimeModelSyncCallbacks({
    chatConfigRef,
    updateSession,
  })
  const workspaceMutationLock = useWorkspaceMutationLock(locale)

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
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
    onRuntimeModelFallback: syncFallbackRuntimeModel,
    onPromptFeaturesEnabled: emitPromptFeaturesEnabled,
  })

  useChatPersistence(state, stateRef, flushAllPendingText, {
    immediatePersistenceReady: isDiskSessionHydrated,
  })

  useEffect(
    () =>
      registerDebugTracePersistenceSink((sessionId, snapshot) => {
        updateSession(sessionId, (session) => {
          const nextSession: ChatSession = {
            ...session,
            debugNetworkTrace: snapshot.debugNetworkTrace,
            debugIpcTrace: snapshot.debugIpcTrace,
            updatedAt: Date.now(),
          }
          if (shouldPersistChatSessionToDisk(nextSession)) {
            saveSessionToDisk(nextSession, { activeSessionId: stateRef.current.activeSessionId })
          }
          return nextSession
        })
      }),
    [updateSession]
  )

  const {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    rewindToMessage: rewindSessionToMessage,
    travelToCheckpoint,
    travelStepBack,
    travelStepForward,
    travelToHead,
    sessionBranchActions,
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
    updateSession,
    bumpConversationVersion,
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
    withWorkspaceMutationLock: workspaceMutationLock.runExclusive,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
  })
  const sendMessageRef = useLatest(sendMessage)

  const rewindToMessage = useCallback(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean }
    ): Promise<Nullable<ChatMessage>> => {
      const sessionId = stateRef.current.activeSessionId
      const rewoundMessage = await rewindSessionToMessage(messageId, options)
      clearQueuedSubmissionsForSession(sessionId)

      return rewoundMessage
    },
    [clearQueuedSubmissionsForSession, rewindSessionToMessage, stateRef]
  )

  const sessionActions = useChatSessionActions({
    locale,
    setState,
    stateRef,
    flushSessionCache,
    bumpConversationVersion,
  })

  useChatGatewayDevSession({
    isDiskSessionHydrated,
    stateRef,
    setState,
    prepareSessionStreamStart,
    markSessionStreaming,
    flushSessionCache,
    bumpConversationVersion,
  })

  const currentSession = getActiveSession(state)
  const queuedSubmissions = queuedSubmissionsBySession[currentSession.id] ?? EmptyQueuedSubmissions
  const queuedMessages = queuedSubmissions.map((item) => item.message)
  const nextQueuedSubmission = toNullable(queuedSubmissions[0])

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
  useChatWorkspaceFilesChangedSyncEffect({
    enabled: isDiskSessionHydrated,
    setState,
  })

  const value: ChatContextValue = {
    state: {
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
    },
    actions: {
      sendMessage,
      requestContextCompaction,
      restoreContextView,
      resolveConfirmation,
      stopStreaming,
      translateThinkingBlock,
      rewindToMessage,
      travelToCheckpoint,
      travelStepBack,
      travelStepForward,
      travelToHead,
      sessionBranchActions,
      appendMemorySaveCard,
      dismissStickyDockItem,
    },
    session: sessionActions,
    paging: {
      hasOlderMessages: (currentSession.messagePaging?.loadedFromIndex ?? 0) > 0,
      isLoadingOlderMessages,
      loadOlderMessages,
    },
  }

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

function useChat(): UseChatReturn {
  const context = useContext(ChatContext)

  if (!context) {
    throw new RendererError('useChat must be used within ChatProvider')
  }

  return {
    ...context.state,
    ...context.actions,
    ...context.session,
    ...context.paging,
  }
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
