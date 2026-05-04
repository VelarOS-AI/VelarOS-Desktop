import { useCallback, useEffect } from 'react'
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  SerializedMessage,
  StreamStatePayload,
  StreamTurnContextPayload,
} from '@shared/types'
import { AirJellyAutoModelId } from '@shared/constants/modelCatalog'
import type { ChatMessageRunMarker } from './chatTypes'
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
import {
  chatStreamingStore,
  type PendingSessionEvent,
  type PendingStreamSessionState,
} from './chatStreamingStore'
import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@/utils/streamingMarkdownFlush.utils'

interface UseChatStreamingOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
}

interface UseChatStreamingReturn {
  /**
   * ref-like 对象，读写均通过 chatStreamingStore，
   * 保持与调用方 { current: boolean } 接口兼容。
   */
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: SerializedMessage[] | null }
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  flushSessionCache: (sessionId: string) => void
}

const STREAM_TYPING_INTERVAL_MS = 10
const STREAM_TEXT_TAIL_SEED_LENGTH = 512
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

function readEnabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || typeof result !== 'object' || !('enabledPromptFeatures' in result)) {
    return []
  }

  const features = Reflect.get(result, 'enabledPromptFeatures')
  if (!Array.isArray(features)) {
    return []
  }

  return [...new Set(features)].filter(
    (feature): feature is ChatPromptFeatureId =>
      typeof feature === 'string' && PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

function createPendingStreamSessionState(emittedTextTail = ''): PendingStreamSessionState {
  return {
    pendingTextDelta: '',
    pendingMarkdownBlock: null,
    emittedTextTail,
    pendingDonePayload: null,
    pendingStreamEnd: false,
    textFlushFrame: null,
  }
}

function shouldSyncRuntimeModelToSession(
  runtimeModel: StreamTurnContextPayload['roleRuntimeModel']
): boolean {
  return (
    !!runtimeModel &&
    (!!runtimeModel.fallbackReason ||
      (runtimeModel.provider === 'airjelly' &&
        !runtimeModel.model.isBlank &&
        runtimeModel.model !== AirJellyAutoModelId))
  )
}

export function useChatStreaming({
  locale,
  stateRef,
  updateSession,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const s = chatStreamingStore

  const getActiveSessionId = (): string => stateRef.current.activeSessionId

  const getSessionTextTail = (sessionId: string): string => {
    const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
    const lastAssistantMessage = session?.messages
      .slice()
      .reverse()
      .find((message) => message.role === 'assistant')
    const text = lastAssistantMessage?.blocks
      .map((block) => (block.type === 'text' ? block.text : null))
      .filter((text): text is string => typeof text === 'string')
      .join('\n\n')

    if (!text) {
      return ''
    }

    return text.slice(Math.max(0, text.length - STREAM_TEXT_TAIL_SEED_LENGTH))
  }

  const getPendingStreamState = (sessionId: string): PendingStreamSessionState => {
    const existing = s.streamSessions.get(sessionId)
    if (existing) {
      existing.pendingMarkdownBlock ??= null
      existing.emittedTextTail ??= getSessionTextTail(sessionId)
      return existing
    }

    const next = createPendingStreamSessionState(getSessionTextTail(sessionId))
    s.streamSessions.set(sessionId, next)
    return next
  }

  const isSessionStreaming = (sessionId: string): boolean =>
    s.activeStreamingSessionIds.has(sessionId) ||
    stateRef.current.sessions.some((session) => session.id === sessionId && session.isStreaming)

  const markSessionStreaming = (sessionId: string, streaming: boolean): void => {
    if (streaming) {
      s.locallyInterruptedSessionIds.delete(sessionId)
      s.activeStreamingSessionIds.add(sessionId)
    } else {
      s.activeStreamingSessionIds.delete(sessionId)
    }
    s.streaming = s.activeStreamingSessionIds.size > 0
  }

  const markSessionRecoveredStreaming = (sessionId: string): void => {
    markSessionStreaming(sessionId, true)
    updateSession(sessionId, (session) => {
      if (session.isStreaming && session.runtime.status !== 'idle') {
        return session
      }

      return {
        ...session,
        isStreaming: true,
        updatedAt: Date.now(),
        runtime: {
          ...session.runtime,
          status: 'running',
          teamPhase: session.runtime.teamPhase ?? 'understanding',
          lastRunStartedAt: session.runtime.lastRunStartedAt ?? Date.now(),
          lastRunFinishedAt: null,
          lastError: null,
        },
      }
    })
  }

  const acceptStreamSequence = (sessionId: string, sequence?: number): boolean => {
    if (typeof sequence !== 'number' || !Number.isFinite(sequence)) {
      return true
    }

    const latestSequence = s.lastStreamSequences.get(sessionId) ?? 0
    if (sequence <= latestSequence) {
      return false
    }

    s.lastStreamSequences.set(sessionId, sequence)
    return true
  }

  const isTerminalStreamEvent = (event: ChatStreamEvent): boolean =>
    event.type === 'end' ||
    event.type === 'error' ||
    (event.type === 'state' &&
      (event.payload.kind === 'done' ||
        event.payload.kind === 'aborted' ||
        event.payload.kind === 'error'))

  const cancelPendingTextFlush = (sessionId: string): void => {
    const pending = s.streamSessions.get(sessionId)
    if (!pending || pending.textFlushFrame === null) {
      return
    }

    window.clearTimeout(pending.textFlushFrame)
    pending.textFlushFrame = null
  }

  const clearPendingStreamState = (sessionId: string): void => {
    cancelPendingTextFlush(sessionId)
    s.streamSessions.delete(sessionId)
  }

  const getPendingClientRequest = (sessionId: string): SerializedMessage[] | null =>
    s.pendingClientRequests.get(sessionId) ?? s.pendingClientRequest

  const setPendingClientRequest = (
    sessionId: string,
    request: SerializedMessage[] | null
  ): void => {
    if (request) {
      s.pendingClientRequests.set(sessionId, request)
    } else {
      s.pendingClientRequests.delete(sessionId)
    }

    s.pendingClientRequest = request
  }

  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveSessionId())
    },
    set current(value) {
      markSessionStreaming(getActiveSessionId(), value)
    },
  }

  const pendingClientRequestRef: { current: SerializedMessage[] | null } = {
    get current() {
      return getPendingClientRequest(getActiveSessionId())
    },
    set current(value) {
      setPendingClientRequest(getActiveSessionId(), value)
    },
  }

  const applyTextDeltaToSession = useCallback(
    (sessionId: string, pending: PendingStreamSessionState, text: string): void => {
      if (!text) {
        return
      }

      pending.emittedTextTail = appendStreamingMarkdownTextTail(pending.emittedTextTail, text)
      updateSession(sessionId, (session) => applyDeltaToSession(session, text))
    },
    [updateSession]
  )

  const finalizePendingStop = useCallback(
    (sessionId: string): void => {
      const pending = s.streamSessions.get(sessionId)
      if (!pending) {
        return
      }

      if (
        pending.pendingMarkdownBlock &&
        (pending.pendingDonePayload || pending.pendingStreamEnd)
      ) {
        applyTextDeltaToSession(sessionId, pending, pending.pendingMarkdownBlock.text)
        pending.pendingMarkdownBlock = null
      }

      if (pending.pendingTextDelta || pending.pendingMarkdownBlock) {
        return
      }

      const donePayload = pending.pendingDonePayload
      if (donePayload) {
        pending.pendingDonePayload = null

        let shouldStopStreaming = false
        updateSession(sessionId, (session) => {
          const result = applyStreamStateToSession(session, donePayload)
          shouldStopStreaming = !!result.shouldStopStreaming
          return result.session
        })

        if (shouldStopStreaming) {
          markSessionStreaming(sessionId, false)
          clearPendingStreamState(sessionId)
        }
        return
      }

      if (pending.pendingStreamEnd) {
        pending.pendingStreamEnd = false
        updateSession(sessionId, (session) => applyStreamEndToSession(session))
        markSessionStreaming(sessionId, false)
        clearPendingStreamState(sessionId)
      }
    },
    [applyTextDeltaToSession, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const flushPendingTextDelta = useCallback(
    (sessionId: string, immediate = false): void => {
      const pending = getPendingStreamState(sessionId)

      if (pending.textFlushFrame !== null) {
        window.clearTimeout(pending.textFlushFrame)
        pending.textFlushFrame = null
      }

      if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) {
        return
      }

      if (immediate) {
        const result = takeNextStreamingMarkdownFlush({
          pendingText: pending.pendingTextDelta,
          blockBuffer: pending.pendingMarkdownBlock,
          emittedTextTail: pending.emittedTextTail,
          forceRelease: true,
        })

        pending.pendingTextDelta = result.pendingText
        pending.pendingMarkdownBlock = result.blockBuffer
        if (result.emitText) {
          applyTextDeltaToSession(sessionId, pending, result.emitText)
        }
        return
      }

      const doFlush = (): void => {
        if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) {
          pending.textFlushFrame = null
          finalizePendingStop(sessionId)
          return
        }

        const result = takeNextStreamingMarkdownFlush({
          pendingText: pending.pendingTextDelta,
          blockBuffer: pending.pendingMarkdownBlock,
          emittedTextTail: pending.emittedTextTail,
        })

        pending.pendingTextDelta = result.pendingText
        pending.pendingMarkdownBlock = result.blockBuffer

        if (result.emitText) {
          applyTextDeltaToSession(sessionId, pending, result.emitText)
        }

        if (pending.pendingTextDelta) {
          pending.textFlushFrame = window.setTimeout(doFlush, STREAM_TYPING_INTERVAL_MS)
        } else {
          pending.textFlushFrame = null
          finalizePendingStop(sessionId)
        }
      }

      pending.textFlushFrame = window.setTimeout(doFlush, STREAM_TYPING_INTERVAL_MS)
    },
    [applyTextDeltaToSession, finalizePendingStop] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const schedulePendingTextFlush = useCallback(
    (sessionId: string): void => {
      const pending = getPendingStreamState(sessionId)
      if (pending.textFlushFrame !== null) {
        return
      }

      pending.textFlushFrame = window.setTimeout(() => {
        pending.textFlushFrame = null
        flushPendingTextDelta(sessionId)
      }, STREAM_TYPING_INTERVAL_MS)
    },
    [flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    if (s.pendingTextDelta || s.pendingDonePayload || s.pendingStreamEnd) {
      const activeSessionId = getActiveSessionId()
      const pending = getPendingStreamState(activeSessionId)

      pending.pendingTextDelta += s.pendingTextDelta
      pending.pendingDonePayload = pending.pendingDonePayload ?? s.pendingDonePayload
      pending.pendingStreamEnd = pending.pendingStreamEnd || s.pendingStreamEnd

      if (s.textFlushFrame !== null) {
        window.clearTimeout(s.textFlushFrame)
      }
      s.pendingTextDelta = ''
      s.pendingDonePayload = null
      s.pendingStreamEnd = false
      s.textFlushFrame = null
    }

    for (const [sessionId, pending] of s.streamSessions) {
      if (
        pending.pendingTextDelta &&
        pending.textFlushFrame === null &&
        isSessionStreaming(sessionId)
      ) {
        schedulePendingTextFlush(sessionId)
      } else if (
        !pending.pendingTextDelta &&
        (pending.pendingDonePayload || pending.pendingStreamEnd)
      ) {
        finalizePendingStop(sessionId)
      }
    }

    return () => {
      for (const pending of s.streamSessions.values()) {
        if (pending.textFlushFrame !== null) {
          window.clearTimeout(pending.textFlushFrame)
          pending.textFlushFrame = null
        }
      }
    }
  }, [finalizePendingStop, schedulePendingTextFlush]) // eslint-disable-line react-hooks/exhaustive-deps

  const interruptActiveStream = useCallback(
    (summary: string): void => {
      const activeSessionId = getActiveSessionId()
      if (!isSessionStreaming(activeSessionId)) {
        return
      }

      flushPendingTextDelta(activeSessionId, true)
      clearPendingStreamState(activeSessionId)
      setPendingClientRequest(activeSessionId, null)

      updateSession(activeSessionId, (session) => {
        const turnMeta = getRunMarkerTurnMeta(session, 'aborted')
        const lastAssistantMessage = [...session.messages]
          .reverse()
          .find((msg) => msg.role === 'assistant')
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
          trace: appendTraceEvent(session.trace, createTraceEvent('aborted', { summary })),
        }
      })

      s.locallyInterruptedSessionIds.add(activeSessionId)
      markSessionStreaming(activeSessionId, false)
      void window.api.abortChat(activeSessionId)
    },
    [flushPendingTextDelta, stateRef, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const discardSessionStreamState = useCallback(
    (sessionId: string): void => {
      clearPendingStreamState(sessionId)
      setPendingClientRequest(sessionId, null)
      s.sessionEventCache.delete(sessionId)
      s.locallyInterruptedSessionIds.delete(sessionId)
      markSessionStreaming(sessionId, false)
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const prepareSessionStreamStart = useCallback(
    (sessionId: string): void => {
      clearPendingStreamState(sessionId)
      s.sessionEventCache.delete(sessionId)
      s.lastStreamSequences.delete(sessionId)
      s.locallyInterruptedSessionIds.delete(sessionId)
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const applyCachedEvent = useCallback(
    (sessionId: string, event: ChatStreamEvent): void => {
      switch (event.type) {
        case 'reasoning':
          updateSession(sessionId, (session) =>
            applyReasoningDeltaToSession(session, event.payload)
          )
          return
        case 'tool-call':
          updateSession(sessionId, (session) => applyToolCallToSession(session, event.payload))
          return
        case 'tool-result':
          onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sessionId)
          updateSession(sessionId, (session) => applyToolResultToSession(session, event.payload))
          return
        case 'debug': {
          const clientRequest =
            event.payload.kind === 'turn-context' && event.payload.turn === 1
              ? getPendingClientRequest(sessionId)
              : null
          if (event.payload.kind === 'turn-context' && event.payload.turn === 1) {
            setPendingClientRequest(sessionId, null)
            if (shouldSyncRuntimeModelToSession(event.payload.roleRuntimeModel)) {
              onRuntimeModelFallback?.(event.payload.roleRuntimeModel, sessionId)
            }
          }
          updateSession(sessionId, (session) =>
            applyDebugPayloadToSession(session, event.payload, clientRequest)
          )
          return
        }
        case 'state': {
          const payload = event.payload
          if (payload.kind === 'done') {
            getPendingStreamState(sessionId).pendingDonePayload = payload
            finalizePendingStop(sessionId)
            return
          }

          let shouldStop = false
          updateSession(sessionId, (session) => {
            const result = applyStreamStateToSession(session, payload)
            shouldStop = !!result.shouldStopStreaming
            return result.session
          })
          if (shouldStop) {
            markSessionStreaming(sessionId, false)
            clearPendingStreamState(sessionId)
          }
          return
        }
        case 'end': {
          getPendingStreamState(sessionId).pendingStreamEnd = true
          finalizePendingStop(sessionId)
          return
        }
        case 'error': {
          const appError = AppError.from(event.payload, 'IPC')
          const message = formatChatErrorMessage(appError, locale)
          updateSession(sessionId, (session) => applyStreamErrorToSession(session, message))
          markSessionStreaming(sessionId, false)
          clearPendingStreamState(sessionId)
          return
        }
      }
    },
    [finalizePendingStop, locale, onPromptFeaturesEnabled, onRuntimeModelFallback, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const flushSessionCache = useCallback(
    (sessionId: string): void => {
      const cached = s.sessionEventCache.get(sessionId)
      if (!cached || cached.length === 0) {
        return
      }

      s.sessionEventCache.delete(sessionId)

      for (const item of cached) {
        if (item.kind === 'delta') {
          getPendingStreamState(sessionId).pendingTextDelta += item.text
          continue
        }

        flushPendingTextDelta(sessionId, true)
        applyCachedEvent(sessionId, item.event)
      }

      flushPendingTextDelta(sessionId, true)
      finalizePendingStop(sessionId)
    },
    [applyCachedEvent, finalizePendingStop, flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const applyStreamSnapshot = useCallback(
    (snapshot: ChatStreamSnapshot): void => {
      const sessionId = snapshot.sourceSessionId
      const isLocallyInterrupted = s.locallyInterruptedSessionIds.has(sessionId)

      if (isLocallyInterrupted) {
        for (const item of snapshot.items) {
          acceptStreamSequence(sessionId, item.sequence)
          if (item.kind === 'event' && isTerminalStreamEvent(item.event)) {
            s.locallyInterruptedSessionIds.delete(sessionId)
          }
        }
        return
      }

      if (snapshot.isStreaming) {
        markSessionRecoveredStreaming(sessionId)
      }

      for (const item of snapshot.items) {
        if (!acceptStreamSequence(sessionId, item.sequence)) {
          continue
        }

        if (item.kind === 'delta') {
          getPendingStreamState(sessionId).pendingTextDelta += item.text
          continue
        }

        flushPendingTextDelta(sessionId, true)
        applyCachedEvent(sessionId, item.event)
      }

      flushPendingTextDelta(sessionId, true)
      finalizePendingStop(sessionId)
    },
    [applyCachedEvent, finalizePendingStop, flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    let cancelled = false

    const recoverSnapshots = async (): Promise<void> => {
      try {
        const cursors = stateRef.current.sessions.map((session) => ({
          sessionId: session.id,
          afterSequence: s.lastStreamSequences.get(session.id) ?? 0,
        }))
        const snapshots = await window.api.getChatStreamSnapshots({ cursors })

        if (cancelled) {
          return
        }

        for (const snapshot of snapshots) {
          applyStreamSnapshot(snapshot)
        }
      } catch {
        return
      }
    }

    void recoverSnapshots()

    return () => {
      cancelled = true
    }
  }, [applyStreamSnapshot, stateRef]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleStreamState = useCallback(
    (sessionId: string, payload: StreamStatePayload): void => {
      if (!isSessionStreaming(sessionId)) {
        return
      }

      if (payload.kind === 'done') {
        getPendingStreamState(sessionId).pendingDonePayload = payload
        finalizePendingStop(sessionId)
        return
      }

      flushPendingTextDelta(sessionId, true)

      let shouldStop = false
      updateSession(sessionId, (session) => {
        const result = applyStreamStateToSession(session, payload)
        shouldStop = !!result.shouldStopStreaming
        return result.session
      })

      if (shouldStop) {
        markSessionStreaming(sessionId, false)
        clearPendingStreamState(sessionId)
      }
    },
    [finalizePendingStop, flushPendingTextDelta, stateRef, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const handleStreamEvent = useCallback(
    (sessionId: string, event: ChatStreamEvent): void => {
      if (!isSessionStreaming(sessionId)) {
        return
      }

      switch (event.type) {
        case 'reasoning':
          flushPendingTextDelta(sessionId, true)
          updateSession(sessionId, (session) =>
            applyReasoningDeltaToSession(session, event.payload)
          )
          return
        case 'tool-call':
          flushPendingTextDelta(sessionId, true)
          updateSession(sessionId, (session) => applyToolCallToSession(session, event.payload))
          return
        case 'tool-result':
          flushPendingTextDelta(sessionId, true)
          onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sessionId)
          updateSession(sessionId, (session) => applyToolResultToSession(session, event.payload))
          return
        case 'debug': {
          flushPendingTextDelta(sessionId, true)
          const clientRequest =
            event.payload.kind === 'turn-context' && event.payload.turn === 1
              ? getPendingClientRequest(sessionId)
              : null
          if (event.payload.kind === 'turn-context' && event.payload.turn === 1) {
            setPendingClientRequest(sessionId, null)
            if (shouldSyncRuntimeModelToSession(event.payload.roleRuntimeModel)) {
              onRuntimeModelFallback?.(event.payload.roleRuntimeModel, sessionId)
            }
          }
          updateSession(sessionId, (session) =>
            applyDebugPayloadToSession(session, event.payload, clientRequest)
          )
          return
        }
        case 'state':
          handleStreamState(sessionId, event.payload)
          return
        case 'end':
          getPendingStreamState(sessionId).pendingStreamEnd = true
          finalizePendingStop(sessionId)
          return
        case 'error': {
          const appError = AppError.from(event.payload, 'IPC')
          const message = formatChatErrorMessage(appError, locale)
          flushPendingTextDelta(sessionId, true)
          updateSession(sessionId, (session) => applyStreamErrorToSession(session, message))
          markSessionStreaming(sessionId, false)
          clearPendingStreamState(sessionId)
          return
        }
      }
    },
    [
      finalizePendingStop,
      flushPendingTextDelta,
      handleStreamState,
      locale,
      onPromptFeaturesEnabled,
      onRuntimeModelFallback,
      stateRef,
      updateSession,
    ] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useStreamListener({
    onDelta: ({ sourceSessionId, text, sequence }: ChatStreamDeltaEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'delta', text } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        acceptStreamSequence(sourceSessionId, sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      getPendingStreamState(sourceSessionId).pendingTextDelta += text
      schedulePendingTextFlush(sourceSessionId)
    },
    onEvent: ({ sourceSessionId, event, sequence }: ChatStreamEventEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'event', event } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        if (acceptStreamSequence(sourceSessionId, sequence) && isTerminalStreamEvent(event)) {
          s.locallyInterruptedSessionIds.delete(sourceSessionId)
        }
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      handleStreamEvent(sourceSessionId, event)
    },
  })

  return {
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
  }
}
