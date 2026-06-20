import type { ChatStreamDeltaEnvelope, ChatStreamEventEnvelope } from '@velaros/core/types'

import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { getChatStreamConsumer } from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  applicator: ChatStreamEventApplicator
  pacer: ChatStreamPacerApi
}

export function useChatStreamingListen({
  registry,
  typing,
  applicator,
  pacer,
}: UseChatStreamingListenOptions): void {
  const {
    getActiveSessionId,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    getPendingStreamState,
    markSessionRecoveredStreaming,
  } = registry

  const { flushPendingTextDelta } = typing

  useStreamListener({
    onDelta: ({ sourceSessionId, text, sequence }: ChatStreamDeltaEnvelope) => {
      const consumer = getChatStreamConsumer(sourceSessionId)
      const activeSessionId = getActiveSessionId()

      if (sourceSessionId !== activeSessionId) {
        if (!consumer.acceptAppliedSequence(sequence)) return
        consumer.enqueuePendingDelta(sequence ?? 0, text)
        return
      }

      if (shouldDropLateStreamInput(consumer)) {
        consumer.acceptAppliedSequence(sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          getPendingStreamState(sourceSessionId).pendingTextDelta += text
          flushPendingTextDelta(sourceSessionId, true)
          return
        }

        if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
          consumer.acceptAppliedSequence(sequence)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) return

      getPendingStreamState(sourceSessionId).pendingTextDelta += text
      pacer.notifyPendingText(sourceSessionId, sequence ?? 0)
    },
    onEvent: ({ sourceSessionId, event, sequence }: ChatStreamEventEnvelope) => {
      const consumer = getChatStreamConsumer(sourceSessionId)
      const activeSessionId = getActiveSessionId()

      if (sourceSessionId !== activeSessionId) {
        if (!consumer.acceptAppliedSequence(sequence)) return
        consumer.enqueuePendingEvent(sequence ?? 0, event)
        return
      }

      if (shouldDropLateStreamInput(consumer)) {
        consumer.acceptAppliedSequence(sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          applicator.applyCached(sourceSessionId, event)
          return
        }

        if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          applicator.applyCached(sourceSessionId, event)
          return
        }

        if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
          consumer.acceptAppliedSequence(sequence)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) return

      pacer.enqueueLiveEvent(sourceSessionId, sequence ?? 0, event)
    },
  })
}
