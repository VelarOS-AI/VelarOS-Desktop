import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { isFiniteNumber, isTrue, toNullable } from '@velaros-ai/velaros/core'
import { readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import {
  type ChatMessageRunMarkerStatus,
  type ChatMessageRunMarkerTurnKind,
  type ChatRuntimeState,
  type ChatSession,
  type ChatTraceEvent,
  type ChatTraceEventKind,
} from '@/hooks/chat/runtime/hooks/useChat/index'

import { appendTraceEvent, createTraceEvent } from '../session/chatSessionTraceState'

export interface ChatStreamSessionUpdateResult {
  session: ChatSession
  shouldStopStreaming?: boolean
  /** 继续接收模型说明或回答后的输出；开流不代表等待交互已经结束。 */
  shouldResumeStreaming?: boolean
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
  | 'awaitingInputExecutionId'
  | 'awaitingInputQuestion'
  | 'connectionRetryAttempt'
  | 'connectionRetryMaxAttempts'
  | 'connectionRetryMessage'
  | 'modelWait'
> {
  return {
    awaitingConfirmationId: null,
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
    modelWait: undefined,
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
    // 本轮尚未输出时不能退回上一轮的助手消息；引导消息不构成新轮边界。
    if (message && isConversationTurnInputMessage(message)) return undefined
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
    verification: session.runtime.verification,
    messageId: lastAssistantMessage.id,
    status,
    detail: normalizedDetail,
    turnCount: isFiniteNumber(turnMeta.turnCount) ? turnMeta.turnCount : null,
    turnKind: toNullable(turnMeta.turnKind),
    startedAt,
    durationMs: isFiniteNumber(startedAt) ? timestamp - startedAt : undefined,
    goalMode: isTrue(session.goalMode),
    goalStatus: session.runtime.goalStatus,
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
