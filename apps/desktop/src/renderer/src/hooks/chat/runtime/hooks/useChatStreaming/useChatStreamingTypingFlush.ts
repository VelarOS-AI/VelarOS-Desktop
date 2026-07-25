import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@velaros-ai/conversation-ui/markdown/streamingMarkdownFlush.utils'
import { isPresent } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import {
  chatStreamingStore,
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
  applyTextDeltaToSession: (
    streamScopeId: string,
    pending: PendingStreamSessionState,
    text: string
  ) => void
  finalizePendingStop: (streamScopeId: string) => void
  flushPendingTextDelta: (streamScopeId: string, immediate?: boolean) => void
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

  /** 一次性把 pending 文本全部释放到 session（终止 / replay / await / 起搏器 forceDrain 用）。 */
  const flushPendingTextDelta = useMemoizedFn((streamScopeId: string, _immediate = true): void => {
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
    flushPendingTextDelta(streamScopeId, true)
  })

  return {
    applyTextDeltaToSession,
    finalizePendingStop,
    flushPendingTextDelta,
    applyTextChunk,
    appendPendingText,
    sealHtmlArtifactProtocol,
  }
}
