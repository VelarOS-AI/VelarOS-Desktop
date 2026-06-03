import { AppError } from '@shared/error'
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatStreamEvent,
  SerializedMessage,
  StreamStatePayload,
  StreamTurnContextPayload,
} from '@shared/types'
import {
  readEnabledPromptFeatures,
  shouldSyncRuntimeModelToSession,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

import { formatChatErrorMessage } from '../../state/session/chatSessionState'
import {
  applyDebugPayloadToSession,
  applyNoticeToSession,
  applyReasoningDeltaToSession,
  applyStreamErrorToSession,
  applyStreamStateToSession,
  applyToolCallToSession,
  applyToolResultToSession,
  applyWorkerThreadEventToSession,
} from '../../state/stream/chatStreamState'

interface ChatStreamingEventEffectsContext {
  clearPendingStreamState: (sessionId: string) => void
  finalizePendingStop: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string, immediate?: boolean) => void
  getPendingClientRequest: (sessionId: string) => Nullable<SerializedMessage[]>
  getPendingStreamState: (sessionId: string) => PendingStreamSessionState
  isSessionStreaming: (sessionId: string) => boolean
  locale: AppLocale
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  setPendingClientRequest: (sessionId: string, request: null) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

function applyDebugEvent(
  sessionId: string,
  event: Extract<ChatStreamEvent, { type: 'debug' }>,
  context: ChatStreamingEventEffectsContext
): void {
  const clientRequest =
    event.payload.kind === 'turn-context' && event.payload.turn === 1
      ? context.getPendingClientRequest(sessionId)
      : null

  if (event.payload.kind === 'turn-context' && event.payload.turn === 1) {
    context.setPendingClientRequest(sessionId, null)
    if (shouldSyncRuntimeModelToSession(event.payload.roleRuntimeModel)) {
      context.onRuntimeModelFallback?.(event.payload.roleRuntimeModel, sessionId)
    }
  }

  context.updateSession(sessionId, (session) =>
    applyDebugPayloadToSession(session, event.payload, clientRequest)
  )
}

export function applyCachedChatStreamEvent(
  sessionId: string,
  event: ChatStreamEvent,
  context: ChatStreamingEventEffectsContext
): void {
  switch (event.type) {
    case 'reasoning':
      context.updateSession(sessionId, (session) =>
        applyReasoningDeltaToSession(session, event.payload)
      )
      return
    case 'tool-call':
      context.updateSession(sessionId, (session) => applyToolCallToSession(session, event.payload))
      return
    case 'tool-result':
      context.onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sessionId)
      context.updateSession(sessionId, (session) =>
        applyToolResultToSession(session, event.payload)
      )
      return
    case 'worker-thread':
      context.updateSession(sessionId, (session) =>
        applyWorkerThreadEventToSession(session, event.payload)
      )
      return
    case 'notice':
      context.updateSession(sessionId, (session) => applyNoticeToSession(session, event))
      return
    case 'debug':
      applyDebugEvent(sessionId, event, context)
      return
    case 'state':
      applyStreamStateEvent(sessionId, event.payload, context, false)
      return
    case 'end':
      context.flushPendingTextDelta(sessionId, true)
      context.getPendingStreamState(sessionId).pendingStreamEnd = true
      context.finalizePendingStop(sessionId)
      return
    case 'error': {
      const appError = AppError.from(event.payload, 'IPC')
      context.updateSession(sessionId, (session) =>
        applyStreamErrorToSession(
          session,
          formatChatErrorMessage(appError, context.locale, {
            didRetry: isPresent(session.runtime.connectionRetryAttempt),
          })
        )
      )
      context.markSessionStreaming(sessionId, false)
      context.clearPendingStreamState(sessionId)
      return
    }
  }
}

export function applyLiveChatStreamEvent(
  sessionId: string,
  event: ChatStreamEvent,
  context: ChatStreamingEventEffectsContext
): void {
  if (!context.isSessionStreaming(sessionId)) {
    return
  }

  switch (event.type) {
    case 'reasoning':
      context.flushPendingTextDelta(sessionId, true)
      context.updateSession(sessionId, (session) =>
        applyReasoningDeltaToSession(session, event.payload)
      )
      return
    case 'tool-call':
      context.flushPendingTextDelta(sessionId, true)
      context.updateSession(sessionId, (session) => applyToolCallToSession(session, event.payload))
      return
    case 'tool-result':
      context.flushPendingTextDelta(sessionId, true)
      context.onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sessionId)
      context.updateSession(sessionId, (session) =>
        applyToolResultToSession(session, event.payload)
      )
      return
    case 'worker-thread':
      context.flushPendingTextDelta(sessionId, true)
      context.updateSession(sessionId, (session) =>
        applyWorkerThreadEventToSession(session, event.payload)
      )
      return
    case 'notice':
      context.flushPendingTextDelta(sessionId, true)
      context.updateSession(sessionId, (session) => applyNoticeToSession(session, event))
      return
    case 'debug':
      context.flushPendingTextDelta(sessionId, true)
      applyDebugEvent(sessionId, event, context)
      return
    case 'state':
      applyStreamStateEvent(sessionId, event.payload, context, true)
      return
    case 'end':
      context.flushPendingTextDelta(sessionId, true)
      context.getPendingStreamState(sessionId).pendingStreamEnd = true
      context.finalizePendingStop(sessionId)
      return
    case 'error': {
      const appError = AppError.from(event.payload, 'IPC')
      context.flushPendingTextDelta(sessionId, true)
      context.updateSession(sessionId, (session) =>
        applyStreamErrorToSession(
          session,
          formatChatErrorMessage(appError, context.locale, {
            didRetry: isPresent(session.runtime.connectionRetryAttempt),
          })
        )
      )
      context.markSessionStreaming(sessionId, false)
      context.clearPendingStreamState(sessionId)
      return
    }
  }
}

function applyStreamStateEvent(
  sessionId: string,
  payload: StreamStatePayload,
  context: ChatStreamingEventEffectsContext,
  flushBeforeApply: boolean
): void {
  if (flushBeforeApply && !context.isSessionStreaming(sessionId)) {
    return
  }

  if (payload.kind === 'done') {
    context.flushPendingTextDelta(sessionId, true)
    context.getPendingStreamState(sessionId).pendingDonePayload = payload
    context.finalizePendingStop(sessionId)
    return
  }

  if (payload.kind === 'retrying-turn') {
    context.flushPendingTextDelta(sessionId, true)
    context.updateSession(sessionId, (session) => applyStreamStateToSession(session, payload).session)
    context.clearPendingStreamState(sessionId)
    return
  }

  if (flushBeforeApply) {
    context.flushPendingTextDelta(sessionId, true)
  }

  let shouldStop = false
  context.updateSession(sessionId, (session) => {
    const result = applyStreamStateToSession(session, payload)
    shouldStop = !!result.shouldStopStreaming
    return result.session
  })

  if (shouldStop) {
    context.markSessionStreaming(sessionId, false)
    context.clearPendingStreamState(sessionId)
  }
}
