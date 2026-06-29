/**
 * 聊天全局状态：会话列表、流式运行时、持久化与副作用桥接，经 Context 向下分发。
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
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
import { ContextUsageCompactionPercent } from '@velaros/core/utils/contextUsage'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { WorkspaceSwitchApprovedEventName } from '@hooks/chat/messages/useWorkspaceSwitchSuggestionViewModel'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatFolder,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { registerDebugTracePersistenceSink } from '@hooks/debug/debugTracePersistence'
import { useLatest, useMemoizedFn, useTimerScope } from '@hooks/generic'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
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
  createFolder,
  createFreshFolder,
  createSession,
  createTraceEvent,
  genId,
  genRunId,
  getActiveFolder,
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
  areChatSessionListItemsEqual,
  toChatSessionListItems,
  toSidebarFolderGroups,
} from './chatSessionListItems.pure'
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
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

const log = Log.tag('use-chat')

/**
 * 每个 folder 在侧边栏折叠成一行：把同 folderId 的成员项收敛为「活跃成员」那一项
 * （无活跃标记则取首个）。切换工作区只更新该 folder 的行，而不再多冒一行。
 */
function aggregateFolderListItems(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): ChatSessionListItem[] {
  const activeMemberByFolder = new Map(folders.map((folder) => [folder.id, folder.activeMemberSessionId]))
  const items: ChatSessionListItem[] = []
  const indexByFolder = new Map<string, number>()
  for (const item of sessions.flatMap(toChatSessionListItems)) {
    const existingIndex = indexByFolder.get(item.id)
    if (existingIndex === undefined) {
      indexByFolder.set(item.id, items.length)
      items.push(item)
    } else if (activeMemberByFolder.get(item.id) === item.workspaceContextId) {
      items[existingIndex] = item
    }
  }
  return items
}

function useStableChatSessionListItems(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): ChatSessionListItem[] {
  const stableItemsRef = useRef<ChatSessionListItem[]>([])
  const nextItems = aggregateFolderListItems(sessions, folders)

  if (!areChatSessionListItemsEqual(stableItemsRef.current, nextItems)) {
    stableItemsRef.current = nextItems
  }

  return stableItemsRef.current
}

/** 迁移期 shim：成员即工作区视图，deriveSessionWorkspaceContextView 直接返回该成员会话。 */
function deriveSessionWorkspaceContextView(
  session: ChatSession,
  _workspaceContextId: string
): ChatSession {
  return session
}

/** 迁移期 shim：在成员会话上原地应用更新（不再有容器内 context 维度）。 */
function updateSessionWorkspaceContext(
  session: ChatSession,
  _contextId: string,
  updater: (session: ChatSession) => ChatSession
): ChatSession {
  return updater(session)
}

/** 迁移期 shim：单个成员会话即一个工作区视图。 */
function listWorkspaceContextViews(
  session: ChatSession
): Array<{ workspaceContextId: string; session: ChatSession }> {
  return [{ workspaceContextId: session.id, session }]
}

/**
 * hook send_task 的目标成员会话解析：event.sessionId 既可能是 folder（对话）id，也可能是
 * 成员（工作区）会话 id。优先级：显式 workspaceContextId 命中成员 → sessionId 直接命中成员 →
 * sessionId 当 folder 取其活跃成员 → 任意属于该 folderId 的成员。都不命中返回 null（调用方据此新建）。
 */
