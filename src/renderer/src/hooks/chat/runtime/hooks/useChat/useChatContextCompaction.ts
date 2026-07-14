/**
 * 上下文压缩控制器（从 useChat Provider 拆出）：
 *  - compactSessionContext：手动/自动压缩执行主流程；
 *  - restoreContextView：Context OS 视图恢复（含边界校验）；
 *  - 两个看门 effect：运行结束触发 pending 压缩、用量超阈值自动布防。
 *
 * 状态读写全部走 chatStore（getChatState/updateChatSession），不依赖 Provider 透传。
 */
import { useEffect, useRef } from 'react'

import type {
  ChatContextCompactionTrigger,
  ChatSessionContextView,
  StreamContextUsagePressureKind,
} from '@velaros/core/types'
import { ContextUsageCompactionPercent } from '@velaros/core/utils/contextUsage'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  getChatState,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { buildChatContextUsageSnapshot } from '@utils/chat/chatContextUsage.utils'
import { rendererIpc } from '@/ipc'

import {
  appendTraceEvent,
  createTraceEvent,
  getActiveSession,
  serializeMessages,
} from '../../../state/session/chatSessionState'

import { appendHandoffRunwaySample } from './handoffSuggestion.pure'
import { applyGeneratedContextTitle, resolveLatestRunCompactionBoundary } from './pure'

const log = Log.tag('use-chat-context-compaction')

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

interface UseChatContextCompactionOptions {
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

export interface ChatContextCompactionController {
  compactSessionContext: (
    sessionId: string,
    trigger: ChatContextCompactionTrigger
  ) => Promise<void>
  restoreContextView: (viewId: string) => void
}

export function useChatContextCompaction({
  ensureSessionWorkspacePayloadsHydrated,
}: UseChatContextCompactionOptions): ChatContextCompactionController {
  const { config: chatConfig } = useChatConfig()
  const chatConfigRef = useLatest(chatConfig)
  const compactingScopeIdsRef = useRef(new Set<string>())
  const sessions = useChatStore((state) => state.chat.sessions)

  const compactSessionContext = useMemoizedFn(
    async (sessionId: string, trigger: ChatContextCompactionTrigger): Promise<void> => {
      const scopeId = getChatStreamScopeId(sessionId)
      if (compactingScopeIdsRef.current.has(scopeId)) return

      compactingScopeIdsRef.current.add(scopeId)
      const now = Date.now()
      updateChatSession(sessionId, (contextSession) => ({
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

      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)
        const session = toNullable(
          getChatState().sessions.find((entry) => entry.id === sessionId)
        )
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
        updateChatSession(sessionId, (current) => {
          const previousHandoff = current.runtime.handoffSuggestion
          const nextHandoff: ChatSession['runtime']['handoffSuggestion'] = {
            ...previousHandoff,
            compactionGenerations: previousHandoff.compactionGenerations + 1,
            runwaySamples: appendHandoffRunwaySample(
              previousHandoff.runwaySamples,
              previousHandoff.lastCompactionSourceCount,
              view.sourceMessageCount
            ),
            lastCompactionSourceCount: view.sourceMessageCount,
            lastCompactionAfterPercent: isNumber(view.estimatedAfter?.percent)
              ? view.estimatedAfter.percent
              : previousHandoff.lastCompactionAfterPercent,
            updatedAt: finishedAt,
          }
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
              handoffSuggestion: nextHandoff,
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
      } catch (error) {
        const message = AppError.getMessage(error)
        log.debug('上下文压缩失败，已写入会话运行态', {
          sessionId,
          trigger,
          error: message,
        })
        updateChatSession(sessionId, (contextSession) => ({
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
      } finally {
        compactingScopeIdsRef.current.delete(scopeId)
      }
    }
  )

  const restoreContextView = useMemoizedFn((viewId: string): void => {
    const targetViewId = viewId.trim()
    if (!targetViewId) return

    const session = getActiveSession(getChatState())
    const view = session.contextViewStore.views.find((item) => item.id === targetViewId)
    if (!view || session.contextView?.id === view.id) return

    const blocker = getContextViewRestoreBlocker(session, view)
    if (blocker) {
      updateChatSession(session.id, (contextSession) => ({
        ...contextSession,
        trace: appendTraceEvent(
          contextSession.trace,
          createTraceEvent('context-compaction', {
            summary: `Context OS 视图恢复失败：${blocker}`,
          })
        ),
      }))
      return
    }

    updateChatSession(session.id, (contextSession) => ({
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
  })

  // 运行结束看门：pending/auto-armed 的压缩在 run 完成后触发；非正常完成则标记失败。
  useEffect(() => {
    for (const session of sessions) {
      if (
        (session.runtime.contextCompaction.status !== 'pending-after-run' &&
          session.runtime.contextCompaction.status !== 'auto-armed') ||
        isChatSessionBusy(session)
      ) {
        continue
      }

      if (session.runtime.status === 'completed') {
        void compactSessionContext(
          session.id,
          session.runtime.contextCompaction.trigger ?? 'auto'
        )
        continue
      }

      updateChatSession(session.id, (contextSession) => ({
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
    }
  }, [compactSessionContext, sessions])

  // 用量看门：超过压缩阈值时，空闲会话立即压缩，运行中会话布防 auto-armed 等待运行结束。
  useEffect(() => {
    for (const session of sessions) {
      const compactionStatus = session.runtime.contextCompaction.status
      if (
        compactionStatus === 'pending-after-run' ||
        compactionStatus === 'auto-armed' ||
        compactionStatus === 'compacting' ||
        compactionStatus === 'failed' ||
        compactingScopeIdsRef.current.has(getChatStreamScopeId(session.id))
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

      if (isChatSessionBusy(session)) {
        updateChatSession(session.id, (contextSession) => ({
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
        continue
      }

      void compactSessionContext(session.id, 'auto')
    }
  }, [chatConfig.model, chatConfig.systemPromptAppend, compactSessionContext, sessions])

  return { compactSessionContext, restoreContextView }
}
