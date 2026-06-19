import { useEffect } from 'react'

import { useMemoizedFn } from '@hooks/ahooks'
import { STREAM_TYPING_INTERVAL_MS } from '@hooks/chat/runtime/models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@utils/markdown/streamingMarkdownFlush.utils'

import {
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../../state/stream/chatStreamState'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'

import type { ChatStreamingSessionRegistry } from './types'

const log = Log.tag('chat-streaming-typing-flush')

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
  hasPendingText: (sessionId: string) => boolean
  schedulePendingTextFlush: (sessionId: string) => void
}

export function useChatStreamingTypingFlush({
  registry,
  updateSession,
  onRunCompleted,
}: UseChatStreamingTypingFlushOptions): ChatStreamingTypingFlushApi {
  const s = chatStreamingStore
  const { getPendingStreamState, markSessionStreaming, clearPendingStreamState } = registry

  const scheduleTextFlushFrame = useMemoizedFn(
    (sessionId: string, pending: PendingStreamSessionState, callback: () => void): void => {
      const label = `stream.typing.flush:${sessionId}`
      try {
        pending.textFlushFrame = s.timers.nextFrame(callback, { label })
      } catch (error) {
        log.warn('stream typing flush nextFrame failed, falling back to timer', {
          sessionId,
          label,
          error,
        })
        pending.textFlushFrame = s.timers.after(STREAM_TYPING_INTERVAL_MS, callback, { label })
      }
    }
  )

  const applyTextDeltaToSession = useMemoizedFn(
    (sessionId: string, pending: PendingStreamSessionState, text: string): void => {
      if (!text) return

      pending.emittedTextTail = appendStreamingMarkdownTextTail(pending.emittedTextTail, text)
      updateSession(sessionId, (session) =>
        applyHtmlArtifactProtocolDeltaToSession(
          session,
          pending.htmlArtifactProtocolState,
          text
        )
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

  const flushPendingTextDelta = useMemoizedFn((sessionId: string, immediate = false): void => {
    const pending = getPendingStreamState(sessionId)

    if (isPresent(pending.textFlushFrame)) {
      pending.textFlushFrame.cancel()
      pending.textFlushFrame = null
    }

    if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) return

    if (immediate) {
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
      return
    }

    const doFlush = (): void => {
      if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) {
        pending.textFlushFrame = null
        finalizePendingStop(sessionId)
        return
      }

      const result = takeNextStreamingMarkdownFlush({
        pendingText: pending.pendingTextDelta,
        blockBuffer: pending.pendingMarkdownBlock,
        emittedTextTail: pending.emittedTextTail,
      })

      pending.pendingTextDelta = result.pendingText
      pending.pendingMarkdownBlock = result.blockBuffer

      if (result.emitText) {
        applyTextDeltaToSession(sessionId, pending, result.emitText)
      }

      if (pending.pendingTextDelta) {
        scheduleTextFlushFrame(sessionId, pending, doFlush)
      } else {
        pending.textFlushFrame = null
        finalizePendingStop(sessionId)
      }
    }

    scheduleTextFlushFrame(sessionId, pending, doFlush)
  })

  const hasPendingText = useMemoizedFn((sessionId: string): boolean => {
    const pending = s.streamSessions.get(sessionId)
    return !!(pending?.pendingTextDelta || pending?.pendingMarkdownBlock)
  })

  const schedulePendingTextFlush = useMemoizedFn((sessionId: string): void => {
    const pending = getPendingStreamState(sessionId)
    if (isPresent(pending.textFlushFrame)) return

    scheduleTextFlushFrame(sessionId, pending, () => {
      pending.textFlushFrame = null
      flushPendingTextDelta(sessionId)
    })
  })

  const { isSessionStreaming } = registry

  useEffect(() => {
    for (const [sessionId, pending] of s.streamSessions) {
      if (
        pending.pendingTextDelta &&
        !isPresent(pending.textFlushFrame) &&
        isSessionStreaming(sessionId)
      ) {
        schedulePendingTextFlush(sessionId)
      } else if (
        !pending.pendingTextDelta &&
        (pending.pendingDonePayload || pending.pendingStreamEnd)
      ) {
        finalizePendingStop(sessionId)
      }
    }

    return () => {
      for (const pending of s.streamSessions.values()) {
        if (isPresent(pending.textFlushFrame)) {
          pending.textFlushFrame.cancel()
          pending.textFlushFrame = null
        }
      }
    }
    // Mirrors prior hook: reschedule when updater identity changes (store is external).
  }, [finalizePendingStop, schedulePendingTextFlush, updateSession])

  return {
    applyTextDeltaToSession,
    finalizePendingStop,
    flushPendingTextDelta,
    hasPendingText,
    schedulePendingTextFlush,
  }
}
