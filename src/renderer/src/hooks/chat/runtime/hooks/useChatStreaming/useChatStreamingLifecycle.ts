import { useMemoizedFn } from 'ahooks'

import { AppError } from '@velaros-ai/velaros/core/error'

import { abortChatStream } from '@/hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import { isChatSessionBusy } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  getChatState,
  setQueuedChatSubmissionsBySession,
  updateChatSession,
} from '@/hooks/chat/runtime/models/chatStore'
import {
  chatStreamingStore,
  getChatStreamConsumer,
} from '@/hooks/chat/runtime/models/chatStreamingStore'

import { beginChatStop, settleChatStop } from '../../../state/stream/chatStopSettlement.pure'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingLifecycleOptions {
  registry: ChatStreamingSessionRegistry
  pacer: ChatStreamPacerApi
  flushSessionCache: (sessionId: string) => void
}

interface ChatStreamingLifecycleApi {
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
  discardSessionStreamState: (streamScopeId: string) => void
  prepareSessionStreamStart: (sessionId: string) => void
  flushAllPendingEvents: () => void
}

/**
 * 域：一条流的**生命周期边界动作**——开流前清场、用户中断收尾、丢弃状态、退出前排空积压。
 * 流中途的事件应用与节奏不在这里（见 ChatStreamEventApplicator / ChatStreamPacer）。
 *
 * ## 停止请求与确认
 * 先标记 stopping 并保留流和已发生的结果；取消 IPC 等待主执行与后台 worker 收束。
 * 收到回执后才标记终态并清理流。失败会恢复可重试的运行态并显示原因。
 *
 * ## 缺席即无事可做
 * 会话不在流式**且**无活跃 run 时直接返回：中断一个已收尾的会话不应写入任何终态，否则会把
 * 已完成的 run 标记改成 aborted（历史上导致完成态被改写成中止）。
 */
export function useChatStreamingLifecycle({
  registry,
  pacer,
  flushSessionCache,
}: UseChatStreamingLifecycleOptions): ChatStreamingLifecycleApi {
  const { getActiveSessionId, clearPendingStreamState, markSessionStreaming, isSessionStreaming } =
    registry

  const interruptActiveStream = useMemoizedFn(
    async (summary: string, options?: { sessionId?: LooseOptional<string> }): Promise<void> => {
      const streamScopeId = options?.sessionId?.trim() || getActiveSessionId()
      // 积压里可能已有终态，排空以后再判断当前运行是否还需要中止。
      if (chatStreamingStore.streamConsumers.has(streamScopeId)) {
        pacer.flushImmediate(streamScopeId)
        flushSessionCache(streamScopeId)
      }
      const session = getChatState().sessions.find((entry) => entry.id === streamScopeId)
      if (!session || session.runtime.status === 'stopping') return
      if (!isSessionStreaming(streamScopeId) && !isChatSessionBusy(session)) return
      const startedAt = session.runtime.lastRunStartedAt
      updateChatSession(streamScopeId, beginChatStop)
      setQueuedChatSubmissionsBySession((queue) => ({
        ...queue,
        [streamScopeId]: (queue[streamScopeId] ?? []).map((entry) => ({
          ...entry,
          message: { ...entry.message, guidanceStatus: 'paused' },
        })),
      }))
      try {
        const receipt = await abortChatStream(streamScopeId)
        const current = getChatState().sessions.find((entry) => entry.id === streamScopeId)
        if (!current || current.runtime.lastRunStartedAt !== startedAt) return
        pacer.flushImmediate(streamScopeId)
        flushSessionCache(streamScopeId)
        updateChatSession(streamScopeId, (latest) => settleChatStop(latest, receipt, summary))
        if (receipt.aborted) getChatStreamConsumer(streamScopeId).markUserAborted()
        markSessionStreaming(streamScopeId, false)
        clearPendingStreamState(streamScopeId)
      } catch (error) {
        updateChatSession(streamScopeId, (latest) => {
          if (latest.runtime.lastRunStartedAt !== startedAt || latest.runtime.status !== 'stopping')
            return latest
          return {
            ...latest,
            runtime: {
              ...latest.runtime,
              status:
                latest.runtime.lastRunFinishedAt || latest.runtime.pendingStopInterruption
                  ? 'failed'
                  : 'running',
              pendingStopInterruption: undefined,
              lastError: AppError.getMessage(error),
            },
          }
        })
        const latest = getChatState().sessions.find((entry) => entry.id === streamScopeId)
        if (latest?.runtime.lastRunStartedAt === startedAt && latest.runtime.status === 'failed') {
          markSessionStreaming(streamScopeId, false)
          clearPendingStreamState(streamScopeId)
        }
      }
    }
  )

  const discardSessionStreamState = useMemoizedFn((streamScopeId: string): void => {
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    getChatStreamConsumer(streamScopeId).resetToIdle()
    markSessionStreaming(streamScopeId, false)
  })

  // 开流前必须清场：残留的收尾信号会被新流当成自己的尾巴收进去。
  const prepareSessionStreamStart = useMemoizedFn((streamScopeId: string): void => {
    // 上一轮可能已经结束执行、屏显仍在追赶；先提交旧事件和 done/end 再开启新轮。
    pacer.flushImmediate(streamScopeId)
    flushSessionCache(streamScopeId)
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    getChatStreamConsumer(streamScopeId).prepareForStreamStart()
  })

  /** 退出前把起搏器里还没应用的事件落进会话（唯一调用点：`beforeunload` 的同步落盘之前）。 */
  const flushAllPendingEvents = useMemoizedFn((): void => {
    for (const streamScopeId of chatStreamingStore.streamConsumers.keys()) {
      pacer.flushImmediate(streamScopeId)
      flushSessionCache(streamScopeId)
    }
  })

  return {
    interruptActiveStream,
    discardSessionStreamState,
    prepareSessionStreamStart,
    flushAllPendingEvents,
  }
}
