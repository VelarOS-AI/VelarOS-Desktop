import type {
  ChatStreamEvent,
  ChatStreamSnapshot,
} from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  applyCachedChatStreamEvent,
  applyLiveChatStreamEvent,
} from '@hooks/chat/runtime/effects/chatStreamingEventEffects'
import { isTerminalStreamEvent } from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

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

export interface ChatStreamingEventApplicatorsApi {
  applyCachedEvent: (sessionId: string, event: ChatStreamEvent) => void
  flushSessionCache: (sessionId: string) => void
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
  handleStreamEvent: (sessionId: string, event: ChatStreamEvent) => void
}

export function useChatStreamingEventApplicators({
  locale,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
  registry,
  typing,
  updateSession,
}: UseChatStreamingEventApplicatorsParams): ChatStreamingEventApplicatorsApi {
  const s = chatStreamingStore

  const applyCachedEvent = useMemoizedFn((sessionId: string, event: ChatStreamEvent): void => {
    applyCachedChatStreamEvent(sessionId, event, {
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
    })
  })

  const flushSessionCache = useMemoizedFn((sessionId: string): void => {
    const cached = s.sessionEventCache.get(sessionId)
    if (!cached || cached.length === 0) {
      return
    }

    s.sessionEventCache.delete(sessionId)

    for (const item of cached) {
      if (item.kind === 'delta') {
        registry.getPendingStreamState(sessionId).pendingTextDelta += item.text
        continue
      }

      typing.flushPendingTextDelta(sessionId, true)
      applyCachedEvent(sessionId, item.event)
    }

    typing.flushPendingTextDelta(sessionId, true)
    typing.finalizePendingStop(sessionId)
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const sessionId = snapshot.sourceSessionId
    const isLocallyInterrupted = s.locallyInterruptedSessionIds.has(sessionId)

    if (isLocallyInterrupted) {
      for (const item of snapshot.items) {
        registry.acceptStreamSequence(sessionId, item.sequence)
        if (item.kind === 'event' && isTerminalStreamEvent(item.event)) {
          s.locallyInterruptedSessionIds.delete(sessionId)
        }
      }
      return
    }

    const hasTerminalEvent = snapshot.items.some(
      (item) => item.kind === 'event' && isTerminalStreamEvent(item.event)
    )

    if (snapshot.isStreaming && !hasTerminalEvent) {
      registry.markSessionRecoveredStreaming(sessionId)
    }

    for (const item of snapshot.items) {
      if (!registry.acceptStreamSequence(sessionId, item.sequence)) {
        continue
      }

      if (item.kind === 'delta') {
        registry.getPendingStreamState(sessionId).pendingTextDelta += item.text
        continue
      }

      typing.flushPendingTextDelta(sessionId, true)
      applyCachedEvent(sessionId, item.event)
    }

    typing.flushPendingTextDelta(sessionId, true)
    typing.finalizePendingStop(sessionId)
  })

  const handleStreamEvent = useMemoizedFn((sessionId: string, event: ChatStreamEvent): void => {
    applyLiveChatStreamEvent(sessionId, event, {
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
    })
  })

  return {
    applyCachedEvent,
    flushSessionCache,
    applyStreamSnapshot,
    handleStreamEvent,
  }
}
