import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
} from '@shared/types'
import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  shouldRecoverStoppedSessionForStreamEvent,
  shouldReleaseLocalInterruptForStreamEvent,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import type { PendingSessionEvent } from '@hooks/chat/runtime/models/chatStreamingStore'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingEventApplicatorsApi } from './useChatStreamingEventApplicators'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  applicators: ChatStreamingEventApplicatorsApi
}

export function useChatStreamingListen({
  registry,
  typing,
  applicators,
}: UseChatStreamingListenOptions): void {
  const s = chatStreamingStore
  const {
    getActiveSessionId,
    acceptStreamSequence,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    getPendingStreamState,
    markSessionRecoveredStreaming,
  } = registry

  const { flushPendingTextDelta, schedulePendingTextFlush } = typing
  const { applyCachedEvent, handleStreamEvent } = applicators

  useStreamListener({
    onDelta: ({ sourceSessionId, text, sequence }: ChatStreamDeltaEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'delta', text } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        acceptStreamSequence(sourceSessionId, sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!acceptStreamSequence(sourceSessionId, sequence)) {
            return
          }

          getPendingStreamState(sourceSessionId).pendingTextDelta += text
          flushPendingTextDelta(sourceSessionId, true)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      getPendingStreamState(sourceSessionId).pendingTextDelta += text
      schedulePendingTextFlush(sourceSessionId)
    },
    onEvent: ({ sourceSessionId, event, sequence }: ChatStreamEventEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'event', event } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        if (
          acceptStreamSequence(sourceSessionId, sequence) &&
          shouldReleaseLocalInterruptForStreamEvent(event)
        ) {
          s.locallyInterruptedSessionIds.delete(sourceSessionId)
        }
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!acceptStreamSequence(sourceSessionId, sequence)) {
            return
          }

          applyCachedEvent(sourceSessionId, event)
          return
        }

        if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
          if (!acceptStreamSequence(sourceSessionId, sequence)) {
            return
          }

          applyCachedEvent(sourceSessionId, event)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      handleStreamEvent(sourceSessionId, event)
    },
  })
}
