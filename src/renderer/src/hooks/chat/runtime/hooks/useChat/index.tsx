/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import type {
  ChatContextCompactionTrigger,
  ChatDevSessionUpsertEvent,
  ChatHookSendTaskEvent,
  ChatMessage,
  ChatSessionContextView,
  MemoryBackgroundJobFinishedEvent,
  StreamContextUsagePressureKind,
  ThinkingBlock,
  ThinkingDepth,
} from '@velaros/core/types'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { ContextUsageCompactionPercent } from '@velaros/core/utils/contextUsage'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { WorkspaceSwitchApprovedEventName } from '@hooks/chat/messages/useWorkspaceSwitchSuggestionViewModel'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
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

import {
  applyExecutionFailureToSession,
  applyOptimisticUserMessageToSession,
} from '../../../state/session/chatExecutionActions'
import { saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { shouldPersistChatSessionToDisk } from '../../../state/session/chatSessionPersistencePolicy.pure'
import {
  appendTraceEvent,
  createFreshSession,
  createTraceEvent,
  genId,
  genRunId,
  getActiveSession,
  makeTextBlock,
  deriveSessionWorkspaceContextView,
  selectSessionWorkspaceContext,
  serializeMessages,
  sortSessions,
  updateSessionWorkspaceContext,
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
  appendMemorySaveCardToSession,
  applyGeneratedContextTitle,
  buildAutoMemoryRequestPlan,
  resolveLatestRunCompactionBoundary,
} from './pure'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useMemoryBackgroundJobSubscription } from './useChatMemoryBridge'
import {
  selectQueuedSubmissionsForWorkspaceContext,
  useChatQueuedSubmissionDrainEffect,
} from './useChatQueuedSubmissionDrain'
import { useChatRuntimeModelSyncCallbacks } from './useChatRuntimeModelCallbacks'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatWorkspaceCrewRunProjectionSyncEffect } from './useChatWorkspaceCrewRunProjectionSync'
import { useChatWorkspaceFilesChangedSyncEffect } from './useChatWorkspaceFilesChangedSync'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'

import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

const log = Log.tag('use-chat')