function resolveHookTargetMemberSession(
  state: ChatState,
  event: Pick<ChatHookSendTaskEvent, 'sessionId' | 'workspaceContextId'>
): Nullable<ChatSession> {
  const workspaceContextId = event.workspaceContextId?.trim()
  if (workspaceContextId) {
    const member = state.sessions.find((session) => session.id === workspaceContextId)
    if (member) return member
  }
  const directMember = state.sessions.find((session) => session.id === event.sessionId)
  if (directMember) return directMember
  const folder = state.folders.find((candidate) => candidate.id === event.sessionId)
  if (folder) {
    const activeMemberId = folder.activeMemberSessionId || toNullable(folder.memberSessionIds[0])
    const activeMember = state.sessions.find((session) => session.id === activeMemberId)
    if (activeMember) return activeMember
  }
  return toNullable(state.sessions.find((session) => session.folderId === event.sessionId))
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

        if (didUpdate) return { ...prev, sessions: sortSessions(sessions) }

        // 向占位会话写入（删空后首次发送/输入）→ 实体化为真实对话，进入侧边栏。
        const placeholder = placeholderSessionRef.current
        if (prev.folders.isEmpty && placeholder && placeholder.session.id === sessionId) return {
            folders: [placeholder.folder],
            sessions: [updater(placeholder.session)],
            activeFolderId: placeholder.folder.id,
          }

        return prev
      })
    }
  )

  const dismissStickyDockItem = useMemoizedFn((itemId: string) => {
    const session = getActiveSession(stateRef.current)
    const workspaceContextId = session.id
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
      trigger: ChatContextCompactionTrigger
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
                  summary: '自动上下文视图已压缩',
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

  const restoreContextView = useMemoizedFn((viewId: string): void => {
    const targetViewId = viewId.trim()
    if (!targetViewId) return

    const session = getActiveSession(stateRef.current)
    const view = session.contextViewStore.views.find((item) => item.id === targetViewId)
    if (!view || session.contextView?.id === view.id) return

    const blocker = getContextViewRestoreBlocker(session, view)
    if (blocker) {
      const workspaceContextId = session.id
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

    const workspaceContextId = session.id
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
    activeSessionId: state.activeFolderId,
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
              saveSessionToDisk(nextSession, { activeSessionId: stateRef.current.activeFolderId })
            }
            return nextSession
          }
          const nextSession: ChatSession = {
            ...applySnapshot(session),
          }
          if (shouldPersistChatSessionToDisk(nextSession)) {
            saveSessionToDisk(nextSession, { activeSessionId: stateRef.current.activeFolderId })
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
    let targetSession = resolveHookTargetMemberSession(stateRef.current, event)
    if (!targetSession) {
      // hook 发往不存在的目标：把调用方给的 id 作为成员(工作区/chat 单元)会话 id 新建一个干净 folder
      // （folder 用生成 id）。执行层按成员 id keyed，因此 send/follow/runtime 都能用同一个 id 寻址。
      const folder = createFolder({ kind: 'chat' })
      const session = createSession({ id: event.sessionId, folderId: folder.id, kind: 'chat' })
      const seededFolder: ChatFolder = {
        ...folder,
        memberSessionIds: [session.id],
        activeMemberSessionId: session.id,
      }
      setState((prev) => ({
        ...prev,
        folders: [seededFolder, ...prev.folders],
        sessions: sortSessions([session, ...prev.sessions]),
        activeFolderId: seededFolder.id,
      }))
      targetSession = session
    }
    // 新模型：一个成员会话即一个 chat 单元，sessionId === workspaceContextId === 成员 id。
    const memberId = targetSession.id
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
    const streamScopeId = getChatStreamScopeId(memberId, memberId)

    prepareSessionStreamStart(memberId, {
      htmlArtifactProtocolEnabled: false,
      workspaceContextId: memberId,
    })
    markSessionStreaming(streamScopeId, true)
    setPendingClientRequest(streamScopeId, requestPayload)
    updateSession(memberId, (session) =>
      applyOptimisticUserMessageToSession(session, userMessage)
    )

    // 外部 hook 可像 UI composer 一样覆盖本次发送的运行参数；省略字段回落上下文默认。
    const config = event.config ?? {}
    const isSystemSpace = targetSession.space === 'system'
    void rendererIpc.chat
      .sendChat({
        sessionId: memberId,
        workspaceContextId: memberId,
        workspaceRoot: event.workspaceRoot?.trim() || targetSession.rootPath || undefined,
        messages: requestPayload,
        locale,
        space: targetSession.space,
        pureChatMode: config.pureChatMode,
        goalMode: isSystemSpace ? false : config.goalMode ?? targetSession.goalMode,
        provider: config.provider || targetSession.selectedProvider || undefined,
        model: config.model?.trim() || targetSession.selectedModel || undefined,
        runProfile: config.runProfile,
        reasoningLevel: config.reasoningLevel,
        promptFeatures: config.promptFeatures,
        orchestratorMode: config.orchestratorMode,
      })
      .catch((error) => {
        const message = AppError.getMessage(error)
        log.error('hook send task failed', { error, sessionId: memberId })
        setPendingClientRequest(streamScopeId, null)
        markSessionStreaming(streamScopeId, false)
        discardSessionStreamState(streamScopeId)
        updateSession(memberId, (session) =>
          applyExecutionFailureToSession(session, message)
        )
      })
  })

  const rewindToMessage = useCallback(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean }
    ): Promise<Nullable<ChatMessage>> => {
      const sessionId = stateRef.current.activeFolderId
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
      const workspaceContextId = session.id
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
            activeSessionId: stateRef.current.activeFolderId,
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
        saveSessionToDisk(nextSessionForDisk, { activeSessionId: stateRef.current.activeFolderId })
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
      // event.sessionId 映射为 folder（dev 对话）；成员是其默认会话。
      const existingFolder = prev.folders.find((folder) => folder.id === event.sessionId)
      const existingSession = prev.sessions.find((session) => session.folderId === event.sessionId)
      const fresh = existingFolder
        ? null
        : createFreshFolder({ id: event.sessionId, createdAt: event.createdAt || timestamp, kind: 'dev' })
      const baseSession = existingSession ?? fresh!.session
      const isStreaming = event.isStreaming ?? baseSession.isStreaming
      const nextSession: ChatSession = {
        ...baseSession,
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
        ...prev.sessions.filter((session) => session.id !== baseSession.id),
      ]
      const folders = existingFolder
        ? prev.folders.map((folder) =>
            folder.id === event.sessionId
              ? { ...folder, title: event.title, updatedAt: timestamp }
              : folder
          )
        : [fresh!.folder, ...prev.folders]

      return {
        ...prev,
        folders,
        sessions: sortSessions(sessions),
        activeFolderId: isFalse(event.activate) ? prev.activeFolderId : event.sessionId,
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
      // 在同 folder 的成员里找匹配 project 工作区的成员会话。
      const targetContext = stateRef.current.sessions.find(
        (member) =>
          member.folderId === session.folderId &&
          member.space === WorkspaceSpaceKind.Project &&
          member.rootPath?.trim() === normalizedRef
      )
      const workspaceContextId = targetContext?.id ?? session.id
      const targetSession = targetContext ?? session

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

  const placeholderSessionRef = useRef<Nullable<{ folder: ChatFolder; session: ChatSession }>>(null)
  // 占位会话：state 删空后没有真实会话，用一个稳定的占位 folder+成员渲染右侧欢迎页（占位界面）。
  // 它不在 state.folders 里（侧边栏因此为空）；用户向它写入（发送/输入）时由 updateSession 实体化。
  // state 非空时清空 ref，下次删空会重新生成一个全新占位（避免复用已实体化的 id）。
  if (state.folders.isEmpty) {
    placeholderSessionRef.current ??= createFreshFolder({ kind: 'chat' })
  } else {
    placeholderSessionRef.current = null
  }
  const currentSession = getActiveSession(state) ?? placeholderSessionRef.current!.session
  // 当前 folder 的全部成员会话（=各工作区）。右侧切换器据此列出系统/项目/浏览器多工作区。
  const activeFolderMembers = useMemo(() => {
    const folder = toNullable(getActiveFolder(state))
    if (!folder) return [currentSession]
    const byId = new Map(state.sessions.map((session) => [session.id, session]))
    const members = folder.memberSessionIds
      .map((memberId) => byId.get(memberId))
      .filter((session): session is typeof currentSession => !!session)
    return members.isEmpty ? [currentSession] : members
  }, [state, currentSession])
  const currentWorkspaceSession = useMemo(
    () =>
      deriveSessionWorkspaceContextView(
        currentSession,
        currentSession.id
      ),
    [currentSession]
  )
  // 成员即工作区：当前工作区 context 就是当前会话本身。
  const currentWorkspaceContext = useMemo(() => toNullable(currentSession), [currentSession])
  const queuedSubmissions = selectQueuedSubmissionsForWorkspaceContext(
    queuedSubmissionsBySession,
    currentSession.id,
    currentSession.id
  )
  const queuedMessages = queuedSubmissions.map((item) => item.message)
  const nextQueuedSubmission = toNullable(queuedSubmissions[0])
  const activeWorkspaceContextStreamScopeId = getChatStreamScopeId(
    currentSession.id,
    currentSession.id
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
    activeWorkspaceContextRootPath: currentWorkspaceSession.rootPath,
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
          session.runtime.contextCompaction.trigger ?? 'auto'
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
              trigger: contextSession.runtime.contextCompaction.trigger ?? 'auto',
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

  const sessionListItems = useStableChatSessionListItems(state.sessions, state.folders)
  const sessionFolderGroups = useMemo(
    () => toSidebarFolderGroups(state.sessions, state.folders),
    [state.sessions, state.folders]
  )
  const currentSessionValue = useMemo<ChatContextCurrentSessionSlice>(
    () => ({
      sessions: state.sessions,
      activeSessionId: state.activeFolderId,
      currentSession: currentWorkspaceSession,
      activeFolderMembers,
      hasConversation: state.folders.length > 0,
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
      activeFolderMembers,
      conversationVersion,
      currentWorkspaceSession,
      queuedMessages,
      state.activeFolderId,
      state.sessions,
    ]
  )
  const actionsValue = useMemo<ChatContextActionSlice>(
    () => ({
      sendMessage,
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
      addWorkspaceToFolder: sessionActions.addWorkspaceToFolder,
      bindActiveSessionProject: sessionActions.bindActiveSessionProject,
      setSessionGoalMode: sessionActions.setSessionGoalMode,
      setSessionPureChatMode: sessionActions.setSessionPureChatMode,
      setSessionModel: sessionActions.setSessionModel,
      setSessionModelSelection: sessionActions.setSessionModelSelection,
      renameSession: sessionActions.renameSession,
      deleteSession: sessionActions.deleteSession,
    }),
    [
      sessionActions.addWorkspaceToFolder,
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
    const activeSessionIsStreaming = sessionListItems.some(
      (session) => session.id === state.activeFolderId && session.isStreaming
    )

    return {
      sessions: sessionListItems,
      folderGroups: sessionFolderGroups,
      activeSessionId: state.activeFolderId,
      activeWorkspaceContextId: currentWorkspaceSession.id,
      isStreaming: activeSessionIsStreaming,
      deletingSessionId: sessionActions.deletingSessionId,
    }
  }, [
    currentWorkspaceSession.id,
    sessionFolderGroups,
    sessionActions.deletingSessionId,
    sessionListItems,
    state.activeFolderId,
  ])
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
