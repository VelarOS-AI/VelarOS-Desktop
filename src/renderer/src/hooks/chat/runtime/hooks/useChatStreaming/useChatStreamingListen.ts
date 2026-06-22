import type { ChatStreamDeltaEnvelope, ChatStreamEventEnvelope } from '@velaros/core/types'

import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import {
  getChatStreamConsumer,
  getChatStreamScopeId,
  rememberChatStreamWorkspaceContext,
} from '@hooks/chat/runtime/models/chatStreamingStore'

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
    onDelta: ({
      sourceSessionId,
      sourceWorkspaceContextId,
      text,
      sequence,
    }: ChatStreamDeltaEnvelope) => {
      const streamScopeId = getChatStreamScopeId(sourceSessionId, sourceWorkspaceContextId)
      rememberChatStreamWorkspaceContext(streamScopeId, sourceWorkspaceContextId)
      const consumer = getChatStreamConsumer(streamScopeId)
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

      if (!isSessionStreaming(streamScopeId)) {
        if (isSessionAwaitingInteraction(streamScopeId)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          getPendingStreamState(streamScopeId).pendingTextDelta += text
          flushPendingTextDelta(streamScopeId, true)
          return
        }

        if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
          consumer.acceptAppliedSequence(sequence)
          return
        }

        markSessionRecoveredStreaming(streamScopeId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) return

      pacer.enqueueText(streamScopeId, sequence ?? 0, text)
    },
    onEvent: ({
      sourceSessionId,
      sourceWorkspaceContextId,
      event,
      sequence,
    }: ChatStreamEventEnvelope) => {
      const streamScopeId = getChatStreamScopeId(sourceSessionId, sourceWorkspaceContextId)
      rememberChatStreamWorkspaceContext(streamScopeId, sourceWorkspaceContextId)
      const consumer = getChatStreamConsumer(streamScopeId)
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

      if (!isSessionStreaming(streamScopeId)) {
        if (isSessionAwaitingInteraction(streamScopeId)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          applicator.applyCached(streamScopeId, event)
          return
        }

        if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
          if (!consumer.acceptAppliedSequence(sequence)) return

          applicator.applyCached(streamScopeId, event)
          return
        }

        if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
          consumer.acceptAppliedSequence(sequence)
          return
        }

        markSessionRecoveredStreaming(streamScopeId)
      }

      if (!consumer.acceptAppliedSequence(sequence)) return

      pacer.enqueueLiveEvent(streamScopeId, sequence ?? 0, event)
    },
  })
}
