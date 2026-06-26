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
  listChatStreamScopeIdsForSourceSession,
  readChatStreamSourceSessionIdFromScope,
  readChatStreamWorkspaceContextIdFromScope,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContext } from '@hooks/chat/state/session/chatSessionState'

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
      const scopeWorkspaceContextId = readChatStreamWorkspaceContextIdFromScope(streamScopeId)

      updateSession(sourceSessionId, (session) => {
        // contextId 来自 scope key（恒可解析）；仅历史遗留的裸 sessionId scope 才回退到
        // 当前 active context——回退即打 dev warning，绝不静默丢弃整条流更新。
        const targetContextId =
          scopeWorkspaceContextId ?? toNullable(session.activeWorkspaceContextId?.trim() || null)
        if (!targetContextId) {
          if (import.meta.env.DEV) {
            console.warn(
              `[chat-stream] 无法从 scope "${streamScopeId}" 解析 workspaceContextId，且 session 无 active context，跳过该流更新。`
            )
          }
          return session
        }
        return updateSessionWorkspaceContext(session, targetContextId, updater)
      })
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

  const replayPendingLog = useMemoizedFn((
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): void => {
    const normalizedWorkspaceContextId = workspaceContextId?.trim()
    const streamScopeIds = normalizedWorkspaceContextId
      ? [getChatStreamScopeId(sessionId, normalizedWorkspaceContextId)]
      : listChatStreamScopeIdsForSourceSession(sessionId)

    for (const streamScopeId of streamScopeIds) {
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
