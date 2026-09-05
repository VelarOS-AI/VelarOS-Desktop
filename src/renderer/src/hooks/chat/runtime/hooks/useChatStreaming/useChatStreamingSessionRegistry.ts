import type { SerializedMessage } from '@velaros-ai/agent/protocol'
import { isFiniteNumber, isPresent, isString, toNullable } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import { isAwaitingInteractionRunStatus } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import {
  createPendingStreamSessionState,
  setPendingHtmlArtifactProtocolEnabled,
  STREAM_TEXT_TAIL_SEED_LENGTH,
} from '@hooks/chat/runtime/models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  isChatStreamActive,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveSession } from '@hooks/chat/state/session/chatSessionState'
import { createHtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

import type { ChatStreamingSessionRegistry } from './types'

/**
 * 域：流式子系统的**寻址与状态查询登记处**——「这个 scope 现在算不算在流、目标会话是谁、
 * 它的 pending 缓冲在哪」的唯一答案来源。本层只查/只标记，不解释事件、不排节奏。
 *
 * ## 为什么所有查询都现算，不缓存
 * 全部方法都从 `getChatState()` / `chatStreamingStore` **当场**读取：流事件是异步到达的，
 * 任何跨渲染缓存的会话引用都可能已经被切换/删除/回退改写。这也是这些方法必须用
 * `useMemoizedFn`（引用恒定、内部读最新）而不是 `useCallback`+依赖表的原因——它们被塞进
 * 起搏器与应用器的 `useMemo` 依赖表，引用一变就重建整条流式管线。
 *
 * ## 关键不变量（改这些会破什么）
 *  - **scope key 恒等于成员会话 id**（member=session）。曾经存在的 scope↔会话映射层已删；
 *    再引入一层映射就会重演「中断算出错配 scope、流卡在准备中」的历史 bug。
 *  - **`isSessionStreaming` 的权威是 consumer lifecycle**，不是会话上的 `isStreaming` 标记：
 *    后者是渲染态、可能残留；IPC 是否还在推流只有 consumer 知道。
 *  - **pending 缓冲随取随建**（`getPendingStreamState`）：ReAct 续流会在同一 run 内多次建缓冲，
 *    因此 html-artifact 解析开关每次都要从会话 promptFeatures 兜底重派生，不能只信首帧入参。
 */
export function useChatStreamingSessionRegistry(): ChatStreamingSessionRegistry {
  const s = chatStreamingStore

  // 活跃成员会话 id（= folder.activeMemberSessionId），而非 folder id。
  // stream scope 全程按成员会话 id 编址（见发送路径），这里必须返回同一个 id，
  // 否则中断/收尾会算出错配的 scope 而找不到在跑的流，留下卡在「准备中」的孤儿状态。
  const getActiveSessionId = useMemoizedFn((): string => getActiveSession(getChatState()).id)

  const isSessionActive = useMemoizedFn(
    (sessionId: string): boolean => getActiveSession(getChatState())?.id === sessionId
  )

  const getSessionTextTail = useMemoizedFn((streamScopeId: string): string => {
    const messages =
      getChatState().sessions.find((entry) => entry.id === streamScopeId)?.messages ?? []
    const lastAssistantMessage = messages
      .slice()
      .reverse()
      .find((message) => message.role === 'assistant')
    const text = lastAssistantMessage?.blocks
      .map((block) => (block.type === 'text' ? block.text : null))
      .filter((t): t is string => isString(t))
      .join('\n\n')

    if (!text) return ''

    return text.slice(Math.max(0, text.length - STREAM_TEXT_TAIL_SEED_LENGTH))
  })

  // 协议解析开关的权威来源是会话的 html-artifact feature（贯穿整个 run 稳定），
  // 而非 stream-start 的一次性布尔。ReAct 工具调用后的续流会新建 pending、丢失 stream-start
  // 传入的 flag——直接输出 artifact 稳定成功、读 skill(tooling:map)后续流却降级成文本,就是这个
  // 竞态（真机复现）。这里从会话 promptFeatures 兜底派生,保证续流仍解析协议。
  const resolveSessionHtmlArtifactEnabled = useMemoizedFn((streamScopeId: string): boolean => {
    const sourceSessionId = streamScopeId
    const session = getChatState().sessions.find((entry) => entry.id === sourceSessionId)
    return !!session?.promptFeatures?.includes('html-artifact')
  })

  const getPendingStreamState = useMemoizedFn(
    (streamScopeId: string): PendingStreamSessionState => {
      const sessionEnabled = resolveSessionHtmlArtifactEnabled(streamScopeId)
      const existing = s.streamSessions.get(streamScopeId)
      if (existing) {
        existing.pendingMarkdownBlock ??= null
        existing.emittedTextTail ??= getSessionTextTail(streamScopeId)
        existing.htmlArtifactProtocolState ??= createHtmlArtifactProtocolStreamState()
        existing.htmlArtifactProtocolEnabled ??= !!existing.htmlArtifactProtocolState.enabled
        setPendingHtmlArtifactProtocolEnabled(
          existing,
          existing.htmlArtifactProtocolEnabled || sessionEnabled
        )
        return existing
      }

      const next = createPendingStreamSessionState(getSessionTextTail(streamScopeId))
      const restored = getChatState().sessions.find(
        (entry) => entry.id === streamScopeId
      )?.streamRecoveryPendingState
      if (restored) {
        const protocol = restored.htmlArtifactProtocolState as
          typeof next.htmlArtifactProtocolState | undefined
        if (
          protocol &&
          typeof protocol.buffer === 'string' &&
          typeof protocol.enabled === 'boolean'
        ) {
          next.htmlArtifactProtocolState = structuredClone(protocol)
          if (next.htmlArtifactProtocolState.activeAction) {
            const diagnostics: unknown =
              next.htmlArtifactProtocolState.activeAction.emittedDiagnostics
            next.htmlArtifactProtocolState.activeAction.emittedDiagnostics = (
              Array.isArray(diagnostics)
                ? diagnostics
                : diagnostics instanceof Set
                  ? [...diagnostics]
                  : []
            ).filter((value): value is string => typeof value === 'string')
          }
          next.htmlArtifactProtocolEnabled = protocol.enabled
        }
        next.emittedTextTail =
          typeof restored.emittedTextTail === 'string'
            ? restored.emittedTextTail
            : next.emittedTextTail
        next.pendingDonePayload =
          (restored.pendingDonePayload as typeof next.pendingDonePayload) ?? null
        next.pendingStreamEnd = restored.pendingStreamEnd === true
      }
      setPendingHtmlArtifactProtocolEnabled(next, sessionEnabled)
      s.streamSessions.set(streamScopeId, next)
      return next
    }
  )

  const isSessionStreaming = useMemoizedFn((streamScopeId: string): boolean =>
    isChatStreamActive(streamScopeId)
  )

  const isSessionAwaitingInteraction = useMemoizedFn((streamScopeId: string): boolean => {
    const targetSession = getChatState().sessions.find((entry) => entry.id === streamScopeId)
    return !!targetSession && isAwaitingInteractionRunStatus(targetSession.runtime.status)
  })

  const markSessionStreaming = useMemoizedFn((streamScopeId: string, streaming: boolean): void => {
    const consumer = getChatStreamConsumer(streamScopeId)

    if (streaming) {
      consumer.activate()
      return
    }

    consumer.markTerminal('completed')
  })

  const markSessionRecoveredStreaming = useMemoizedFn((streamScopeId: string): void => {
    const consumer = getChatStreamConsumer(streamScopeId)
    if (!consumer.mayRecoverFromDisconnect) return

    markSessionStreaming(streamScopeId, true)
    updateChatSession(streamScopeId, (session): ChatSession => {
      // 已经在流式且 run 未回到 idle 的会话不再重写：断连恢复是补状态，不是重启 run。
      if (session.isStreaming && session.runtime.status !== 'idle') return session

      return {
        ...session,
        isStreaming: true,
        updatedAt: Date.now(),
        runtime: {
          ...session.runtime,
          status: 'running',
          teamPhase: session.runtime.teamPhase ?? 'creating-task',
          lastRunStartedAt: session.runtime.lastRunStartedAt ?? Date.now(),
          lastRunFinishedAt: null,
          lastError: null,
        },
      }
    })
  })

  const acceptStreamSequence = useMemoizedFn(
    (streamScopeId: string, sequence?: number): boolean => {
      if (!isFiniteNumber(sequence)) return true

      return getChatStreamConsumer(streamScopeId).acceptAppliedSequence(sequence)
    }
  )

  const cancelPendingTextFlush = useMemoizedFn((streamScopeId: string): void => {
    const pending = s.streamSessions.get(streamScopeId)
    if (!pending || !isPresent(pending.textFlushFrame)) return

    pending.textFlushFrame.cancel()
    pending.textFlushFrame = null
  })

  const clearPendingStreamState = useMemoizedFn((streamScopeId: string): void => {
    cancelPendingTextFlush(streamScopeId)
    s.streamSessions.delete(streamScopeId)
  })

  const getPendingClientRequest = useMemoizedFn(
    (streamScopeId: string): Nullable<SerializedMessage[]> =>
      toNullable(s.pendingClientRequests.get(streamScopeId))
  )

  const setPendingClientRequest = useMemoizedFn(
    (streamScopeId: string, request: Nullable<SerializedMessage[]>): void => {
      if (request) {
        s.pendingClientRequests.set(streamScopeId, request)
      } else {
        s.pendingClientRequests.delete(streamScopeId)
      }
    }
  )

  // 两个 ref 形状的读写口：`.current` 每次求值都重新解析「当前活跃会话」，因此持有它的
  // 调用方不会读到切换会话前的陈旧作用域（旧实现持快照值，切会话后写错会话）。
  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveSessionId())
    },
    set current(value: boolean) {
      markSessionStreaming(getActiveSessionId(), value)
    },
  }

  const pendingClientRequestRef: { current: Nullable<SerializedMessage[]> } = {
    get current() {
      return getPendingClientRequest(getActiveSessionId())
    },
    set current(value: Nullable<SerializedMessage[]>) {
      setPendingClientRequest(getActiveSessionId(), value)
    },
  }

  return {
    getActiveSessionId,
    isSessionActive,
    getPendingStreamState,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    markSessionStreaming,
    markSessionRecoveredStreaming,
    acceptStreamSequence,
    clearPendingStreamState,
    getPendingClientRequest,
    setPendingClientRequest,
    streamingRef,
    pendingClientRequestRef,
  }
}
