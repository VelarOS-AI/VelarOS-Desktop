import { last } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import { abortChatStream } from '@hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { setPendingHtmlArtifactProtocolEnabled } from '@hooks/chat/runtime/models/chatStreamingPendingState'
import {
  chatStreamingStore,
  clearChatStreamDeferredTerminal,
  getChatStreamConsumer,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatMessageRunMarker, ChatSession } from '@hooks/chat/runtime/models/chatTypes'

import { appendTraceEvent, createTraceEvent } from '../../../state/session/chatSessionState'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'
import {
  findLastAssistantMessage,
  getRunMarkerTurnMeta,
} from '../../../state/stream/chatStreamRuntime.shared'
import { findCurrentVisibleTextBlockIndex } from '../../../state/stream/chatStreamTextState'
import { markRunningToolCallsFinishedOnInterrupt } from '../../../state/stream/chatStreamToolState'

import type { ChatStreamingSessionRegistry } from './types'
import type { PrepareSessionStreamStartOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

/**
 * 把残余正文追加到助手消息尾部。**尾部不是助手消息就整段丢弃**：此时这段增量没有归属块，
 * 硬造一条助手消息会在历史里留下无 run 归属的孤儿气泡（比丢一小段未渲染尾巴更坏）。
 */
function appendRemainingTextToAssistantTail(
  session: ChatSession,
  remainingText: string
): ChatSession {
  const lastMessage = last(session.messages)
  if (!lastMessage || lastMessage.role !== 'assistant') return session

  const blocks = [...lastMessage.blocks]
  const textBlockIndex = findCurrentVisibleTextBlockIndex(blocks)
  const currentBlock = textBlockIndex >= 0 ? blocks[textBlockIndex] : null

  if (currentBlock?.type === 'text') {
    blocks[textBlockIndex] = { ...currentBlock, text: currentBlock.text + remainingText }
  } else if (textBlockIndex < 0) {
    blocks.push({ type: 'text', text: remainingText })
  }

  return {
    ...session,
    messages: [...session.messages.slice(0, -1), { ...lastMessage, blocks }],
  }
}

interface UseChatStreamingLifecycleOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  pacer: ChatStreamPacerApi
}

interface ChatStreamingLifecycleApi {
  interruptActiveStream: (summary: string, options?: { sessionId?: LooseOptional<string> }) => void
  discardSessionStreamState: (streamScopeId: string) => void
  prepareSessionStreamStart: (sessionId: string, options?: PrepareSessionStreamStartOptions) => void
  flushAllPendingText: () => void
}

/**
 * 域：一条流的**生命周期边界动作**——开流前清场、用户中断收尾、丢弃状态、退出前排空缓冲。
 * 流中途的事件应用与节奏不在这里（见 ChatStreamEventApplicator / ChatStreamPacer）。
 *
 * ## 中断路径的顺序是硬要求（`interruptActiveStream`，改序会破什么）
 *  1. 先排空节奏队列与正文缓冲 —— 晚于第 3 步做，缓冲会被当作「已停会话的迟到输入」丢弃，
 *     用户看到的回答被截断在最后一次 tick。
 *  2. 再给 html-artifact 协议封口 —— 中断不走 `finalizePendingStop`，漏封则制品块永久卡
 *     「生成中」（内联占位不落、全屏层反复自动拉起）。
 *  3. 最后才写 aborted 终态、标记 consumer 用户中止、清 pending、发 IPC abort。
 *     `markUserAborted` 必须早于 IPC 返回：主进程随后送达的尾包要能被判定为「用户已中止」而丢弃。
 *
 * ## 缺席即无事可做
 * 会话不在流式**且**无活跃 run 时直接返回：中断一个已收尾的会话不应写入任何终态，否则会把
 * 已完成的 run 标记改成 aborted（历史上导致完成态被改写成中止）。
 */
