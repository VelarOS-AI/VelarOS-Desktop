/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import type {
  ChatContextCompactionTrigger,
  ChatDevSessionUpsertEvent,
  ChatMessage,
  ChatSessionContextView,
  MemoryBackgroundJobFinishedEvent,
  StreamContextUsagePressureKind,
  ThinkingBlock,
  ThinkingDepth,
} from '@velaros/core/types'
import { ContextUsageCompactionPercent } from '@velaros/core/utils/contextUsage'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type {
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { registerDebugTracePersistenceSink } from '@hooks/debug/debugTracePersistence'
import { useLatest, useMemoizedFn, useTimerScope } from '@hooks/generic'
import { buildChatContextUsageSnapshot } from '@utils/chat/chatContextUsage.utils'
import { resolveThinkingTranslationClick } from '@utils/chat/thinkingTranslation.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { shouldPersistChatSessionToDisk } from '../../../state/session/chatSessionPersistencePolicy.pure'
import {
  appendTraceEvent,
  createFreshSession,
  createTraceEvent,
  genRunId,
  getActiveSession,
  makeTextBlock,
  serializeMessages,
  sortSessions,
} from '../../../state/session/chatSessionState'
import { useWorkspaceMutationLock } from '../workspaceMutationLock'

import {
  ChatActionsContext,
  type ChatContextActionSlice,
  type ChatContextCurrentSessionSlice,
  type ChatContextPagingSlice,
  type ChatContextSessionActionSlice,
  ChatCurrentSessionContext,
  ChatPagingContext,
  ChatSessionActionsContext,
  ChatSessionListContext,
  type ChatSessionListContextValue,
  type ChatSessionListItem,
  type UseChatReturn,
} from './chatContext'
import {
  publishChatProviderHmrSnapshot,
  readChatProviderHmrSnapshot,
} from './chatProviderHmrState.pure'
import {
  applyGeneratedContextTitle,
  buildAutoMemoryRequestPlan,
  buildMemorySaveCardBlock,
  resolveLatestRunCompactionBoundary,
} from './pure'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useMemoryBackgroundJobSubscription } from './useChatMemoryBridge'
import { useChatQueuedSubmissionDrainEffect } from './useChatQueuedSubmissionDrain'
import { useChatRuntimeModelSyncCallbacks } from './useChatRuntimeModelCallbacks'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatWorkspaceCrewRunProjectionSyncEffect } from './useChatWorkspaceCrewRunProjectionSync'
import { useChatWorkspaceFilesChangedSyncEffect } from './useChatWorkspaceFilesChangedSync'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

const log = Log.tag('use-chat')

const EmptyQueuedSubmissions: QueuedChatSubmission[] = []

function toChatSessionListItem(session: ChatSession): ChatSessionListItem {
  return {
    id: session.id,
    kind: session.kind,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.isStreaming
      ? (session.runtime.lastRunStartedAt ?? session.updatedAt)
      : session.updatedAt,
    isStreaming: session.isStreaming,
    isEmpty: session.messages.isEmpty && (session.messagePaging?.totalCount ?? 0) === 0,
    crewAgentRuns: session.crewAgentRuns,
  }
}

function areChatSessionListItemsEqual(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((item, index) => {
    const next = right[index]
    return (
      !!next &&
      item.id === next.id &&
      item.kind === next.kind &&
      item.title === next.title &&
      item.createdAt === next.createdAt &&
      item.updatedAt === next.updatedAt &&
      item.isStreaming === next.isStreaming &&
      item.isEmpty === next.isEmpty &&
      item.crewAgentRuns === next.crewAgentRuns
    )
  })
}

function useStableChatSessionListItems(sessions: readonly ChatSession[]): ChatSessionListItem[] {
  const stableItemsRef = useRef<ChatSessionListItem[]>([])
  const nextItems = sessions.map(toChatSessionListItem)

  if (!areChatSessionListItemsEqual(stableItemsRef.current, nextItems)) {
    stableItemsRef.current = nextItems
  }

  return stableItemsRef.current
}