function toChatSessionListItem(session: ChatSession): ChatSessionListItem {
  const contextStreaming = session.workspaceContexts.some((context) => context.isStreaming)
  const contextLastRunStartedAt = session.workspaceContexts
    .map((context) => context.runtime.lastRunStartedAt)
    .filter((value): value is number => isNumber(value))
  const latestContextRunStartedAt = contextLastRunStartedAt.isEmpty
    ? null
    : Math.max(...contextLastRunStartedAt)
  const sessionStreaming = session.isStreaming || contextStreaming
  const sessionHasMessages =
    !session.messages.isEmpty || (session.messagePaging?.totalCount ?? 0) > 0
  const contextHasMessages = session.workspaceContexts.some(
    (context) => !context.messages.isEmpty || (context.messagePaging?.totalCount ?? 0) > 0
  )

  return {
    id: session.id,
    kind: session.kind,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: sessionStreaming
      ? (latestContextRunStartedAt ?? session.runtime.lastRunStartedAt ?? session.updatedAt)
      : session.updatedAt,
    isStreaming: session.isStreaming || contextStreaming,
    isEmpty: !(sessionHasMessages || contextHasMessages),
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

function listWorkspaceContextViews(
  session: ChatSession
): Array<{ workspaceContextId: string; session: ChatSession }> {
  const contextIds = session.workspaceContexts
    .map((context) => context.id.trim())
    .filter((id) => !id.isBlank)

  return contextIds.map((workspaceContextId) => ({
    workspaceContextId,
    session: deriveSessionWorkspaceContextView(session, workspaceContextId),
  }))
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
  const compactingScopeIdsRef = useRef(new Set<string>())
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
    const session = getActiveSession(stateRef.current)
    const workspaceContextId = session.activeWorkspaceContextId
    updateSession(session.id, (current) =>
      updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
        ...contextSession,
        runtime: {
          ...contextSession.runtime,
          stickyDockItems: contextSession.runtime.stickyDockItems.filter(
            (item) => item.id !== itemId
          ),
        },
      }))
    )
  })

  const compactSessionContext = useMemoizedFn(
    async (
      sessionId: string,
      workspaceContextId: string,
      trigger: ChatContextCompactionTrigger = 'manual'
    ): Promise<void> => {
      const scopeId = getChatStreamScopeId(sessionId, workspaceContextId)
      if (compactingScopeIdsRef.current.has(scopeId)) return

      compactingScopeIdsRef.current.add(scopeId)
      const now = Date.now()
      updateSession(sessionId, (session) =>
        updateSessionWorkspaceContext(session, workspaceContextId, (contextSession) => ({
          ...contextSession,
          runtime: {
            ...contextSession.runtime,
            isContextCompacting: true,
            contextCompaction: {
              status: 'compacting',
              trigger,
              requestedAt: contextSession.runtime.contextCompaction.requestedAt ?? now,
              startedAt: now,
              finishedAt: null,
              error: null,
            },
          },
        }))
      )

      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)
        const sourceSession = stateRef.current.sessions.find((entry) => entry.id === sessionId)
        const session = sourceSession
          ? deriveSessionWorkspaceContextView(sourceSession, workspaceContextId)
          : null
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
        updateSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, workspaceContextId, (current) => {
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
        )
      } catch (error) {
        const message = AppError.getMessage(error)
        log.debug('上下文压缩失败，已写入会话运行态', {
          sessionId,
          workspaceContextId,
          trigger,
          error: message,
        })
        updateSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, workspaceContextId, (contextSession) => ({
            ...contextSession,
            runtime: {
              ...contextSession.runtime,
              isContextCompacting: false,
              contextCompaction: {
                status: 'failed',
                trigger,
                requestedAt: contextSession.runtime.contextCompaction.requestedAt,
                startedAt: contextSession.runtime.contextCompaction.startedAt,
                finishedAt: Date.now(),
                error: message,
              },
            },
          }))
        )
      } finally {
        compactingScopeIdsRef.current.delete(scopeId)
      }
    }
  )

  const requestContextCompaction = useMemoizedFn((): void => {
    const session = getActiveSession(stateRef.current)
    const workspaceContextId = session.activeWorkspaceContextId
    const status = session.runtime.contextCompaction.status
    if (status === 'pending-after-run' || status === 'compacting' || status === 'auto-armed') return

    if (session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status)) {
      updateSession(session.id, (current) =>
        updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
          ...contextSession,
          runtime: {
            ...contextSession.runtime,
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
      )
      return
    }

    void compactSessionContext(session.id, workspaceContextId, 'manual')
  })

  const restoreContextView = useMemoizedFn((viewId: string): void => {
    const targetViewId = viewId.trim()
    if (!targetViewId) return

    const session = getActiveSession(stateRef.current)
    const view = session.contextViewStore.views.find((item) => item.id === targetViewId)
    if (!view || session.contextView?.id === view.id) return

    const blocker = getContextViewRestoreBlocker(session, view)
    if (blocker) {
      const workspaceContextId = session.activeWorkspaceContextId
      updateSession(session.id, (current) =>
        updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
          ...contextSession,
          trace: appendTraceEvent(
            contextSession.trace,
            createTraceEvent('context-compaction', {
              summary: `Context OS 视图恢复失败：${blocker}`,
            })
          ),
        }))
      )
      return
    }

    const workspaceContextId = session.activeWorkspaceContextId
    updateSession(session.id, (current) =>
      updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
        ...contextSession,
        updatedAt: Date.now(),
        contextView: view,
        contextViewStore: {
          ...contextSession.contextViewStore,
          activeViewId: view.id,
          views: contextSession.contextViewStore.views.some((item) => item.id === view.id)
            ? contextSession.contextViewStore.views
            : [...contextSession.contextViewStore.views, view].slice(
                -contextSession.contextViewStore.maxViews
              ),
        },
        trace: appendTraceEvent(
          contextSession.trace,
          createTraceEvent('context-compaction', {
            summary: '已恢复 Context OS 视图',
          })
        ),
      }))
    )
  })

  const appendMemorySaveCard = useMemoizedFn((event: MemoryBackgroundJobFinishedEvent): void => {
    updateSession(event.input.sessionId, (session) => {
      const workspaceContextId = event.input.workspaceContextId?.trim()
      if (workspaceContextId)
        return updateSessionWorkspaceContext(session, workspaceContextId, (contextSession) =>
          appendMemorySaveCardToSession(contextSession, event)
        )

      return appendMemorySaveCardToSession(session, event)
    })
  })

  useMemoryBackgroundJobSubscription(appendMemorySaveCard)

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    if (!autoMemoryHydratedRef.current) {
      for (const sourceSession of state.sessions) {
        for (const { session } of listWorkspaceContextViews(sourceSession)) {
          const plan = buildAutoMemoryRequestPlan(session)
          if (plan) {
            autoMemoryAttemptedKeysRef.current.add(plan.key)
          }
        }
      }
      autoMemoryHydratedRef.current = true
      return
    }

    for (const sourceSession of state.sessions) {
      for (const { session } of listWorkspaceContextViews(sourceSession)) {
        const plan = buildAutoMemoryRequestPlan(session)
        if (!plan || autoMemoryAttemptedKeysRef.current.has(plan.key)) {
          continue
        }

        autoMemoryAttemptedKeysRef.current.add(plan.key)
        void rendererIpc.chat.createMemoryFromChatQaBackground(plan.input).catch((error) => {
          log.warn('自动记忆后台任务创建失败', { error })
        })
      }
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
      registerDebugTracePersistenceSink((sessionId, snapshot, workspaceContextId) => {
        updateSession(sessionId, (session) => {
          const applySnapshot = (target: ChatSession): ChatSession => ({
            ...target,
            debugNetworkTrace: snapshot.debugNetworkTrace,
            debugIpcTrace: snapshot.debugIpcTrace,
            updatedAt: Date.now(),
          })
          if (workspaceContextId?.trim()) {
            const nextSession = updateSessionWorkspaceContext(
              session,
              workspaceContextId,
              applySnapshot
            )
            if (shouldPersistChatSessionToDisk(nextSession)) {
              saveSessionToDisk(nextSession, { activeSessionId: stateRef.current.activeSessionId })
            }
            return nextSession
          }
          const nextSession: ChatSession = {
            ...applySnapshot(session),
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
  } = useChatExecutionActions({
    locale,
    stateRef,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    updateSession,
    bumpConversationVersion,
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
  })
  const sendMessageRef = useLatest(sendMessage)

  const handleHookSendTask = useMemoizedFn((event: ChatHookSendTaskEvent): void => {
    const messageText = event.message.trim()
    if (messageText.isBlank) return
    let sourceSession = stateRef.current.sessions.find((session) => session.id === event.sessionId)
    if (!sourceSession) {
      // hook 发往不存在的 session：用调用方给的 id 自动新建一个干净的系统工作区会话并置为前台。
      // 让外部调试能在「全新会话 + 干净状态」上测试，不污染已有会话。
      const created = createFreshSession({ id: event.sessionId, kind: 'chat' })
      setState((prev) => ({
        sessions: sortSessions([created, ...prev.sessions]),
        activeSessionId: created.id,
      }))
      sourceSession = created
    }

    const workspaceContextId =
      event.workspaceContextId?.trim() || sourceSession.activeWorkspaceContextId
    const targetSession = deriveSessionWorkspaceContextView(sourceSession, workspaceContextId)
    const runId = genRunId()
    const timestamp = event.timestamp || Date.now()
    const userMessage: ChatMessage = {
      id: event.messageId,
      role: 'user',
      runId,
      turnId: runId,
      blocks: [makeTextBlock(messageText)],
      timestamp,
    }
    const nextMessages = targetSession.messages.some((message) => message.id === userMessage.id)
      ? targetSession.messages
      : [...targetSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)
    const streamScopeId = getChatStreamScopeId(event.sessionId, workspaceContextId)

    prepareSessionStreamStart(event.sessionId, {
      htmlArtifactProtocolEnabled: false,
      workspaceContextId,
    })
    markSessionStreaming(streamScopeId, true)
    setPendingClientRequest(streamScopeId, requestPayload)
    updateSession(event.sessionId, (session) =>
      updateSessionWorkspaceContext(session, workspaceContextId, (contextSession) =>
        applyOptimisticUserMessageToSession(contextSession, userMessage)
      )
    )

    void rendererIpc.chat
      .sendChat({
        sessionId: event.sessionId,
        workspaceContextId,
        workspaceRoot: event.workspaceRoot?.trim() || targetSession.projectRef || undefined,
        messages: requestPayload,
        locale,
        space: targetSession.space,
        goalMode: targetSession.space === 'system' ? false : targetSession.goalMode,
        provider: targetSession.selectedProvider || undefined,
        model: targetSession.selectedModel || undefined,
      })
      .catch((error) => {
        const message = AppError.getMessage(error)
        log.error('hook send task failed', { error, sessionId: event.sessionId, workspaceContextId })
        setPendingClientRequest(streamScopeId, null)
        markSessionStreaming(streamScopeId, false)
        discardSessionStreamState(streamScopeId)
        updateSession(event.sessionId, (session) =>
          updateSessionWorkspaceContext(session, workspaceContextId, (contextSession) =>
            applyExecutionFailureToSession(contextSession, message)
          )
        )
      })
  })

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
      const workspaceContextId = session.activeWorkspaceContextId
      if (sourceText.isBlank) {
        throw new RendererError('没有可翻译的思考过程。')
      }

      const clickResolution = resolveThinkingTranslationClick(block, locale)
      if (clickResolution.kind === 'noop') return

      if (clickResolution.kind === 'show-original' || clickResolution.kind === 'show-cached') {
        let nextSessionForDisk: Nullable<ChatSession> = null
        updateSession(session.id, (current) => {
          const nextSession = updateSessionWorkspaceContext(
            current,
            workspaceContextId,
            (contextSession) =>
              updateThinkingBlockInSession(contextSession, messageId, blockIndex, (entry) => ({
                ...entry,
                translationVisible: clickResolution.kind === 'show-cached',
              }))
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
        const nextSession = updateSessionWorkspaceContext(
          current,
          workspaceContextId,
          (contextSession) =>
            updateThinkingBlockInSession(contextSession, messageId, blockIndex, (entry) => ({
              ...entry,
              text: entry.text.trim().isBlank ? sourceText : entry.text,
              translatedText,
              translatedLocale: locale,
              translationVisible: true,
            }))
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

  // 在目标项目工作区注入一条「用户侧转交消息」（带来源工作区标记）并启动全新 agent 循环。
  // 调用前提：前台已切到该项目工作区（context 已提交）。镜像 handleHookSendTask 的发送投影。
  const startWorkspaceHandoffRun = useMemoizedFn(
    async (projectRef: string, task: string, fromSpace: WorkspaceSpaceKind): Promise<void> => {
      const messageText = task.trim()
      if (messageText.isBlank) return
      const normalizedRef = projectRef.trim()
      const session = getActiveSession(stateRef.current)
      const targetContext = session.workspaceContexts.find(
        (context) =>
          context.space === WorkspaceSpaceKind.Project &&
          context.rootPath?.trim() === normalizedRef
      )
      const workspaceContextId = targetContext?.id ?? session.activeWorkspaceContextId
      const targetSession = deriveSessionWorkspaceContextView(session, workspaceContextId)

      const runId = genRunId()
      const timestamp = Date.now()
      const userMessage: ChatMessage = {
        id: genId(),
        role: 'user',
        runId,
        turnId: runId,
        blocks: [makeTextBlock(messageText)],
        handoffFromSpace: fromSpace,
        timestamp,
      }
      const requestPayload = serializeMessages([...targetSession.messages, userMessage])
      const streamScopeId = getChatStreamScopeId(session.id, workspaceContextId)

      // 先把转交消息 + streaming 态落到目标 context，再做后端根激活的 async IPC。否则「切过去 →
      // 等待激活完成」这段空窗里目标 context 还没消息，会渲染成中间的空态/落地页（用户看到的空态）。
      prepareSessionStreamStart(session.id, {
        htmlArtifactProtocolEnabled: false,
        workspaceContextId,
      })
      markSessionStreaming(streamScopeId, true)
      setPendingClientRequest(streamScopeId, requestPayload)
      updateSession(session.id, (current) =>
        updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) =>
          applyOptimisticUserMessageToSession(contextSession, userMessage)
        )
      )

      // 关键：发接力 run 前，必须把后端项目根持久化激活到该工作区（与正常发消息同一条
      // prepareWorkspaceForOutboundMessage 路径）。否则 run 会落在 system space，被工作区隔离
      // 挡掉所有 ws_*/git_* 工具。失败则回滚上面的乐观消息 / streaming 态并提示错误。
      try {
        await prepareWorkspaceForOutboundMessage(session.id, {
          ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
          activeWorkspaceContextRootPath: normalizedRef,
          activeWorkspaceContextBrowserSiteUrl: targetContext?.browserSiteUrl,
          activeWorkspaceContextSpace: WorkspaceSpaceKind.Project,
          workspaceRootApi: rendererIpc.workspace,
        })
      } catch (error) {
        log.error('workspace handoff prepare failed', {
          error,
          sessionId: session.id,
          workspaceContextId,
        })
        setPendingClientRequest(streamScopeId, null)
        markSessionStreaming(streamScopeId, false)
        discardSessionStreamState(streamScopeId)
        updateSession(session.id, (current) =>
          updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) =>
            applyExecutionFailureToSession(contextSession, AppError.getMessage(error))
          )
        )
        return
      }

      void rendererIpc.chat
        .sendChat({
          sessionId: session.id,
          workspaceContextId,
          workspaceRoot: normalizedRef,
          messages: requestPayload,
          locale,
          space: targetSession.space,
          goalMode: targetSession.space === 'system' ? false : targetSession.goalMode,
          provider: targetSession.selectedProvider || undefined,
          model: targetSession.selectedModel || undefined,
        })
        .catch((error) => {
          const message = AppError.getMessage(error)
          log.error('workspace handoff run failed', {
            error,
            sessionId: session.id,
            workspaceContextId,
          })
          setPendingClientRequest(streamScopeId, null)
          markSessionStreaming(streamScopeId, false)
          discardSessionStreamState(streamScopeId)
          updateSession(session.id, (current) =>
            updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) =>
              applyExecutionFailureToSession(contextSession, message)
            )
          )
        })
    }
  )

  // 用户批准「切换工作区」建议卡：把前台工作区切到目标项目工作区（没有则新建，页面从头开始），
  // 激活的唯一真值是前台 workspaceContext，后端 root 随前台同步——不再由 agent 直接改根。
  // 若建议卡带 task 接力指令，则在目标工作区注入「用户侧转交消息」并起全新 agent 循环。
  const handleWorkspaceSwitchApproved = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail ?? {}
    const targetPath = isNonBlankString(detail.targetPath) ? detail.targetPath.trim() : ''
    if (!targetPath) return
    const task = isNonBlankString(detail.task) ? detail.task.trim() : ''

    // 接力来源 = 切换前所在工作区的 space，用于在目标工作区标注「由 X 工作区转交」。
    const fromSpace = getActiveSession(stateRef.current).space

    const switched = sessionActions.selectOrCreateActiveSessionProjectWorkspaceContext(targetPath)
    if (!switched || !task) return

    // 切换的 setState 已排期；下一拍（新激活 context 已提交）再激活后端根、注入转交消息并起循环。
    timers.after(0, () => void startWorkspaceHandoffRun(targetPath, task, fromSpace), {
      label: 'workspace-handoff-run',
    })
  })

  useEffect(() => {
    window.addEventListener(WorkspaceSwitchApprovedEventName, handleWorkspaceSwitchApproved)
    return () =>
      window.removeEventListener(WorkspaceSwitchApprovedEventName, handleWorkspaceSwitchApproved)
  }, [handleWorkspaceSwitchApproved])

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    return rendererIpc.chat.onHookSendTask(handleHookSendTask)
  }, [handleHookSendTask, isDiskSessionHydrated])

  const currentSession = getActiveSession(state)
  const currentWorkspaceSession = useMemo(
    () =>
      deriveSessionWorkspaceContextView(
        currentSession,
        currentSession.activeWorkspaceContextId
      ),
    [currentSession]
  )
  const currentWorkspaceContext = useMemo(
    () =>
      toNullable(
        currentSession.workspaceContexts.find(
          (context) => context.id === currentSession.activeWorkspaceContextId
        )
      ),
    [currentSession]
  )
  const queuedSubmissions = selectQueuedSubmissionsForWorkspaceContext(
    queuedSubmissionsBySession,
    currentSession.id,
    currentSession.activeWorkspaceContextId
  )
  const queuedMessages = queuedSubmissions.map((item) => item.message)
  const nextQueuedSubmission = toNullable(queuedSubmissions[0])
  const activeWorkspaceContextStreamScopeId = getChatStreamScopeId(
    currentSession.id,
    currentSession.activeWorkspaceContextId
  )

  const { isLoading: isLoadingOlderMessages, loadOlderMessages } = useChatMessagePaging({
    sessionId: currentSession.id,
    stateRef,
    updateSession,
  })

  useChatQueuedSubmissionDrainEffect({
    nextQueuedSubmission,
    currentSessionId: currentSession.id,
    runtimeStatus: currentWorkspaceSession.runtime.status,
    contextCompactionStatus: currentWorkspaceSession.runtime.contextCompaction.status,
    activeWorkspaceContextStreamActive: isSessionStreaming(activeWorkspaceContextStreamScopeId),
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
    activeWorkspaceContextRootPath: currentWorkspaceSession.projectRef,
    activeWorkspaceContextBrowserSiteUrl: currentWorkspaceContext?.browserSiteUrl,
    activeWorkspaceContextSpace: currentWorkspaceSession.space,
    workspaceRootApi: rendererIpc.workspace,
    ensureSessionWorkspacePayloadsHydrated,
  })
  useChatWorkspaceFilesChangedSyncEffect({
    enabled: isDiskSessionHydrated,
    setState,
  })

  useEffect(() => {
    for (const sourceSession of state.sessions) {
      for (const { session, workspaceContextId } of listWorkspaceContextViews(sourceSession)) {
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
          workspaceContextId,
          session.runtime.contextCompaction.trigger ?? 'manual'
        )
        continue
      }

      updateSession(session.id, (current) =>
        updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
          ...contextSession,
          runtime: {
            ...contextSession.runtime,
            contextCompaction: {
              status: 'failed',
              trigger: contextSession.runtime.contextCompaction.trigger ?? 'manual',
              requestedAt: contextSession.runtime.contextCompaction.requestedAt,
              startedAt: null,
              finishedAt: Date.now(),
              error: '任务未正常完成，已取消本次上下文压缩。',
            },
          },
        }))
      )
      }
    }
  }, [compactSessionContext, state.sessions, updateSession])

  useEffect(() => {
    for (const sourceSession of state.sessions) {
      for (const { session, workspaceContextId } of listWorkspaceContextViews(sourceSession)) {
      const compactionStatus = session.runtime.contextCompaction.status
      if (
        compactionStatus === 'pending-after-run' ||
        compactionStatus === 'auto-armed' ||
        compactionStatus === 'compacting' ||
        compactionStatus === 'failed' ||
        compactingScopeIdsRef.current.has(getChatStreamScopeId(session.id, workspaceContextId))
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
        updateSession(session.id, (current) =>
          updateSessionWorkspaceContext(current, workspaceContextId, (contextSession) => ({
            ...contextSession,
            runtime: {
              ...contextSession.runtime,
              contextCompaction: {
                status: 'auto-armed',
                trigger: 'auto',
                requestedAt: contextSession.runtime.contextCompaction.requestedAt ?? Date.now(),
                startedAt: null,
                finishedAt: null,
                error: null,
              },
            },
          }))
        )
        continue
      }

      void compactSessionContext(session.id, workspaceContextId, 'auto')
      }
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
      currentSession: currentWorkspaceSession,
      messages: currentWorkspaceSession.messages,
      queuedMessages,
      isStreaming: currentWorkspaceSession.isStreaming,
      runtime: currentWorkspaceSession.runtime,
      trace: currentWorkspaceSession.trace,
      turnContexts: currentWorkspaceSession.turnContexts,
      executionGraph: currentWorkspaceSession.executionGraph,
      conversationVersion,
    }),
    [
      conversationVersion,
      currentWorkspaceSession,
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
      stopStreaming,
      translateThinkingBlock,
    ]
  )
  const sessionActionsValue = useMemo<ChatContextSessionActionSlice>(
    () => ({
      startNewChat: sessionActions.startNewChat,
      startNewDevSession: sessionActions.startNewDevSession,
      ensureSessionKind: sessionActions.ensureSessionKind,
      selectSession: sessionActions.selectSession,
      selectActiveSessionWorkspaceContext: sessionActions.selectActiveSessionWorkspaceContext,
      selectOrCreateActiveSessionProjectWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionProjectWorkspaceContext,
      selectOrCreateActiveSessionBrowserWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionBrowserWorkspaceContext,
      selectOrCreateActiveSessionSystemWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionSystemWorkspaceContext,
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
      sessionActions.selectActiveSessionWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionBrowserWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionProjectWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionSystemWorkspaceContext,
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
      hasOlderMessages: (currentWorkspaceSession.messagePaging?.loadedFromIndex ?? 0) > 0,
      isLoadingOlderMessages,
      loadOlderMessages,
    }),
    [
      currentWorkspaceSession.messagePaging?.loadedFromIndex,
      isLoadingOlderMessages,
      loadOlderMessages,
    ]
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