export function useChatStreamingLifecycle({
  registry,
  typing,
  pacer,
}: UseChatStreamingLifecycleOptions): ChatStreamingLifecycleApi {
  const {
    getActiveSessionId,
    clearPendingStreamState,
    markSessionStreaming,
    setPendingClientRequest,
    isSessionStreaming,
    getPendingStreamState,
  } = registry

  const flushPendingTextDelta = typing.flushPendingTextDelta

  const interruptActiveStream = useMemoizedFn(
    (summary: string, options?: { sessionId?: LooseOptional<string> }): void => {
      const streamScopeId = options?.sessionId?.trim() || getActiveSessionId()
      const session = getChatState().sessions.find((entry) => entry.id === streamScopeId)

      if (!isSessionStreaming(streamScopeId) && !(session && isChatSessionBusy(session))) return

      pacer.flushImmediate(streamScopeId)
      flushPendingTextDelta(streamScopeId)
      // 中止时把仍在流式态的 html-artifact 协议就地封口:漏封会让制品块永久卡 isStreaming
      // (内联占位不落、全屏层反复自动拉起),截断的半成品定格为最终内容与正常收流同轨。
      typing.sealHtmlArtifactProtocol(streamScopeId)
      setPendingClientRequest(streamScopeId, null)

      const markAborted = (targetSession: ChatSession): ChatSession => {
        const turnMeta = getRunMarkerTurnMeta(targetSession, 'aborted')
        const lastAssistantMessage = findLastAssistantMessage(targetSession)
        const nextMarkers: ChatMessageRunMarker[] = lastAssistantMessage
          ? [
              ...targetSession.messageRunMarkers.filter(
                (m) => m.messageId !== lastAssistantMessage.id
              ),
              {
                messageId: lastAssistantMessage.id,
                status: 'aborted' as const,
                detail: summary,
                turnCount: turnMeta.turnCount,
                turnKind: turnMeta.turnKind,
                timestamp: Date.now(),
              } satisfies ChatMessageRunMarker,
            ]
          : targetSession.messageRunMarkers

        return markRunningToolCallsFinishedOnInterrupt(
          {
            ...targetSession,
            isStreaming: false,
            updatedAt: Date.now(),
            messageRunMarkers: nextMarkers,
            runtime: {
              ...targetSession.runtime,
              status: 'aborted',
              teamPhase: null,
              activeTurn: null,
              lastError: summary,
              lastRunFinishedAt: Date.now(),
              awaitingConfirmationExecutionId: null,
              awaitingConfirmationMessage: null,
              awaitingConfirmationUserActionCards: [],
              awaitingInputExecutionId: null,
              awaitingInputQuestion: null,
            },
            trace: appendTraceEvent(targetSession.trace, createTraceEvent('aborted', { summary })),
          },
          summary
        )
      }

      updateChatSession(streamScopeId, markAborted)
      getChatStreamConsumer(streamScopeId).markUserAborted()
      markSessionStreaming(streamScopeId, false)
      clearPendingStreamState(streamScopeId)
      // 取消暂缓中的终止事件：不取消的话 grace 定时器会在中断后触发，把已收敛的会话再收一次尾。
      clearChatStreamDeferredTerminal(streamScopeId)
      abortChatStream(streamScopeId)
    }
  )

  const discardSessionStreamState = useMemoizedFn((streamScopeId: string): void => {
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    clearChatStreamDeferredTerminal(streamScopeId)
    setPendingClientRequest(streamScopeId, null)
    getChatStreamConsumer(streamScopeId).resetToIdle()
    markSessionStreaming(streamScopeId, false)
  })

  // 开流前必须清场：残留的 pending 缓冲/暂缓终止事件会被新流当成自己的尾巴收进去。
  const prepareSessionStreamStart = useMemoizedFn(
    (streamScopeId: string, options: PrepareSessionStreamStartOptions = {}): void => {
      // 上一轮可能已经结束执行、屏显仍在追赶；先提交旧正文和done/end再开启新轮。
      pacer.flushImmediate(streamScopeId)
      flushPendingTextDelta(streamScopeId)
      typing.finalizePendingStop(streamScopeId)
      pacer.clearSession(streamScopeId)
      clearPendingStreamState(streamScopeId)
      clearChatStreamDeferredTerminal(streamScopeId)
      setPendingHtmlArtifactProtocolEnabled(
        getPendingStreamState(streamScopeId),
        !!options.htmlArtifactProtocolEnabled
      )
      getChatStreamConsumer(streamScopeId).prepareForStreamStart()
    }
  )

  /**
   * 退出前把仍压在缓冲里的正文落进会话（唯一调用点：`beforeunload` 的同步落盘之前）。
   *
   * **必须经 `updateChatSession` 写回 store**：旧写法直接改 `getChatState().sessions[i]`，
   * 靠紧随其后的同步落盘读到同一个数组「碰巧」生效——那是把 store 的不可变约定当实现细节用，
   * 订阅方（React 订阅与持久化订阅）永远看不到这次写入。落盘取值与订阅通知必须同一条路径。
   */
  const flushAllPendingText = useMemoizedFn((): void => {
    for (const [streamScopeId, pending] of chatStreamingStore.streamSessions) {
      pacer.flushImmediate(streamScopeId)
      const remainingText = pending.pendingTextDelta + (pending.pendingMarkdownBlock?.text ?? '')
      const hasProtocolBuffer =
        pending.htmlArtifactProtocolEnabled && !!pending.htmlArtifactProtocolState.buffer
      if (!remainingText && !hasProtocolBuffer) continue

      updateChatSession(streamScopeId, (session) => {
        if (!pending.htmlArtifactProtocolEnabled)
          return appendRemainingTextToAssistantTail(session, remainingText)

        const withRemainingText = remainingText
          ? applyHtmlArtifactProtocolDeltaToSession(
              session,
              pending.htmlArtifactProtocolState,
              remainingText
            )
          : session
        return finalizeHtmlArtifactProtocolSession(
          withRemainingText,
          pending.htmlArtifactProtocolState
        )
      })

      pending.pendingTextDelta = ''
      pending.pendingMarkdownBlock = null
    }
  })

  return {
    interruptActiveStream,
    discardSessionStreamState,
    prepareSessionStreamStart,
    flushAllPendingText,
  }
}
