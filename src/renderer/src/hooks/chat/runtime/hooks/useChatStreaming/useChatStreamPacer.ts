import { useEffect, useMemo } from 'react'

import type { ChatStreamEvent } from '@velaros/core/types'

import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import { ChatStreamPacer } from '@hooks/chat/runtime/models/chatStreamPacer'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamPacerOptions {
  applicator: ChatStreamEventApplicator
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
}

export interface ChatStreamPacerApi {
  clearSession: (sessionId: string) => void
  enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => void
  notifyPendingText: (sessionId: string, sequence: number) => void
}

export function useChatStreamPacer({
  applicator,
  registry,
  typing,
}: UseChatStreamPacerOptions): ChatStreamPacerApi {
  const pacer = useMemo(
    () =>
      new ChatStreamPacer({
        timers: chatStreamingStore.timers,
        pendingTextLength: typing.pendingTextLength,
        emitPacedText: typing.emitPacedText,
        flushPendingTextImmediate: (sessionId) => typing.flushPendingTextDelta(sessionId, true),
        applyDeferredLiveEvent: applicator.applyDeferredLive.bind(applicator),
        applyImmediateLiveEvent: applicator.applyLive.bind(applicator),
        applyCachedEvent: applicator.applyCached.bind(applicator),
        isSessionStreaming: registry.isSessionStreaming,
      }),
    [
      applicator,
      registry.isSessionStreaming,
      typing.emitPacedText,
      typing.flushPendingTextDelta,
      typing.pendingTextLength,
    ]
  )

  // 挂载 / 热重载恢复：若有 session 还有未吐文本或待收尾的 done/end，重新驱动起搏器。
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const hasPendingText = !!(pending.pendingTextDelta || pending.pendingMarkdownBlock)
      if (hasPendingText && registry.isSessionStreaming(sessionId)) {
        pacer.notifyPendingText(sessionId, 0)
      } else if (!hasPendingText && (pending.pendingDonePayload || pending.pendingStreamEnd)) {
        typing.finalizePendingStop(sessionId)
      }
    }
  }, [pacer, registry.isSessionStreaming, typing.finalizePendingStop])

  return pacer
}
