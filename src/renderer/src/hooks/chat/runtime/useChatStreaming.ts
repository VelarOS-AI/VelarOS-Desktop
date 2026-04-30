import { useCallback, useEffect, useRef } from 'react'
import type {
  AppLocale,
  ChatStreamEvent,
  SerializedMessage,
  StreamDonePayload,
  StreamStatePayload,
  StreamTurnContextPayload,
} from '@shared/types'
import { AppError } from '@shared/error'
import { useStreamListener } from './useStreamListener'
import type { ChatSession, ChatState } from './chatTypes'
import {
  appendTraceEvent,
  createTraceEvent,
  formatChatErrorMessage,
} from '../state/session/chatSessionState'
import {
  applyDebugPayloadToSession,
  applyDeltaToSession,
  applyReasoningDeltaToSession,
  applyStreamEndToSession,
  applyStreamErrorToSession,
  applyStreamStateToSession,
  applyToolCallToSession,
  applyToolResultToSession,
} from '../state/stream/chatStreamState'
import { getRunMarkerTurnMeta } from '../state/stream/chatStreamRuntime.shared'

interface UseChatStreamingOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateCurrentSession: (updater: (session: ChatSession) => ChatSession) => void
  onRuntimeModelFallback?: (runtimeModel: StreamTurnContextPayload['roleRuntimeModel']) => void
}

interface UseChatStreamingReturn {
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: SerializedMessage[] | null }
  interruptActiveStream: (summary: string) => void
}

function splitTextForTyping(text: string): [string, string] {
  const characters = Array.from(text)
  return [characters.slice(0, 1).join(''), characters.slice(1).join('')]
}