function resolveRuntimeContextUsagePressureKind(
  estimate: ChatSessionContextView['estimatedAfter']
): StreamContextUsagePressureKind {
  if (estimate.tokenPercent < ContextUsageCompactionPercent) return 'none'

  return 'tokens'
}

function getContextViewRestoreBlocker(
  session: ChatSession,
  view: ChatSessionContextView
): Nullable<string> {
  if (view.sourceMessageCount > session.messages.length)
    return '视图覆盖的消息数量超过当前可见会话。'

  if (view.sourceMessageCount <= 0) return null

  const boundaryMessage = toNullable(session.messages[view.sourceMessageCount - 1])
  if (view.sourceLastMessageId && boundaryMessage?.id !== view.sourceLastMessageId)
    return '视图源消息边界已经变化。'

  if (
    isNumber(view.sourceLastMessageTimestamp) &&
    boundaryMessage?.timestamp !== view.sourceLastMessageTimestamp
  )
    return '视图源消息时间戳已经变化。'

  return null
}

function createGatewayTaskMessage(event: ChatDevSessionUpsertEvent): ChatMessage {
  const timestamp = event.createdAt || Date.now()
  const runId = genRunId()
  return {
    id: `msg-gateway-task:${event.sessionId}`,
    role: 'user',
    runId,
    turnId: runId,
    blocks: [makeTextBlock(event.objective.trim() || event.title)],
    timestamp,
  }
}

function ensureGatewayTaskMessage(
  messages: ChatMessage[],
  event: ChatDevSessionUpsertEvent
): ChatMessage[] {
  const messageId = `msg-gateway-task:${event.sessionId}`
  if (messages.some((message) => message.id === messageId)) return messages

  return [createGatewayTaskMessage(event), ...messages]
}

function updateThinkingBlockInSession(
  session: ChatSession,
  messageId: string,
  blockIndex: number,
  updateBlock: (block: ThinkingBlock) => ThinkingBlock
): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    messages: session.messages.map((item) => {
      if (item.id !== messageId || item.role !== 'assistant') return item

      return {
        ...item,
        blocks: item.blocks.map((entry, index) =>
          index === blockIndex && entry.type === 'thinking' ? updateBlock(entry) : entry
        ),
      }
    }),
  }
}

