import { useCallback, useEffect, useRef } from 'react'
import type {
  AppLocale,
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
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
  /** 只在前端将当前 session 标记为 aborted，不向主进程发送 abort IPC。
   * 用于 session 切换：后台 execution 继续运行，切回该 session 后可重新接收事件。
   */
  markSessionAbortedLocally: (summary: string) => void
  /** 切回某个 session 时调用：将该 session 缓存的事件全部 flush 到 UI。 */
  flushSessionCache: (sessionId: string) => void
}

// 每个后台 session 的事件缓存
interface SessionCacheEntry {
  deltas: string[]
  events: ChatStreamEvent[]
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

  // 非活跃 session 的事件缓存：sourceSessionId -> entry
  const sessionCacheRef = useRef<Map<string, SessionCacheEntry>>(new Map())

  // ── 文字打字机 flush ─────────────────────────────────────────────────────

  const flushPendingTextDelta = useCallback((immediate = false): void => {
    if (textFlushFrameRef.current !== null) {
      window.cancelAnimationFrame(textFlushFrameRef.current)
      textFlushFrameRef.current = null
    }

    if (pendingTextDeltaRef.current === '') {
      return
    }

    if (immediate) {
      const text = pendingTextDeltaRef.current
      pendingTextDeltaRef.current = ''
      updateCurrentSession((session) => applyDeltaToSession(session, text))
      return
    }

    const [first, rest] = splitTextForTyping(pendingTextDeltaRef.current)
    pendingTextDeltaRef.current = rest
    updateCurrentSession((session) => applyDeltaToSession(session, first))

    if (rest !== '') {
      textFlushFrameRef.current = window.requestAnimationFrame(() => {
        textFlushFrameRef.current = null
        flushPendingTextDelta()
      })
    }
  }, [updateCurrentSession])

  const schedulePendingTextFlush = useCallback((): void => {
    if (textFlushFrameRef.current !== null) {
      return
    }
    textFlushFrameRef.current = window.requestAnimationFrame(() => {
      textFlushFrameRef.current = null
      flushPendingTextDelta()
    })
  }, [flushPendingTextDelta])

  // ── done/end 最终化 ──────────────────────────────────────────────────────

  const finalizePendingStop = useCallback((): void => {
    if (pendingTextDeltaRef.current !== '') {
      return
    }
    if (pendingDonePayloadRef.current === null && !pendingStreamEndRef.current) {
      return
    }

    const donePayload = pendingDonePayloadRef.current
    const isEnd = pendingStreamEndRef.current

    pendingDonePayloadRef.current = null
    pendingStreamEndRef.current = false
    streamingRef.current = false

    if (donePayload !== null) {
      updateCurrentSession((session) => {
        const result = applyStreamStateToSession(session, donePayload)
        return result.session
      })
    } else if (isEnd) {
      updateCurrentSession((session) => applyStreamEndToSession(session))
    }
  }, [updateCurrentSession])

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

  // ── 仅更新前端 UI 为 aborted，不发 IPC ──────────────────────────────────

  const markSessionAbortedLocally = useCallback(
    (summary: string): void => {
      if (!streamingRef.current) {
        return
      }

      pendingDonePayloadRef.current = null
      pendingStreamEndRef.current = false
      flushPendingTextDelta(true)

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
            createTraceEvent('aborted', { summary })
          ),
        }
      })

      streamingRef.current = false
      // 不调用 abortChat IPC，后台 execution 继续运行
    },
    [flushPendingTextDelta, updateCurrentSession]
  )

  /**
   * 中断当前 stream：更新前端 UI 状态为 aborted，
   * 同时通过 IPC 通知主进程终止后台 execution。
   */
  const interruptActiveStream = useCallback(
    (summary: string): void => {
      if (!streamingRef.current) {
        return
      }
      const activeSessionId = stateRef.current.activeSessionId
      markSessionAbortedLocally(summary)
      void window.api.abortChat(activeSessionId)
    },
    [markSessionAbortedLocally, stateRef]
  )

  // ── stream state 处理 ────────────────────────────────────────────────────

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

  // ── 将单个 ChatStreamEvent 应用到当前 session ────────────────────────────

  const applyEventToCurrentSession = useCallback(
    (event: ChatStreamEvent): void => {
      switch (event.type) {
        case 'reasoning':
          if (!streamingRef.current) return
          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyReasoningDeltaToSession(session, event.payload))
          return
        case 'tool-call':
          if (!streamingRef.current) return
          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyToolCallToSession(session, event.payload))
          return
        case 'tool-result':
          if (!streamingRef.current) return
          flushPendingTextDelta(true)
          updateCurrentSession((session) => applyToolResultToSession(session, event.payload))
          return
        case 'debug': {
          if (!streamingRef.current) return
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
          if (!streamingRef.current) return
          flushPendingTextDelta(true)
          pendingStreamEndRef.current = true
          finalizePendingStop()
          return
        case 'error': {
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

  // ── flush 某个 session 缓存到当前 UI ─────────────────────────────────────

  const flushSessionCache = useCallback(
    (sessionId: string): void => {
      const cache = sessionCacheRef.current.get(sessionId)
      if (!cache) return
      sessionCacheRef.current.delete(sessionId)

      // 合并所有缓存 delta
      if (cache.deltas.length > 0) {
        pendingTextDeltaRef.current += cache.deltas.join('')
        schedulePendingTextFlush()
      }

      // 按序重放所有缓存 event
      for (const event of cache.events) {
        applyEventToCurrentSession(event)
      }
    },
    [applyEventToCurrentSession, schedulePendingTextFlush]
  )

  // ── IPC envelope 路由 ────────────────────────────────────────────────────

  const handleDeltaEnvelope = useCallback(
    (envelope: ChatStreamDeltaEnvelope): void => {
      const activeSessionId = stateRef.current.activeSessionId

      if (envelope.sourceSessionId !== activeSessionId) {
        // 非当前 session：缓存
        const cache = sessionCacheRef.current.get(envelope.sourceSessionId) ?? {
          deltas: [],
          events: [],
        }
        cache.deltas.push(envelope.text)
        sessionCacheRef.current.set(envelope.sourceSessionId, cache)
        return
      }

      if (!streamingRef.current) return
      pendingTextDeltaRef.current += envelope.text
      schedulePendingTextFlush()
    },
    [schedulePendingTextFlush, stateRef]
  )

  const handleEventEnvelope = useCallback(
    (envelope: ChatStreamEventEnvelope): void => {
      const activeSessionId = stateRef.current.activeSessionId

      if (envelope.sourceSessionId !== activeSessionId) {
        // 非当前 session：缓存
        const cache = sessionCacheRef.current.get(envelope.sourceSessionId) ?? {
          deltas: [],
          events: [],
        }
        cache.events.push(envelope.event)
        sessionCacheRef.current.set(envelope.sourceSessionId, cache)
        return
      }

      if (!streamingRef.current) return
      applyEventToCurrentSession(envelope.event)
    },
    [applyEventToCurrentSession, stateRef]
  )

  useStreamListener({
    onDelta: handleDeltaEnvelope,
    onEvent: handleEventEnvelope,
  })

  return {
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
    markSessionAbortedLocally,
    flushSessionCache,
  }
}
