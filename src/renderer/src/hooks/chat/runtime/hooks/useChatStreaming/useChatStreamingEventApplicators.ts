import { useMemo } from 'react'

import type { ChatStreamSnapshot } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  shouldDropLateStreamInput,
  shouldRecoverStreamSnapshot,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { replayAcceptedPendingLogEntries } from '@hooks/chat/runtime/models/chatStreamingPendingReplay'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  getChatStreamScopeId,
  listChatStreamScopeIdsForSourceSession,
  readChatStreamSourceSessionIdFromScope,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContextProjection } from '@hooks/chat/state/session/chatSessionState'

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
  const updateStreamScopeSession = useMemoizedFn(
    (streamScopeId: string, updater: (session: ChatSession) => ChatSession): void => {
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
      const streamWorkspaceContextId = registry.getSessionStreamWorkspaceContextId(streamScopeId)
      if (!streamWorkspaceContextId) return

      updateSession(sourceSessionId, (session) =>
        updateSessionWorkspaceContextProjection(session, streamWorkspaceContextId, updater)
      )
    }
  )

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
        onPromptFeaturesEnabled: onPromptFeaturesEnabled
          ? (features, streamScopeId) =>
              onPromptFeaturesEnabled(
                features,
                readChatStreamSourceSessionIdFromScope(streamScopeId),
                registry.getSessionStreamWorkspaceContextId(streamScopeId)
              )
          : undefined,
        onRuntimeModelFallback: onRuntimeModelFallback
          ? (runtimeModel, streamScopeId) =>
              onRuntimeModelFallback(
                runtimeModel,
                readChatStreamSourceSessionIdFromScope(streamScopeId),
                registry.getSessionStreamWorkspaceContextId(streamScopeId)
              )
          : undefined,
        setPendingClientRequest: registry.setPendingClientRequest,
        updateSession: updateStreamScopeSession,
      }),
    [
      locale,
      onPromptFeaturesEnabled,
      onRuntimeModelFallback,
      registry.clearPendingStreamState,
      registry.getPendingClientRequest,
      registry.getPendingStreamState,
      registry.getSessionStreamWorkspaceContextId,
      registry.isSessionStreaming,
      registry.markSessionStreaming,
      registry.setPendingClientRequest,
      typing.finalizePendingStop,
      typing.flushPendingTextDelta,
      updateStreamScopeSession,
    ]
  )

  const replayPendingLog = useMemoizedFn((sessionId: string): void => {
    for (const streamScopeId of listChatStreamScopeIdsForSourceSession(sessionId)) {
      const consumer = getChatStreamConsumer(streamScopeId)
      replayAcceptedPendingLogEntries({
        consumer,
        finalizePendingStop: typing.finalizePendingStop,
        flushPendingTextDelta: typing.flushPendingTextDelta,
        replayLogEntry: applicator.replayLogEntry.bind(applicator),
        sessionId: streamScopeId,
      })
    }
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const streamScopeId = getChatStreamScopeId(
      snapshot.sourceSessionId,
      snapshot.sourceWorkspaceContextId
    )
    if (isNonBlankString(snapshot.sourceWorkspaceContextId)) {
      chatStreamingStore.streamWorkspaceContextIds.set(
        streamScopeId,
        snapshot.sourceWorkspaceContextId.trim()
      )
    }
    const consumer = getChatStreamConsumer(streamScopeId)

    if (shouldDropLateStreamInput(consumer)) {
      for (const item of snapshot.items) {
        consumer.acceptAppliedSequence(item.sequence)
      }
      return
    }

    if (
      shouldRecoverStreamSnapshot(
        snapshot,
        wasChatStreamUserAborted(snapshot.sourceSessionId, snapshot.sourceWorkspaceContextId)
      )
    ) {
      registry.markSessionRecoveredStreaming(streamScopeId)
    }

    for (const item of snapshot.items) {
      if (!registry.acceptStreamSequence(streamScopeId, item.sequence)) {
        continue
      }
      applicator.replayLogEntry(streamScopeId, item)
    }

    typing.flushPendingTextDelta(streamScopeId, true)
    typing.finalizePendingStop(streamScopeId)
  })

  return {
    applicator,
    flushSessionCache: replayPendingLog,
    applyStreamSnapshot,
    handleStreamEvent: applicator.applyLive.bind(applicator),
  }
}
