import { useMemo } from 'react'

import type { ChatStreamSnapshot } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  shouldRecoverStreamSnapshot,
  shouldReleaseLocalInterruptForStreamEvent,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import {
  chatStreamingStore,
  getChatStreamConsumer,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

import { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry, UseChatStreamingOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingEventApplicatorsParams
  extends Pick<
    UseChatStreamingOptions,
    'locale' | 'onRuntimeModelFallback' | 'onPromptFeaturesEnabled'
  > {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export function useChatStreamingEventApplicators({
  locale,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
  registry,
  typing,
  updateSession,
}: UseChatStreamingEventApplicatorsParams) {
  const s = chatStreamingStore

  const applicator = useMemo(
    () =>
      new ChatStreamEventApplicator({
        clearPendingStreamState: registry.clearPendingStreamState,
        finalizePendingStop: typing.finalizePendingStop,
        flushPendingTextDelta: typing.flushPendingTextDelta,
        getPendingClientRequest: registry.getPendingClientRequest,
        getPendingStreamState: registry.getPendingStreamState,
        isSessionStreaming: registry.isSessionStreaming,
        locale,
        markSessionStreaming: registry.markSessionStreaming,
        onPromptFeaturesEnabled,
        onRuntimeModelFallback,
        setPendingClientRequest: registry.setPendingClientRequest,
        updateSession,
      }),
    [
      locale,
      onPromptFeaturesEnabled,
      onRuntimeModelFallback,
      registry.clearPendingStreamState,
      registry.getPendingClientRequest,
      registry.getPendingStreamState,
      registry.isSessionStreaming,
      registry.markSessionStreaming,
      registry.setPendingClientRequest,
      typing.finalizePendingStop,
      typing.flushPendingTextDelta,
      updateSession,
    ]
  )

  const replayPendingLog = useMemoizedFn((sessionId: string): void => {
    const consumer = getChatStreamConsumer(sessionId)
    for (const entry of consumer.drainPending()) {
      if (!registry.acceptStreamSequence(sessionId, entry.sequence)) {
        continue
      }
      applicator.replayLogEntry(sessionId, entry)
    }
    typing.flushPendingTextDelta(sessionId, true)
    typing.finalizePendingStop(sessionId)
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const sessionId = snapshot.sourceSessionId
    const isLocallyInterrupted = s.locallyInterruptedSessionIds.has(sessionId)

    if (isLocallyInterrupted) {
      for (const item of snapshot.items) {
        getChatStreamConsumer(sessionId).acceptAppliedSequence(item.sequence)
        if (item.kind === 'event' && shouldReleaseLocalInterruptForStreamEvent(item.event)) {
          s.locallyInterruptedSessionIds.delete(sessionId)
        }
      }
      return
    }

    if (shouldRecoverStreamSnapshot(snapshot, false)) {
      registry.markSessionRecoveredStreaming(sessionId)
    }

    for (const item of snapshot.items) {
      if (!registry.acceptStreamSequence(sessionId, item.sequence)) {
        continue
      }
      applicator.replayLogEntry(sessionId, item)
    }

    typing.flushPendingTextDelta(sessionId, true)
    typing.finalizePendingStop(sessionId)
  })

  return {
    applicator,
    flushSessionCache: replayPendingLog,
    applyStreamSnapshot,
    handleStreamEvent: applicator.applyLive.bind(applicator),
  }
}
