import { useMemo } from 'react'
import type { ChatStreamSnapshot } from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  shouldDropLateStreamInput,
  shouldRecoverStreamSnapshot,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { replayAcceptedPendingLogEntries } from '@hooks/chat/runtime/models/chatStreamingPendingReplay'
import {
  getChatStreamConsumer,
  getChatStreamScopeId,
  readChatStreamSourceSessionIdFromScope,
  updateChatStreamScopeSession,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry, UseChatStreamingOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingEventApplicatorsParams
  extends Pick<
    UseChatStreamingOptions,
    | 'locale'
    | 'onRuntimeModelFallback'
    | 'onPromptFeaturesEnabled'
    | 'onPromptFeaturesDisabled'
  > {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
}

export function useChatStreamingEventApplicators({
  locale,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
  onPromptFeaturesDisabled,
  registry,
  typing,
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
        onPromptFeaturesEnabled: onPromptFeaturesEnabled
          ? (features, streamScopeId) =>
              onPromptFeaturesEnabled(
                features,
                readChatStreamSourceSessionIdFromScope(streamScopeId)
              )
          : undefined,
        onPromptFeaturesDisabled: onPromptFeaturesDisabled
          ? (features, streamScopeId) =>
              onPromptFeaturesDisabled(
                features,
                readChatStreamSourceSessionIdFromScope(streamScopeId)
              )
          : undefined,
        onRuntimeModelFallback: onRuntimeModelFallback
          ? (runtimeModel, streamScopeId) =>
              onRuntimeModelFallback(
                runtimeModel,
                readChatStreamSourceSessionIdFromScope(streamScopeId)
              )
          : undefined,
        setPendingClientRequest: registry.setPendingClientRequest,
        updateSession: updateChatStreamScopeSession,
      }),
    [
      locale,
      onPromptFeaturesEnabled,
      onPromptFeaturesDisabled,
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
    ]
  )

  const replayPendingLog = useMemoizedFn((sessionId: string): void => {
    // member=session：每个会话只有一个 scope（= sessionId）。
    const streamScopeId = getChatStreamScopeId(sessionId)
    const consumer = getChatStreamConsumer(streamScopeId)
    replayAcceptedPendingLogEntries({
      consumer,
      finalizePendingStop: typing.finalizePendingStop,
      flushPendingTextDelta: typing.flushPendingTextDelta,
      replayLogEntry: applicator.replayLogEntry.bind(applicator),
      sessionId: streamScopeId,
    })
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const streamScopeId = getChatStreamScopeId(snapshot.sourceSessionId)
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
        wasChatStreamUserAborted(snapshot.sourceSessionId)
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
