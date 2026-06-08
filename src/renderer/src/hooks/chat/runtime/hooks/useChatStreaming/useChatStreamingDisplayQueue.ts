import { useMemo } from 'react'

import { ChatStreamDisplayQueue } from '@hooks/chat/runtime/models/chatStreamDisplayQueue'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingDisplayQueueOptions {
  applicator: ChatStreamEventApplicator
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
}

export interface ChatStreamingDisplayQueueApi {
  clearSession: (sessionId: string) => void
  enqueueLiveEvent: (
    sessionId: string,
    event: Parameters<ChatStreamEventApplicator['applyLive']>[1]
  ) => void
}

export function useChatStreamingDisplayQueue({
  applicator,
  registry,
  typing,
}: UseChatStreamingDisplayQueueOptions): ChatStreamingDisplayQueueApi {
  return useMemo(
    () =>
      new ChatStreamDisplayQueue({
        timers: chatStreamingStore.timers,
        hasPendingText: typing.hasPendingText,
        schedulePendingTextFlush: typing.schedulePendingTextFlush,
        flushPendingTextDelta: typing.flushPendingTextDelta,
        applyDeferredLiveEvent: applicator.applyDeferredLive.bind(applicator),
        applyImmediateLiveEvent: applicator.applyLive.bind(applicator),
        applyCachedEvent: applicator.applyCached.bind(applicator),
        isSessionStreaming: registry.isSessionStreaming,
      }),
    [
      applicator,
      registry.isSessionStreaming,
      typing.flushPendingTextDelta,
      typing.hasPendingText,
      typing.schedulePendingTextFlush,
    ]
  )
}
