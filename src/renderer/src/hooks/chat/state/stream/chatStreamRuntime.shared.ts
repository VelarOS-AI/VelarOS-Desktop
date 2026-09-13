import { isFiniteNumber, isPresent, isTrue, toNullable } from '@velaros-ai/core'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import type {
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatRuntimeState,
  ChatSession,
  ChatTraceEvent,
  ChatTraceEventKind,
} from '@hooks/chat'

import { appendTraceEvent, createTraceEvent } from '../session/chatSessionState'

export interface ChatStreamSessionUpdateResult {
  session: ChatSession
  shouldStopStreaming?: boolean
}

type TracePayload = Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'>
interface ChatMessageRunMarkerTurnMeta {
  turnCount: Nullable<number>
  turnKind: Nullable<ChatMessageRunMarkerTurnKind>
}

function clearPendingRuntimeState(): Pick<
  ChatRuntimeState,
  | 'awaitingConfirmationId'
  | 'awaitingConfirmationExecutionId'
  | 'awaitingConfirmationMessage'
  | 'awaitingConfirmationDetail'
  | 'awaitingConfirmationUserActionCards'
  | 'awaitingInputExecutionId'
  | 'awaitingInputQuestion'
  | 'connectionRetryAttempt'
  | 'connectionRetryMaxAttempts'
  | 'connectionRetryMessage'
> {
  return {
    awaitingConfirmationId: null,
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingConfirmationDetail: null,
    awaitingConfirmationUserActionCards: [],
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
  }
}

/** 把补丁合并进运行态；停止中的会话保持 stopping，不被中途到达的补丁改回别的状态。 */
function mergeRuntimePatch(
  runtime: ChatRuntimeState,
  runtimePatch: Partial<ChatRuntimeState>
): ChatRuntimeState {
  const merged: ChatRuntimeState = { ...runtime, ...runtimePatch }
  if (runtime.status === 'stopping') merged.status = 'stopping'
  return merged
}

export function createRuntimeUpdatedSession(
  session: ChatSession,
  runtimePatch: Partial<ChatRuntimeState>
): ChatSession {
  return {
    ...session,
    updatedAt: Date.now(),
    runtime: mergeRuntimePatch(session.runtime, runtimePatch),
  }
}

export function createStoppedSession(
  session: ChatSession,
  runtimePatch: Partial<ChatRuntimeState>
): ChatSession {
  return {
    ...session,
    isStreaming: false,
    updatedAt: Date.now(),
    runtime: mergeRuntimePatch(session.runtime, { ...clearPendingRuntimeState(), ...runtimePatch }),
  }
}

export function clearConnectionRetryState(session: ChatSession): ChatSession {
  if (
    !isPresent(session.runtime.connectionRetryAttempt) &&
    !isPresent(session.runtime.connectionRetryMaxAttempts) &&
    !isPresent(session.runtime.connectionRetryMessage)
  )
    return session

  return createRuntimeUpdatedSession(session, {
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
  })
}

export function appendSessionTrace(
  session: ChatSession,
  kind: ChatTraceEventKind,
  payload: TracePayload = {}
): ChatSession {
  return {
    ...session,
    trace: appendTraceEvent(session.trace, createTraceEvent(kind, payload)),
  }
}

export function getRunMarkerTurnMeta(
  session: ChatSession,
  status: ChatMessageRunMarkerStatus
): ChatMessageRunMarkerTurnMeta {
  if (status === 'completed' && session.runtime.completedTurns > 0)
    return {
      turnCount: session.runtime.completedTurns,
      turnKind: 'totalTurns',
    }

  if (session.runtime.activeTurn && session.runtime.activeTurn > 0)
    return {
      turnCount: session.runtime.activeTurn,
      turnKind: 'turn',
    }

  if (session.runtime.completedTurns > 0)
    return {
      turnCount: session.runtime.completedTurns,
      turnKind: 'totalTurns',
    }

  return {
    turnCount: null,
    turnKind: null,
  }
}

function findLastAssistantMessage(
  session: ChatSession
): ChatSession['messages'][number] | undefined {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index]
    if (message?.role === 'assistant') return message
  }

  return undefined
}

export function setLastAssistantMessageRunMarker(
  session: ChatSession,
  status: ChatMessageRunMarkerStatus,
  detail?: LooseOptional<string>,
  turnMeta: ChatMessageRunMarkerTurnMeta = {
    turnCount: null,
    turnKind: null,
  }
): ChatSession {
  const lastAssistantMessage = findLastAssistantMessage(session)

  if (!lastAssistantMessage) return session

  const normalizedDetail = readStringScalar(detail)
  const timestamp = isFiniteNumber(session.runtime.lastRunFinishedAt)
    ? session.runtime.lastRunFinishedAt
    : Date.now()
  const startedAt =
    isFiniteNumber(session.runtime.lastRunStartedAt) &&
    session.runtime.lastRunStartedAt <= timestamp
      ? session.runtime.lastRunStartedAt
      : undefined
  const nextMarker = {
    messageId: lastAssistantMessage.id,
    status,
    detail: normalizedDetail,
    turnCount: isFiniteNumber(turnMeta.turnCount) ? turnMeta.turnCount : null,
    turnKind: toNullable(turnMeta.turnKind),
    startedAt,
    durationMs: isFiniteNumber(startedAt) ? timestamp - startedAt : undefined,
    goalMode: isTrue(session.goalMode),
    goalStatus: session.runtime.goalStatus,
    verification: session.runtime.verification,
    timestamp,
  }
  const existingIndex = session.messageRunMarkers.findIndex(
    (marker) => marker.messageId === lastAssistantMessage.id
  )

  if (existingIndex >= 0) {
    const currentMarker = session.messageRunMarkers[existingIndex]

    if (currentMarker.status === 'aborted' && nextMarker.status === 'completed') return session

    if (
      currentMarker.status === nextMarker.status &&
      currentMarker.detail === nextMarker.detail &&
      currentMarker.turnCount === nextMarker.turnCount &&
      currentMarker.turnKind === nextMarker.turnKind &&
      currentMarker.startedAt === nextMarker.startedAt &&
      currentMarker.durationMs === nextMarker.durationMs &&
      currentMarker.goalMode === nextMarker.goalMode &&
      currentMarker.goalStatus === nextMarker.goalStatus &&
      currentMarker.verification === nextMarker.verification
    )
      return session

    return {
      ...session,
      messageRunMarkers: session.messageRunMarkers.map((marker, index) =>
        index === existingIndex ? nextMarker : marker
      ),
    }
  }

  return {
    ...session,
    messageRunMarkers: [...session.messageRunMarkers, nextMarker],
  }
}

export function getCompletedRuntimeStatus(session: ChatSession): ChatRuntimeState['status'] {
  return session.runtime.status === 'running' || session.runtime.status === 'stopping'
    ? 'completed'
    : session.runtime.status
}
