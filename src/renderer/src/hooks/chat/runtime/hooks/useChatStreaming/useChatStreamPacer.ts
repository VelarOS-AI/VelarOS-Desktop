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
  flushImmediate: (sessionId: string) => void
  enqueueText: (sessionId: string, sequence: number, text: string) => void
  enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => void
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
        applyTextChunk: typing.applyTextChunk,
        applyDeferredLiveEvent: applicator.applyDeferredLive.bind(applicator),
        applyImmediateLiveEvent: applicator.applyLive.bind(applicator),
        applyCachedEvent: applicator.applyCached.bind(applicator),
        isSessionStreaming: registry.isSessionStreaming,
      }),
    [applicator, registry.isSessionStreaming, typing.applyTextChunk]
  )

  // 挂载 / 热重载恢复：提交 await/replay 残留的 pending 文本，或为已收尾的 done/end 收口。
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const hasPendingText = !!(pending.pendingTextDelta || pending.pendingMarkdownBlock)
      if (hasPendingText) {
        typing.flushPendingTextDelta(sessionId, true)
      } else if (pending.pendingDonePayload || pending.pendingStreamEnd) {
        typing.finalizePendingStop(sessionId)
      }
    }
  }, [typing.finalizePendingStop, typing.flushPendingTextDelta])

  return pacer
}
