import { useMemo } from 'react'

import type { ChatStreamSnapshot } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  shouldDropLateStreamInput,
  shouldRecoverStreamSnapshot,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { replayAcceptedPendingLogEntries } from '@hooks/chat/runtime/models/chatStreamingPendingReplay'
import {
  getChatStreamConsumer,
  wasChatStreamUserAborted,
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
    replayAcceptedPendingLogEntries({
      consumer,
      finalizePendingStop: typing.finalizePendingStop,
      flushPendingTextDelta: typing.flushPendingTextDelta,
      replayLogEntry: applicator.replayLogEntry.bind(applicator),
      sessionId,
    })
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const sessionId = snapshot.sourceSessionId
    const consumer = getChatStreamConsumer(sessionId)

    if (shouldDropLateStreamInput(consumer)) {
      for (const item of snapshot.items) {
        consumer.acceptAppliedSequence(item.sequence)
      }
      return
    }

    if (shouldRecoverStreamSnapshot(snapshot, wasChatStreamUserAborted(sessionId))) {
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
