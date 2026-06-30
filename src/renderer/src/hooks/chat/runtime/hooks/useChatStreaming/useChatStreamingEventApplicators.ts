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
  getChatStreamScopeId,
  readChatStreamSourceSessionIdFromScope,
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
  const updateStreamScopeSession = useMemoizedFn(
    (streamScopeId: string, updater: (session: ChatSession) => ChatSession): void => {
      // member=session：scope key 就是成员会话 id，直接对该会话写流更新。
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
      updateSession(sourceSessionId, updater)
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
