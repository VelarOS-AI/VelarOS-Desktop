import { useMemoizedFn } from '@hooks/ahooks'
import { abortChatStream } from '@hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  chatStreamingStore,
  getChatStreamConsumer,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import { setPendingHtmlArtifactProtocolEnabled } from '@hooks/chat/runtime/models/chatStreamingPendingState'
import type {
  ChatMessageRunMarker,
  ChatSession,
  ChatState,
} from '@hooks/chat/runtime/models/chatTypes'

import { appendTraceEvent, createTraceEvent } from '../../../state/session/chatSessionState'
import {
  findLastAssistantMessage,
  getRunMarkerTurnMeta,
} from '../../../state/stream/chatStreamRuntime.shared'
import { findCurrentVisibleTextBlockIndex } from '../../../state/stream/chatStreamTextState'
import { markRunningToolCallsFinishedOnInterrupt } from '../../../state/stream/chatStreamToolState'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'

import type { ChatStreamingSessionRegistry } from './types'
import type { PrepareSessionStreamStartOptions } from './types'
import type { ChatStreamingDisplayQueueApi } from './useChatStreamingDisplayQueue'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingLifecycleOptions {
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  displayQueue: ChatStreamingDisplayQueueApi
}

export function useChatStreamingLifecycle({
  stateRef,
  updateSession,
  registry,
  typing,
  displayQueue,
}: UseChatStreamingLifecycleOptions) {
  const {
    getActiveSessionId,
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
    const hasActiveSessionRun =
      !!session &&
      (session.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(session.runtime.status))

    if (!isSessionStreaming(activeSessionId) && !hasActiveSessionRun) return

    flushPendingTextDelta(activeSessionId, true)
    displayQueue.clearSession(activeSessionId)
    clearPendingStreamState(activeSessionId)
    setPendingClientRequest(activeSessionId, null)

    updateSession(activeSessionId, (session) => {
      const turnMeta = getRunMarkerTurnMeta(session, 'aborted')
      const lastAssistantMessage = findLastAssistantMessage(session)
      const nextMarkers: ChatMessageRunMarker[] = lastAssistantMessage
        ? [
            ...session.messageRunMarkers.filter((m) => m.messageId !== lastAssistantMessage.id),
            {
              messageId: lastAssistantMessage.id,
              status: 'aborted' as const,
              detail: summary,
              turnCount: turnMeta.turnCount,
              turnKind: turnMeta.turnKind,
              timestamp: Date.now(),
            } satisfies ChatMessageRunMarker,
          ]
        : session.messageRunMarkers

      return markRunningToolCallsFinishedOnInterrupt(
        {
          ...session,
          isStreaming: false,
          updatedAt: Date.now(),
          messageRunMarkers: nextMarkers,
          runtime: {
            ...session.runtime,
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
          trace: appendTraceEvent(session.trace, createTraceEvent('aborted', { summary })),
        },
        summary
      )
    })

    getChatStreamConsumer(activeSessionId).markUserAborted()
    markSessionStreaming(activeSessionId, false)
    abortChatStream(activeSessionId)
  })

  const discardSessionStreamState = useMemoizedFn((sessionId: string): void => {
    displayQueue.clearSession(sessionId)
    clearPendingStreamState(sessionId)
    setPendingClientRequest(sessionId, null)
    getChatStreamConsumer(sessionId).resetToIdle()
    markSessionStreaming(sessionId, false)
  })

  const prepareSessionStreamStart = useMemoizedFn((
    sessionId: string,
    options: PrepareSessionStreamStartOptions = {}
  ): void => {
    displayQueue.clearSession(sessionId)
    clearPendingStreamState(sessionId)
    setPendingHtmlArtifactProtocolEnabled(
      getPendingStreamState(sessionId),
      !!options.htmlArtifactProtocolEnabled
    )
    getChatStreamConsumer(sessionId).prepareForStreamStart()
  })

  const flushAllPendingText = useMemoizedFn((): void => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const remainingText =
        (pending.pendingTextDelta ?? '') + (pending.pendingMarkdownBlock?.text ?? '')
      const hasProtocolBuffer =
        pending.htmlArtifactProtocolEnabled && !!pending.htmlArtifactProtocolState.buffer
      if (!remainingText && !hasProtocolBuffer) {
        continue
      }

      const sessions = stateRef.current.sessions
      const sessionIndex = sessions.findIndex((entry) => entry.id === sessionId)
      if (sessionIndex < 0) {
        continue
      }

      const session = sessions[sessionIndex]
      if (pending.htmlArtifactProtocolEnabled) {
        const withRemainingText = remainingText
          ? applyHtmlArtifactProtocolDeltaToSession(
              session,
              pending.htmlArtifactProtocolState,
              remainingText
            )
          : session
        sessions[sessionIndex] = finalizeHtmlArtifactProtocolSession(
          withRemainingText,
          pending.htmlArtifactProtocolState
        )
        pending.pendingTextDelta = ''
        pending.pendingMarkdownBlock = null
        continue
      }

      const messages = session.messages
      const lastMsgIndex = messages.length - 1
      if (lastMsgIndex < 0 || messages[lastMsgIndex].role !== 'assistant') {
        continue
      }

      const lastMsg = messages[lastMsgIndex]
      const blocks = lastMsg.blocks
      const textBlockIndex = findCurrentVisibleTextBlockIndex(blocks)

      if (textBlockIndex >= 0) {
        ;(blocks[textBlockIndex] as { type: 'text'; text: string }).text += remainingText
      } else {
        blocks.push({ type: 'text', text: remainingText })
      }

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
