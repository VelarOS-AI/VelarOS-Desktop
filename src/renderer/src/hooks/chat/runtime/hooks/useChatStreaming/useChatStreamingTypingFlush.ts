import { useMemoizedFn } from '@hooks/ahooks'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@utils/markdown/streamingMarkdownFlush.utils'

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
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  onRunCompleted?: (sessionId: string, completedSession: ChatSession) => void
}

export interface ChatStreamingTypingFlushApi {
  applyTextDeltaToSession: (
    sessionId: string,
    pending: PendingStreamSessionState,
    text: string
  ) => void
  finalizePendingStop: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string, immediate?: boolean) => void
  /** 当前 pending 文本（含 markdown buffer）的字符数。供起搏器估算积压。 */
  pendingTextLength: (sessionId: string) => number
  /** 吐出至多 maxChars 个 pending 文本字符并应用到 session，返回剩余字符数。供起搏器逐 tick 控速。 */
  emitPacedText: (sessionId: string, maxChars: number) => number
}

export function useChatStreamingTypingFlush({
  registry,
  updateSession,
  onRunCompleted,
}: UseChatStreamingTypingFlushOptions): ChatStreamingTypingFlushApi {
  const s = chatStreamingStore
  const { getPendingStreamState, markSessionStreaming, clearPendingStreamState } = registry

  const applyTextDeltaToSession = useMemoizedFn(
    (sessionId: string, pending: PendingStreamSessionState, text: string): void => {
      if (!text) return

      pending.emittedTextTail = appendStreamingMarkdownTextTail(pending.emittedTextTail, text)
      updateSession(sessionId, (session) =>
        applyHtmlArtifactProtocolDeltaToSession(session, pending.htmlArtifactProtocolState, text)
      )
    }
  )

  const finalizeHtmlArtifactProtocol = useMemoizedFn(
    (sessionId: string, pending: PendingStreamSessionState): void => {
      updateSession(sessionId, (session) =>
        finalizeHtmlArtifactProtocolSession(session, pending.htmlArtifactProtocolState)
      )
    }
  )

  const finalizePendingStop = useMemoizedFn((sessionId: string): void => {
    const pending = s.streamSessions.get(sessionId)
    if (!pending) return

    if (pending.pendingMarkdownBlock && (pending.pendingDonePayload || pending.pendingStreamEnd)) {
      applyTextDeltaToSession(sessionId, pending, pending.pendingMarkdownBlock.text)
      pending.pendingMarkdownBlock = null
    }

    if (pending.pendingTextDelta || pending.pendingMarkdownBlock) return

    finalizeHtmlArtifactProtocol(sessionId, pending)

    const donePayload = pending.pendingDonePayload
    if (donePayload) {
      pending.pendingDonePayload = null

      let shouldStopStreaming = false
      let completedSession: Nullable<ChatSession> = null
      updateSession(sessionId, (session) => {
        const result = applyStreamStateToSession(session, donePayload)
        shouldStopStreaming = !!result.shouldStopStreaming
        completedSession = result.session
        return result.session
      })

      if (shouldStopStreaming) {
        markSessionStreaming(sessionId, false)
        clearPendingStreamState(sessionId)
        if (completedSession) {
          onRunCompleted?.(sessionId, completedSession)
        }
      }
      return
    }

    if (pending.pendingStreamEnd) {
      pending.pendingStreamEnd = false
      let completedSession: Nullable<ChatSession> = null
      updateSession(sessionId, (session) => {
        completedSession = applyStreamEndToSession(session)
        return completedSession
      })
      markSessionStreaming(sessionId, false)
      clearPendingStreamState(sessionId)
      if (completedSession) {
        onRunCompleted?.(sessionId, completedSession)
      }
    }
  })

  /** 一次性把 pending 文本全部释放到 session（终止 / replay / await / 起搏器 forceDrain 用）。 */
  const flushPendingTextDelta = useMemoizedFn((sessionId: string, _immediate = true): void => {
    const pending = getPendingStreamState(sessionId)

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
      applyTextDeltaToSession(sessionId, pending, result.emitText)
    }
  })

  const pendingTextLength = useMemoizedFn((sessionId: string): number => {
    const pending = s.streamSessions.get(sessionId)
    if (!pending) return 0

    return (pending.pendingMarkdownBlock?.text.length ?? 0) + pending.pendingTextDelta.length
  })

  const emitPacedText = useMemoizedFn((sessionId: string, maxChars: number): number => {
    const pending = getPendingStreamState(sessionId)
    const source = (pending.pendingMarkdownBlock?.text ?? '') + pending.pendingTextDelta
    if (!source) return 0

    const emit = source.slice(0, Math.max(1, maxChars))
    pending.pendingMarkdownBlock = null
    pending.pendingTextDelta = source.slice(emit.length)
    if (emit) applyTextDeltaToSession(sessionId, pending, emit)

    if (!pending.pendingTextDelta) finalizePendingStop(sessionId)

    return pending.pendingTextDelta.length
  })

  return {
    applyTextDeltaToSession,
    finalizePendingStop,
    flushPendingTextDelta,
    pendingTextLength,
    emitPacedText,
  }
}
