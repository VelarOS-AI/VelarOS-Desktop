/**
 * 上下文压缩状态机：手动/自动压缩、视图恢复，以及「运行结束后补压缩」与「容量超阈值自动 arm」两条副作用。
 * 从 ChatProvider 抽出，使 Provider 退化为装配层。
 */
import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'

import type {
  ChatConfig,
  ChatContextCompactionTrigger,
  ChatSessionContextView,
  StreamContextUsagePressureKind,
} from '@velaros/core/types'
import { ContextUsageCompactionPercent } from '@velaros/core/utils/contextUsage'

import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { buildChatContextUsageSnapshot } from '@utils/chat/chatContextUsage.utils'
import { rendererIpc } from '@/ipc'

import {
  appendTraceEvent,
  createTraceEvent,
  getActiveSession,
  serializeMessages,
} from '../../../state/session/chatSessionState'

import { applyGeneratedContextTitle, resolveLatestRunCompactionBoundary } from './pure'

const log = Log.tag('use-chat-context-compaction')

/** 压缩后将上下文视图的容量估算映射为运行态压力等级。 */
function resolveRuntimeContextUsagePressureKind(
  estimate: ChatSessionContextView['estimatedAfter']
): StreamContextUsagePressureKind {
  if (estimate.tokenPercent < ContextUsageCompactionPercent) return 'none'

  return 'tokens'
}

/** 校验目标视图是否仍与当前会话消息边界对齐，返回阻断原因或 null。 */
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

export interface UseChatContextCompactionParams {
  state: ChatState
  stateRef: MutableRefObject<ChatState>
  chatConfig: ChatConfig
  chatConfigRef: MutableRefObject<ChatConfig>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

export interface UseChatContextCompactionResult {
  requestContextCompaction: () => void
  restoreContextView: (viewId: string) => void
}

/**
 * 上下文压缩关注点的内聚单元：暴露手动压缩与视图恢复动作，并在内部驱动两条
 * 「运行结束补压缩 / 容量阈值自动压缩」的状态机副作用。
 */
export function useChatContextCompaction({
  state,
  stateRef,
  chatConfig,
  chatConfigRef,
  updateSession,
  ensureSessionWorkspacePayloadsHydrated,
}: UseChatContextCompactionParams): UseChatContextCompactionResult {
  // 同步对象，跨副作用复用：记录正在压缩的会话，避免并发重入。
  const compactingSessionIdsRef = useRef(new Set<string>())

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

  // 运行结束后补压缩：把 pending-after-run / auto-armed 的会话在跑完后落实压缩或标记失败。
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

  // 容量阈值自动压缩：超过阈值且空闲则直接压缩，运行中则 arm 待运行结束补压缩。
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

  return { requestContextCompaction, restoreContextView }
}
