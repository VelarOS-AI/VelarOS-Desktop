import type { StreamDonePayload } from '@velaros/ipc/protocol'

import { isFiniteNumber, isTrue, toNullable } from '@velaros-ai/core'

import { useMemoizedFn } from '@/hooks/ahooks'
import { isAwaitingInteractionRunStatus } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@/hooks/chat/runtime/models/chatStore'
import type { PendingStreamSessionState } from '@/hooks/chat/runtime/models/chatStreamingStore'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  isChatStreamActive,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { getActiveSession } from '@/hooks/chat/state/session/chatSessionState'

import type { ChatStreamingSessionRegistry } from './types'

/**
 * 域：流式子系统的**寻址与状态查询登记处**——「这个 scope 现在算不算在流、目标会话是谁、
 * 它的收尾信号记在哪」的唯一答案来源。本层只查/只标记，不解释事件、不排节奏。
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
 *  - **收尾信号随取随建**（`getPendingStreamState`）：重启后先从会话快照里保存的那一份恢复。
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

  const getPendingStreamState = useMemoizedFn(
    (streamScopeId: string): PendingStreamSessionState => {
      const existing = s.streamSessions.get(streamScopeId)
      if (existing) return existing

      const restored = getChatState().sessions.find(
        (entry) => entry.id === streamScopeId
      )?.streamRecoveryPendingState
      const next: PendingStreamSessionState = {
        pendingDonePayload: toNullable(
          restored?.pendingDonePayload as LooseOptional<StreamDonePayload>
        ),
        pendingStreamEnd: isTrue(restored?.pendingStreamEnd),
      }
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

  const clearPendingStreamState = useMemoizedFn((streamScopeId: string): void => {
    s.streamSessions.delete(streamScopeId)
  })

  // ref 形状的读写口：`.current` 每次求值都重新解析「当前活跃会话」，因此持有它的调用方不会
  // 读到切换会话前的陈旧作用域（旧实现持快照值，切会话后写错会话）。
  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveSessionId())
    },
    set current(value: boolean) {
      markSessionStreaming(getActiveSessionId(), value)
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
    streamingRef,
  }
}
