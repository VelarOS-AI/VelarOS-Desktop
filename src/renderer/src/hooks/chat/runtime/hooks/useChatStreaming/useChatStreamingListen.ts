import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
} from '@shared/types'
import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  shouldRecoverStoppedSessionForStreamEvent,
  shouldReleaseLocalInterruptForStreamEvent,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import {
  chatStreamingStore,
  getChatStreamConsumer,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  applicator: ChatStreamEventApplicator
}

export function useChatStreamingListen({
  registry,
  typing,
  applicator,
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

  useStreamListener({
    onDelta: ({ sourceSessionId, text, sequence }: ChatStreamDeltaEnvelope) => {
      const consumer = getChatStreamConsumer(sourceSessionId)
      const activeSessionId = getActiveSessionId()

      if (sourceSessionId !== activeSessionId) {
        if (!consumer.acceptAppliedSequence(sequence)) {
          return
        }
        consumer.enqueuePendingDelta(sequence ?? 0, text)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        consumer.acceptAppliedSequence(sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!consumer.acceptAppliedSequence(sequence)) {
            return
          }

          getPendingStreamState(sourceSessionId).pendingTextDelta += text
          flushPendingTextDelta(sourceSessionId, true)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) {
        return
      }

      getPendingStreamState(sourceSessionId).pendingTextDelta += text
      schedulePendingTextFlush(sourceSessionId)
    },
    onEvent: ({ sourceSessionId, event, sequence }: ChatStreamEventEnvelope) => {
      const consumer = getChatStreamConsumer(sourceSessionId)
      const activeSessionId = getActiveSessionId()

      if (sourceSessionId !== activeSessionId) {
        if (!consumer.acceptAppliedSequence(sequence)) {
          return
        }
        consumer.enqueuePendingEvent(sequence ?? 0, event)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        if (
          consumer.acceptAppliedSequence(sequence) &&
          shouldReleaseLocalInterruptForStreamEvent(event)
        ) {
          s.locallyInterruptedSessionIds.delete(sourceSessionId)
        }
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!consumer.acceptAppliedSequence(sequence)) {
            return
          }

          applicator.applyCached(sourceSessionId, event)
          return
        }

        if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
          if (!consumer.acceptAppliedSequence(sequence)) {
            return
          }

          applicator.applyCached(sourceSessionId, event)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) {
        return
      }

      applicator.applyLive(sourceSessionId, event)
    },
  })
}
