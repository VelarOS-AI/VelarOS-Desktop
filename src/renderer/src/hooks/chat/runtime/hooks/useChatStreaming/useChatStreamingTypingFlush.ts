import { isPresent } from '@velaros-ai/core'
import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@velaros-ai/ui/conversation/markdown/streamingMarkdownFlush.utils'

import { useMemoizedFn } from '@hooks/ahooks'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import {
  chatStreamingStore,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
  updateChatStreamScopeSession,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'
import {
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../../state/stream/chatStreamState'

import type { ChatStreamingSessionRegistry } from './types'

interface UseChatStreamingTypingFlushOptions {
  registry: ChatStreamingSessionRegistry
  onRunCompleted?: (streamScopeId: string, completedSession: ChatSession) => void
}

export interface ChatStreamingTypingFlushApi {
  finalizePendingStop: (streamScopeId: string) => void
  flushPendingTextDelta: (streamScopeId: string) => void
  /** 把一段正文增量应用到 session（htmlArtifact 感知）。供起搏器逐块吐字。 */
  applyTextChunk: (streamScopeId: string, text: string) => void
  /**
   * 中断收尾:把仍处流式态的 html-artifact 协议就地封口(截断内容定格,块退出 streaming)。
   * 中止路径不走 finalizePendingStop,漏封会让制品块永久卡「生成中」占位。
   */
  sealHtmlArtifactProtocol: (streamScopeId: string) => void
  /** 直写正文：追加进 pending 缓冲并立即释放（awaiting 态用；供起搏器按序直写）。 */
  appendPendingText: (streamScopeId: string, text: string) => void
}

/**
 * 域：正文缓冲的**释放**与一条流的**终态收口**（renderer 侧最后一段状态机）。
 *
 * ## 收尾状态机（`finalizePendingStop`；改顺序会破什么）
 * 一次正常结束会到两个独立信号：`state:done`（带 run 结果 payload）与 `end`（IPC 流关闭）。
 * 它们的到达顺序不保证，且中间还可能压着未释放的正文。所以收尾按三道闸推进：
 *  1. **缓冲未空 → 不收尾**：先把 markdown 块缓冲释放成正文（`pendingMarkdownBlock`），
 *     还有残余就直接返回，等下一次调用。跳过这道闸 = 最后一段回答被终态覆盖丢失。
 *  2. **done 与 end 必须齐**：只到一个的一方登记 pending 标记后返回。只凭 `done` 收尾会在
 *     尾包仍在路上时把会话置为已完成；只凭 `end` 收尾则丢掉 run 结果（turn 统计/完成标记）。
 *  3. 收尾时先封 html-artifact 协议，再写终态、停流、清缓冲，最后回调 `onRunCompleted`
 *     （CodeGraph 同步挂在这里，必须拿到**已收敛**的会话；「本轮改动」另在会话从忙变闲时采）。
 *
 * ## 为什么正文只经 `applyTextDeltaToSession` 一个出口
 * 它同时维护 `emittedTextTail`（markdown 块判定所依赖的已吐尾巴）与协议解析状态。绕开它直接
 * 拼消息文本，块判定与协议解析就会与真实已渲染内容错位。
 */
export function useChatStreamingTypingFlush({
  registry,
  onRunCompleted,
}: UseChatStreamingTypingFlushOptions): ChatStreamingTypingFlushApi {
  const s = chatStreamingStore
  const { getPendingStreamState, markSessionStreaming, clearPendingStreamState } = registry

  const applyTextDeltaToSession = useMemoizedFn(
    (streamScopeId: string, pending: PendingStreamSessionState, text: string): void => {
      if (!text) return

      pending.emittedTextTail = appendStreamingMarkdownTextTail(pending.emittedTextTail, text)
      updateChatStreamScopeSession(streamScopeId, (session) =>
        applyHtmlArtifactProtocolDeltaToSession(session, pending.htmlArtifactProtocolState, text)
      )
      getChatStreamProjectionCheckpoint(streamScopeId).consumeText('text', text.length)
      publishChatStreamProjectionCheckpoint(streamScopeId)
    }
  )

  const finalizeHtmlArtifactProtocol = useMemoizedFn(
    (streamScopeId: string, pending: PendingStreamSessionState): void => {
      updateChatStreamScopeSession(streamScopeId, (session) =>
        finalizeHtmlArtifactProtocolSession(session, pending.htmlArtifactProtocolState)
      )
    }
  )

  const finalizePendingStop = useMemoizedFn((streamScopeId: string): void => {
    const pending = s.streamSessions.get(streamScopeId)
    if (!pending) return

    if (pending.pendingMarkdownBlock && (pending.pendingDonePayload || pending.pendingStreamEnd)) {
      applyTextDeltaToSession(streamScopeId, pending, pending.pendingMarkdownBlock.text)
      pending.pendingMarkdownBlock = null
    }

    if (pending.pendingTextDelta || pending.pendingMarkdownBlock) return

    finalizeHtmlArtifactProtocol(streamScopeId, pending)

    const donePayload = pending.pendingDonePayload
    if (donePayload) {
      if (!pending.pendingStreamEnd) return

      pending.pendingDonePayload = null
      pending.pendingStreamEnd = false

      let shouldStopStreaming = false
      let completedSession: Nullable<ChatSession> = null
      updateChatStreamScopeSession(streamScopeId, (session) => {
        const result = applyStreamStateToSession(session, donePayload)
        shouldStopStreaming = !!result.shouldStopStreaming
        completedSession = result.session
        return result.session
      })

      if (shouldStopStreaming) {
        markSessionStreaming(streamScopeId, false)
        clearPendingStreamState(streamScopeId)
        if (completedSession) {
          onRunCompleted?.(streamScopeId, completedSession)
        }
      }
      return
    }

    if (pending.pendingStreamEnd) {
      pending.pendingStreamEnd = false
      let completedSession: Nullable<ChatSession> = null
      updateChatStreamScopeSession(streamScopeId, (session) => {
        completedSession = applyStreamEndToSession(session)
        return completedSession
      })
      markSessionStreaming(streamScopeId, false)
      clearPendingStreamState(streamScopeId)
      if (completedSession) {
        onRunCompleted?.(streamScopeId, completedSession)
      }
    }
  })

  /** 一次性把 pending 文本全部释放到 session（显式终止 / replay / await 的按序收口用）。 */
  const flushPendingTextDelta = useMemoizedFn((streamScopeId: string): void => {
    const pending = getPendingStreamState(streamScopeId)

    if (isPresent(pending.textFlushFrame)) {
      pending.textFlushFrame.cancel()
      pending.textFlushFrame = null
    }

    if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) return

    const result = takeNextStreamingMarkdownFlush({
      pendingText: pending.pendingTextDelta,
      blockBuffer: pending.pendingMarkdownBlock,
      emittedTextTail: pending.emittedTextTail,
      forceRelease: true,
    })

    pending.pendingTextDelta = result.pendingText
    pending.pendingMarkdownBlock = result.blockBuffer
    if (result.emitText) {
      applyTextDeltaToSession(streamScopeId, pending, result.emitText)
    }
  })

  const applyTextChunk = useMemoizedFn((streamScopeId: string, text: string): void => {
    if (!text) return
    const pending = getPendingStreamState(streamScopeId)
    applyTextDeltaToSession(streamScopeId, pending, text)
  })

  const sealHtmlArtifactProtocol = useMemoizedFn((streamScopeId: string): void => {
    const pending = s.streamSessions.get(streamScopeId)
    if (!pending?.htmlArtifactProtocolEnabled) return
    finalizeHtmlArtifactProtocol(streamScopeId, pending)
  })

  const appendPendingText = useMemoizedFn((streamScopeId: string, text: string): void => {
    if (!text) return
    getPendingStreamState(streamScopeId).pendingTextDelta += text
    flushPendingTextDelta(streamScopeId)
  })

  return {
    finalizePendingStop,
    flushPendingTextDelta,
    applyTextChunk,
    appendPendingText,
    sealHtmlArtifactProtocol,
  }
}
