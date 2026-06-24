import { useMemoizedFn } from '@hooks/ahooks'
import { abortChatStream } from '@hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { setPendingHtmlArtifactProtocolEnabled } from '@hooks/chat/runtime/models/chatStreamingPendingState'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  getChatStreamScopeId,
  readChatStreamSourceSessionIdFromScope,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatMessageRunMarker,
  ChatSession,
  ChatState,
} from '@hooks/chat/runtime/models/chatTypes'

import {
  appendTraceEvent,
  createTraceEvent,
  selectSessionWorkspaceContext,
  updateSessionWorkspaceContextProjection,
} from '../../../state/session/chatSessionState'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'
import {
  findLastAssistantMessage,
  getRunMarkerTurnMeta,
} from '../../../state/stream/chatStreamRuntime.shared'
import { findCurrentVisibleTextBlockIndex } from '../../../state/stream/chatStreamTextState'
import { markRunningToolCallsFinishedOnInterrupt } from '../../../state/stream/chatStreamToolState'

import type { ChatStreamingSessionRegistry } from './types'
import type { PrepareSessionStreamStartOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingLifecycleOptions {
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  pacer: ChatStreamPacerApi
}

export function useChatStreamingLifecycle({
  stateRef,
  updateSession,
  registry,
  typing,
  pacer,
}: UseChatStreamingLifecycleOptions) {
  const {
    getActiveSessionId,
    getSessionStreamWorkspaceContextId,
    clearPendingStreamState,
    markSessionStreaming,
    setPendingClientRequest,
    isSessionStreaming,
    getPendingStreamState,
  } = registry

  const flushPendingTextDelta = typing.flushPendingTextDelta

  const interruptActiveStream = useMemoizedFn((summary: string): void => {
    const activeSessionId = getActiveSessionId()
    const session = stateRef.current.sessions.find((entry) => entry.id === activeSessionId)
    const streamScopeId = getChatStreamScopeId(
      activeSessionId,
      session?.activeWorkspaceContextId
    )
    const streamWorkspaceContextId =
      getSessionStreamWorkspaceContextId(streamScopeId) ??
      toNullable(session?.activeWorkspaceContextId?.trim() || null)
    const streamSession =
      session && streamWorkspaceContextId
        ? selectSessionWorkspaceContext(session, streamWorkspaceContextId)
        : null
    const hasActiveSourceRun =
      !!session &&
      !streamWorkspaceContextId &&
      (session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status))
    const hasActiveSessionRun =
      hasActiveSourceRun ||
      (!!streamSession &&
        (streamSession.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(streamSession.runtime.status)))

    if (!isSessionStreaming(streamScopeId) && !hasActiveSessionRun) return

    pacer.flushImmediate(streamScopeId)
    flushPendingTextDelta(streamScopeId, true)
    setPendingClientRequest(streamScopeId, null)

    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
    const markAborted = (targetSession: ChatSession): ChatSession => {
      const turnMeta = getRunMarkerTurnMeta(targetSession, 'aborted')
      const lastAssistantMessage = findLastAssistantMessage(targetSession)
      const nextMarkers: ChatMessageRunMarker[] = lastAssistantMessage
        ? [
            ...targetSession.messageRunMarkers.filter((m) => m.messageId !== lastAssistantMessage.id),
            {
              messageId: lastAssistantMessage.id,
              status: 'aborted' as const,
              detail: summary,
              turnCount: turnMeta.turnCount,
              turnKind: turnMeta.turnKind,
              timestamp: Date.now(),
            } satisfies ChatMessageRunMarker,
          ]
        : targetSession.messageRunMarkers

      return markRunningToolCallsFinishedOnInterrupt(
        {
          ...targetSession,
          isStreaming: false,
          updatedAt: Date.now(),
          messageRunMarkers: nextMarkers,
          runtime: {
            ...targetSession.runtime,
            status: 'aborted',
            teamPhase: null,
            activeTurn: null,
            isContextCompacting: false,
            lastError: summary,
            lastRunFinishedAt: Date.now(),
            awaitingConfirmationExecutionId: null,
            awaitingConfirmationMessage: null,
            awaitingConfirmationUserActionCards: [],
            awaitingInputExecutionId: null,
            awaitingInputQuestion: null,
          },
          trace: appendTraceEvent(targetSession.trace, createTraceEvent('aborted', { summary })),
        },
        summary
      )
    }

    if (!streamWorkspaceContextId) {
      updateSession(sourceSessionId, markAborted)
      getChatStreamConsumer(streamScopeId).markUserAborted()
      markSessionStreaming(streamScopeId, false)
      clearPendingStreamState(streamScopeId)
      chatStreamingStore.streamWorkspaceContextIds.delete(streamScopeId)
      abortChatStream(sourceSessionId)
      return
    }

    updateSession(sourceSessionId, (sourceSession) => {
      return updateSessionWorkspaceContextProjection(sourceSession, streamWorkspaceContextId, markAborted)
    })

    getChatStreamConsumer(streamScopeId).markUserAborted()
    markSessionStreaming(streamScopeId, false)
    clearPendingStreamState(streamScopeId)
    chatStreamingStore.streamWorkspaceContextIds.delete(streamScopeId)
    abortChatStream(sourceSessionId, streamWorkspaceContextId)
  })

  const discardSessionStreamState = useMemoizedFn((streamScopeId: string): void => {
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    chatStreamingStore.streamWorkspaceContextIds.delete(streamScopeId)
    setPendingClientRequest(streamScopeId, null)
    getChatStreamConsumer(streamScopeId).resetToIdle()
    markSessionStreaming(streamScopeId, false)
  })

  const prepareSessionStreamStart = useMemoizedFn((
    sessionId: string,
    options: PrepareSessionStreamStartOptions = {}
  ): void => {
    const streamScopeId = getChatStreamScopeId(sessionId, options.workspaceContextId)
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    chatStreamingStore.streamWorkspaceContextIds.delete(streamScopeId)
    if (isNonBlankString(options.workspaceContextId)) {
      chatStreamingStore.streamWorkspaceContextIds.set(
        streamScopeId,
        options.workspaceContextId.trim()
      )
    }
    setPendingHtmlArtifactProtocolEnabled(
      getPendingStreamState(streamScopeId),
      !!options.htmlArtifactProtocolEnabled
    )
    getChatStreamConsumer(streamScopeId).prepareForStreamStart()
  })

  const flushAllPendingText = useMemoizedFn((): void => {
    for (const [streamScopeId, pending] of chatStreamingStore.streamSessions) {
      pacer.flushImmediate(streamScopeId)
      const remainingText =
        (pending.pendingTextDelta ?? '') + (pending.pendingMarkdownBlock?.text ?? '')
      const hasProtocolBuffer =
        pending.htmlArtifactProtocolEnabled && !!pending.htmlArtifactProtocolState.buffer
      if (!remainingText && !hasProtocolBuffer) {
        continue
      }

      const sessions = stateRef.current.sessions
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
      const sessionIndex = sessions.findIndex((entry) => entry.id === sourceSessionId)
      if (sessionIndex < 0) {
        continue
      }

      const session = sessions[sessionIndex]
      const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
      if (!streamWorkspaceContextId) {
        continue
      }

      const targetSession = selectSessionWorkspaceContext(session, streamWorkspaceContextId)
      const commitTargetSession = (nextTargetSession: ChatSession): void => {
        sessions[sessionIndex] = updateSessionWorkspaceContextProjection(
          session,
          streamWorkspaceContextId,
          () => nextTargetSession
        )
      }
      if (pending.htmlArtifactProtocolEnabled) {
        const withRemainingText = remainingText
          ? applyHtmlArtifactProtocolDeltaToSession(
              targetSession,
              pending.htmlArtifactProtocolState,
              remainingText
            )
          : targetSession
        commitTargetSession(finalizeHtmlArtifactProtocolSession(
          withRemainingText,
          pending.htmlArtifactProtocolState
        ))
        pending.pendingTextDelta = ''
        pending.pendingMarkdownBlock = null
        continue
      }

      const messages = [...targetSession.messages]
      const lastMsgIndex = messages.length - 1
      if (lastMsgIndex < 0 || messages[lastMsgIndex].role !== 'assistant') {
        continue
      }

      const lastMsg = messages[lastMsgIndex]
      const blocks = [...lastMsg.blocks]
      const textBlockIndex = findCurrentVisibleTextBlockIndex(blocks)

      if (textBlockIndex >= 0) {
        const block = blocks[textBlockIndex]
        if (block.type === 'text') {
          blocks[textBlockIndex] = {
            ...block,
            text: block.text + remainingText,
          }
        }
      } else {
        blocks.push({ type: 'text', text: remainingText })
      }
      messages[lastMsgIndex] = {
        ...lastMsg,
        blocks,
      }
      commitTargetSession({
        ...targetSession,
        messages,
      })

      pending.pendingTextDelta = ''
      pending.pendingMarkdownBlock = null
    }
  })

  return {
    interruptActiveStream,
    discardSessionStreamState,
    prepareSessionStreamStart,
    flushAllPendingText,
  }
}