function deriveSessionRunStrategy(
  _session: ChatSession,
  defaultRunStrategy: ThinkingDepth
): ThinkingDepth {
  return defaultRunStrategy
}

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
  const compactingSessionIdsRef = useRef(new Set<string>())
  const autoMemoryAttemptedKeysRef = useRef(new Set<string>())
  const autoMemoryHydratedRef = useRef(false)
  const timers = useTimerScope('useChat')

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

  const compactSessionContext = useMemoizedFn(
    async (sessionId: string, trigger: ChatContextCompactionTrigger = 'manual'): Promise<void> => {
      if (compactingSessionIdsRef.current.has(sessionId)) return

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

        const boundary = resolveLatestRunCompactionBoundary(session.messages)
        if (!boundary) {
          throw new RendererError('当前最后一轮之前没有可压缩的显式运行上下文。')
        }

        const usage = buildChatContextUsageSnapshot({
          messages: session.messages,
          turnContexts: session.turnContexts,
          lastRuntimeEstimate: session.runtime.lastContextUsageEstimate,
          selectedModel: session.selectedModel || chatConfigRef.current.model,
          systemPromptAppend: chatConfigRef.current.systemPromptAppend,
        })
        const result = await rendererIpc.chat.compactChatContext({
          sessionId,
          messages: serializeMessages(boundary.sourceMessages),
          sourceMessageCount: boundary.sourceMessageCount,
          sourceLastMessageId: boundary.sourceLastMessageId,
          sourceLastMessageTimestamp: boundary.sourceLastMessageTimestamp,
          parentViewId: toNullable(session.contextView?.id),
          trigger,
          model: usage?.model ?? session.selectedModel ?? chatConfigRef.current.model,
          contextWindow: usage?.contextWindow,
          systemPromptAppend: chatConfigRef.current.systemPromptAppend,
          minPercent: 0,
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
        updateSession(sessionId, (current) => {
          const nextSession: ChatSession = {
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
                turn: null,
                model: view.model,
                source: 'context-view-compaction',
                pressureKind: resolveRuntimeContextUsagePressureKind(view.estimatedAfter),
                ledger: [],
                timestamp: finishedAt,
              },
            },
            trace: appendTraceEvent(
              current.trace,
              createTraceEvent('context-compaction', {
                summary: trigger === 'auto' ? '自动上下文视图已压缩' : '手动上下文视图已压缩',
              })
            ),
          }
          return applyGeneratedContextTitle(nextSession, toNullable(view.generatedTitle))
        })
      } catch (error) {
        const message = AppError.getMessage(error)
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
    if (status === 'pending-after-run' || status === 'compacting' || status === 'auto-armed') return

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
    if (!targetViewId) return

    const session = getActiveSession(stateRef.current)
    const view = session.contextViewStore.views.find((item) => item.id === targetViewId)
    if (!view || session.contextView?.id === view.id) return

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
    if (!block) return

    updateSession(event.input.sessionId, (session) => {
      let didAppend = false
      const messages = session.messages.map((message) => {
        if (message.id !== event.input.assistantMessageId || message.role !== 'assistant')
          return message

        const hasSameCard = message.blocks.some(
          (item) =>
            item.type === 'memory-save-card' &&
            (item.jobId === event.jobId || item.memory.id === block.memory.id)
        )
        if (hasSameCard) return message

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

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    if (!autoMemoryHydratedRef.current) {
      for (const session of state.sessions) {
        const plan = buildAutoMemoryRequestPlan(session)
        if (plan) {
          autoMemoryAttemptedKeysRef.current.add(plan.key)
        }
      }
      autoMemoryHydratedRef.current = true
      return
    }

    for (const session of state.sessions) {
      const plan = buildAutoMemoryRequestPlan(session)
      if (!plan || autoMemoryAttemptedKeysRef.current.has(plan.key)) {
        continue
      }

      autoMemoryAttemptedKeysRef.current.add(plan.key)
      void rendererIpc.chat.createMemoryFromChatQaBackground(plan.input).catch((error) => {
        log.warn('自动记忆后台任务创建失败', { error })
      })
    }
  }, [isDiskSessionHydrated, state.sessions])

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
  useChatWorkspaceCrewRunProjectionSyncEffect({
    activeSessionId: state.activeSessionId,
    enabled: isDiskSessionHydrated,
    sessions: state.sessions,
    updateSession,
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

  const translateThinkingBlock = useMemoizedFn(
    async ({
      messageId,
      blockIndex,
      text,
    }: {
      messageId: string
      blockIndex: number
      text: string
    }): Promise<void> => {
      const session = getActiveSession(stateRef.current)
      const message = session.messages.find((item) => item.id === messageId)
      const block = message?.blocks[blockIndex]
      if (!message || message.role !== 'assistant' || block?.type !== 'thinking') {
        throw new RendererError('未找到要翻译的思考过程。')
      }

      const sourceText = block.text.trim() || text.trim()
      if (sourceText.isBlank) {
        throw new RendererError('没有可翻译的思考过程。')
      }

      const clickResolution = resolveThinkingTranslationClick(block, locale)
      if (clickResolution.kind === 'noop') return

      if (clickResolution.kind === 'show-original' || clickResolution.kind === 'show-cached') {
        let nextSessionForDisk: Nullable<ChatSession> = null
        updateSession(session.id, (current) => {
          const nextSession = updateThinkingBlockInSession(
            current,
            messageId,
            blockIndex,
            (entry) => ({
              ...entry,
              translationVisible: clickResolution.kind === 'show-cached',
            })
          )
          nextSessionForDisk = nextSession
          return nextSession
        })

        if (nextSessionForDisk) {
          saveSessionToDisk(nextSessionForDisk, {
            activeSessionId: stateRef.current.activeSessionId,
          })
        }
        return
      }

      const translationRequest: Parameters<typeof rendererIpc.chat.translateThinking>[0] = {
        sessionId: session.id,
        messageId,
        blockIndex,
        text: clickResolution.sourceText,
        locale,
        thinkingDepth: deriveSessionRunStrategy(session, defaultRunStrategy),
      }
      if (session.selectedProvider) {
        translationRequest.provider = session.selectedProvider
      }
      if (session.selectedModel) {
        translationRequest.model = session.selectedModel
      }

      const result = await rendererIpc.chat.translateThinking(translationRequest)
      if (!result.ok) {
        throw new RendererError(result.error.message)
      }

      const translatedText = result.data.text.trim()
      if (translatedText.isBlank) {
        throw new RendererError('模型没有返回翻译结果。')
      }

      let nextSessionForDisk: Nullable<ChatSession> = null
      updateSession(session.id, (current) => {
        const nextSession = updateThinkingBlockInSession(
          current,
          messageId,
          blockIndex,
          (entry) => ({
            ...entry,
            text: entry.text.trim().isBlank ? sourceText : entry.text,
            translatedText,
            translatedLocale: locale,
            translationVisible: true,
          })
        )
        nextSessionForDisk = nextSession
        return nextSession
      })

      if (nextSessionForDisk) {
        saveSessionToDisk(nextSessionForDisk, { activeSessionId: stateRef.current.activeSessionId })
      }
    }
  )

  const sessionActions = useChatSessionActions({
    locale,
    setState,
    stateRef,
    flushSessionCache,
    bumpConversationVersion,
  })

  const upsertGatewayDevSession = useMemoizedFn((event: ChatDevSessionUpsertEvent): void => {
    const timestamp = Date.now()
    const sessionExists = stateRef.current.sessions.some(
      (session) => session.id === event.sessionId
    )
    if (!sessionExists || event.isStreaming) {
      prepareSessionStreamStart(event.sessionId)
    }
    if (event.isStreaming) {
      markSessionStreaming(event.sessionId, true)
    }

    setState((prev) => {
      const existingSession = prev.sessions.find((session) => session.id === event.sessionId)
      const baseSession =
        existingSession ??
        createFreshSession({
          id: event.sessionId,
          createdAt: event.createdAt || timestamp,
          kind: 'dev',
        })
      const isStreaming = event.isStreaming ?? baseSession.isStreaming
      const nextSession: ChatSession = {
        ...baseSession,
        kind: 'dev',
        title: event.title,
        updatedAt: timestamp,
        messages: ensureGatewayTaskMessage(baseSession.messages, event),
        isStreaming,
        runtime: isStreaming
          ? {
              ...baseSession.runtime,
              status: 'running',
              teamPhase: baseSession.runtime.teamPhase ?? 'creating-task',
              lastRunStartedAt: baseSession.runtime.lastRunStartedAt ?? timestamp,
              lastRunFinishedAt: null,
              lastError: null,
            }
          : baseSession.runtime,
      }
      const sessions = [
        nextSession,
        ...prev.sessions.filter((session) => session.id !== event.sessionId),
      ]

      return {
        sessions: sortSessions(sessions),
        activeSessionId: isFalse(event.activate) ? prev.activeSessionId : event.sessionId,
      }
    })
    bumpConversationVersion()
    timers.after(0, () => flushSessionCache(event.sessionId), {
      label: 'flush-session-cache',
    })
  })

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    return rendererIpc.chat.onDevSessionUpsert(upsertGatewayDevSession)
  }, [isDiskSessionHydrated, upsertGatewayDevSession])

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

      const boundary = resolveLatestRunCompactionBoundary(session.messages)
      if (!boundary) {
        continue
      }

      if (
        session.contextView?.sourceLastMessageId === boundary.sourceLastMessageId &&
        session.contextView.coveredMessageCount >= boundary.sourceMessageCount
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

  const sessionListItems = useStableChatSessionListItems(state.sessions)
  const currentSessionValue = useMemo<ChatContextCurrentSessionSlice>(
    () => ({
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
    }),
    [
      conversationVersion,
      currentSession,
      queuedMessages,
      state.activeSessionId,
      state.sessions,
    ]
  )
  const actionsValue = useMemo<ChatContextActionSlice>(
    () => ({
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
    }),
    [
      appendMemorySaveCard,
      dismissStickyDockItem,
      requestContextCompaction,
      resolveConfirmation,
      restoreContextView,
      rewindToMessage,
      sendMessage,
      sessionBranchActions,
      stopStreaming,
      translateThinkingBlock,
      travelStepBack,
      travelStepForward,
      travelToCheckpoint,
      travelToHead,
    ]
  )
  const sessionActionsValue = useMemo<ChatContextSessionActionSlice>(
    () => ({
      startNewChat: sessionActions.startNewChat,
      startNewDevSession: sessionActions.startNewDevSession,
      ensureSessionKind: sessionActions.ensureSessionKind,
      selectSession: sessionActions.selectSession,
      bindActiveSessionProject: sessionActions.bindActiveSessionProject,
      setSessionGoalMode: sessionActions.setSessionGoalMode,
      setSessionPureChatMode: sessionActions.setSessionPureChatMode,
      setSessionModel: sessionActions.setSessionModel,
      setSessionModelSelection: sessionActions.setSessionModelSelection,
      renameSession: sessionActions.renameSession,
      deleteSession: sessionActions.deleteSession,
    }),
    [
      sessionActions.bindActiveSessionProject,
      sessionActions.deleteSession,
      sessionActions.ensureSessionKind,
      sessionActions.renameSession,
      sessionActions.selectSession,
      sessionActions.setSessionGoalMode,
      sessionActions.setSessionModel,
      sessionActions.setSessionModelSelection,
      sessionActions.setSessionPureChatMode,
      sessionActions.startNewChat,
      sessionActions.startNewDevSession,
    ]
  )
  const sessionListValue = useMemo<ChatSessionListContextValue>(() => {
    const activeSession = sessionListItems.find((session) => session.id === state.activeSessionId)

    return {
      sessions: sessionListItems,
      activeSessionId: state.activeSessionId,
      isStreaming: !!activeSession?.isStreaming,
      deletingSessionId: sessionActions.deletingSessionId,
    }
  }, [sessionActions.deletingSessionId, sessionListItems, state.activeSessionId])
  const pagingValue = useMemo<ChatContextPagingSlice>(
    () => ({
      hasOlderMessages: (currentSession.messagePaging?.loadedFromIndex ?? 0) > 0,
      isLoadingOlderMessages,
      loadOlderMessages,
    }),
    [currentSession.messagePaging?.loadedFromIndex, isLoadingOlderMessages, loadOlderMessages]
  )

  return (
    <ChatActionsContext.Provider value={actionsValue}>
      <ChatSessionActionsContext.Provider value={sessionActionsValue}>
        <ChatSessionListContext.Provider value={sessionListValue}>
          <ChatCurrentSessionContext.Provider value={currentSessionValue}>
            <ChatPagingContext.Provider value={pagingValue}>{children}</ChatPagingContext.Provider>
          </ChatCurrentSessionContext.Provider>
        </ChatSessionListContext.Provider>
      </ChatSessionActionsContext.Provider>
    </ChatActionsContext.Provider>
  )
}

function useRequiredChatContext<T>(context: React.Context<Nullable<T>>): T {
  const value = useContext(context)

  if (!value) {
    throw new RendererError('useChat must be used within ChatProvider')
  }

  return value
}

function useChatSessionList(): ChatSessionListContextValue & ChatContextSessionActionSlice {
  const sessionList = useRequiredChatContext(ChatSessionListContext)
  const sessionActions = useRequiredChatContext(ChatSessionActionsContext)

  return {
    ...sessionList,
    ...sessionActions,
  }
}

function useChat(): UseChatReturn {
  const currentSessionContext = useRequiredChatContext(ChatCurrentSessionContext)
  const actionsContext = useRequiredChatContext(ChatActionsContext)
  const sessionActionsContext = useRequiredChatContext(ChatSessionActionsContext)
  const sessionListContext = useRequiredChatContext(ChatSessionListContext)
  const pagingContext = useRequiredChatContext(ChatPagingContext)

  return {
    ...currentSessionContext,
    ...actionsContext,
    ...sessionActionsContext,
    deletingSessionId: sessionListContext.deletingSessionId,
    ...pagingContext,
  }
}

export { ChatProvider, useChat, useChatSessionList }
export type { ChatSessionListItem } from './chatContext'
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