export function useChatStreaming({
  locale,
  stateRef,
  updateCurrentSession,
  onRuntimeModelFallback,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const streamingRef = useRef(false)
  const pendingClientRequestRef = useRef<SerializedMessage[] | null>(null)
  const pendingTextDeltaRef = useRef('')
  const textFlushFrameRef = useRef<number | null>(null)
  const pendingDonePayloadRef = useRef<StreamDonePayload | null>(null)
  const pendingStreamEndRef = useRef(false)

  const finalizePendingStop = useCallback((): void => {
    if (
      !streamingRef.current ||
      !pendingTextDeltaRef.current.isBlank ||
      textFlushFrameRef.current !== null
    ) {
      return
    }

    const pendingDonePayload = pendingDonePayloadRef.current
    if (pendingDonePayload) {
      pendingDonePayloadRef.current = null
      pendingStreamEndRef.current = false

      let shouldStopStreaming = false

      updateCurrentSession((session) => {
        const result = applyStreamStateToSession(session, pendingDonePayload)
        shouldStopStreaming = !!result.shouldStopStreaming
        return result.session
      })

      if (shouldStopStreaming) {
        pendingDonePayloadRef.current = null
        pendingStreamEndRef.current = false
        streamingRef.current = false
      }
      return
    }

    if (pendingStreamEndRef.current) {
      pendingStreamEndRef.current = false
      updateCurrentSession((session) => applyStreamEndToSession(session))
      streamingRef.current = false
    }
  }, [updateCurrentSession])

  const flushPendingTextDelta = useCallback(
    (forceAll = false): void => {
      if (forceAll && textFlushFrameRef.current !== null) {
        window.cancelAnimationFrame(textFlushFrameRef.current)
        textFlushFrameRef.current = null
      }

      const text = pendingTextDeltaRef.current
      if (text.isBlank) {
        pendingTextDeltaRef.current = ''
        return
      }

      const [nextText, remainingText] = forceAll ? [text, ''] : splitTextForTyping(text)

      pendingTextDeltaRef.current = remainingText

      if (!streamingRef.current) {
        return
      }

      updateCurrentSession((session) => applyDeltaToSession(session, nextText))

      if (!forceAll && !remainingText.isBlank && textFlushFrameRef.current === null) {
        textFlushFrameRef.current = window.requestAnimationFrame(() => {
          textFlushFrameRef.current = null
          flushPendingTextDelta()
        })
        return
      }

      finalizePendingStop()
    },
    [finalizePendingStop, updateCurrentSession]
  )

  const schedulePendingTextFlush = useCallback((): void => {
    if (textFlushFrameRef.current !== null) {
      return
    }

    textFlushFrameRef.current = window.requestAnimationFrame(() => {
      textFlushFrameRef.current = null
      flushPendingTextDelta()
    })
  }, [flushPendingTextDelta])

  useEffect(() => {
    return () => {
      if (textFlushFrameRef.current !== null) {
        window.cancelAnimationFrame(textFlushFrameRef.current)
        textFlushFrameRef.current = null
      }
      pendingTextDeltaRef.current = ''
      pendingDonePayloadRef.current = null
      pendingStreamEndRef.current = false
    }
  }, [])

  const interruptActiveStream = useCallback(
    (summary: string): void => {
      if (!streamingRef.current) {
        return
      }

      pendingDonePayloadRef.current = null
      pendingStreamEndRef.current = false
      flushPendingTextDelta(true)

      const activeSessionId = stateRef.current.activeSessionId

      updateCurrentSession((session) => {
        const turnMeta = getRunMarkerTurnMeta(session, 'aborted')
        const lastAssistantMessage = [...session.messages]
          .reverse()
          .find((message) => message.role === 'assistant')
        const nextMarkers = lastAssistantMessage
          ? [
              ...session.messageRunMarkers.filter(
                (marker) => marker.messageId !== lastAssistantMessage.id
              ),
              {
                messageId: lastAssistantMessage.id,
                status: 'aborted' as const,
                detail: summary,
                turnCount: turnMeta.turnCount,
                turnKind: turnMeta.turnKind,
                timestamp: Date.now(),
              },
            ]
          : session.messageRunMarkers

        return {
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
            awaitingInputExecutionId: null,
            awaitingInputQuestion: null,
          },
          trace: appendTraceEvent(
            session.trace,
            createTraceEvent('aborted', {
              summary,
            })
          ),
        }
      })

      streamingRef.current = false
      void window.api.abortChat(activeSessionId)
    },
    [flushPendingTextDelta, stateRef, updateCurrentSession]
  )

  const handleStreamState = useCallback(
    (payload: StreamStatePayload): void => {
      if (!streamingRef.current) {
        return
      }

      if (payload.kind === 'done') {
        pendingDonePayloadRef.current = payload
        finalizePendingStop()
        return
      }

      flushPendingTextDelta(true)

      let shouldStopStreaming = false

      updateCurrentSession((session) => {
        const result = applyStreamStateToSession(session, payload)
        shouldStopStreaming = !!result.shouldStopStreaming
        return result.session
      })

      if (shouldStopStreaming) {
        pendingDonePayloadRef.current = null
        pendingStreamEndRef.current = false
        streamingRef.current = false
      }
    },
    [finalizePendingStop, flushPendingTextDelta, updateCurrentSession]
  )

  const handleStreamEvent = useCallback(
    (event: ChatStreamEvent): void => {
      switch (event.type) {
        case 'reasoning':
          if (!streamingRef.current) {
            return
          }

          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyReasoningDeltaToSession(session, event.payload))
          return
        case 'tool-call':
          if (!streamingRef.current) {
            return
          }

          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyToolCallToSession(session, event.payload))
          return
        case 'tool-result':
          if (!streamingRef.current) {
            return
          }

          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyToolResultToSession(session, event.payload))
          return
        case 'debug': {
          if (!streamingRef.current) {
            return
          }

          flushPendingTextDelta(true)

          const clientRequest =
            event.payload.kind === 'turn-context' && event.payload.turn === 1
              ? pendingClientRequestRef.current
              : null

          if (event.payload.kind === 'turn-context' && event.payload.turn === 1) {
            pendingClientRequestRef.current = null
            if (event.payload.roleRuntimeModel?.fallbackReason) {
              onRuntimeModelFallback?.(event.payload.roleRuntimeModel)
            }
          }

          updateCurrentSession((session) =>
            applyDebugPayloadToSession(session, event.payload, clientRequest)
          )
          return
        }
        case 'state':
          handleStreamState(event.payload)
          return
        case 'end':
          if (!streamingRef.current) {
            return
          }

          pendingStreamEndRef.current = true
          finalizePendingStop()
          return
        case 'error': {
          if (!streamingRef.current) {
            return
          }

          const appError = AppError.from(event.payload, 'IPC')
          const message = formatChatErrorMessage(appError, locale)

          pendingDonePayloadRef.current = null
          pendingStreamEndRef.current = false
          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyStreamErrorToSession(session, message))
          streamingRef.current = false
          return
        }
      }
    },
    [
      finalizePendingStop,
      flushPendingTextDelta,
      handleStreamState,
      locale,
      onRuntimeModelFallback,
      updateCurrentSession,
    ]
  )

  useStreamListener({
    onDelta: (chunk) => {
      if (!streamingRef.current) {
        return
      }

      pendingTextDeltaRef.current += chunk
      schedulePendingTextFlush()
    },
    onEvent: handleStreamEvent,
  })

  return {
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
  }
}
