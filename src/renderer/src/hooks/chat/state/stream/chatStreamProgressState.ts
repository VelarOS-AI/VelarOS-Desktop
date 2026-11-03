import type {
  StreamAbortedPayload,
  StreamContextUsageEstimatePayload,
  StreamDonePayload,
  StreamPhasePayload,
  StreamReconnectingPayload,
  StreamTurnEndPayload,
  StreamTurnStartPayload,
  StreamUsageTelemetryPayload,
} from '@velaros/ipc/protocol'

import { isPresent, toNullable } from '@velaros-ai/velaros/core'

import { type ChatSession, type ChatTraceEvent } from '@/hooks/chat/runtime/hooks/useChat/index'

import { updateUsageLedger } from '../session/chatUsageLedger'

import {
  applyStreamErrorToSession,
  markRunningToolCallsFinishedOnInterrupt,
} from './chatStreamFailureState'
import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createRuntimeUpdatedSession,
  createStoppedSession,
  getCompletedRuntimeStatus,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'

export function applyPhaseState(
  session: ChatSession,
  payload: StreamPhasePayload
): ChatStreamSessionUpdateResult {
  return {
    session: createRuntimeUpdatedSession(session, {
      status: 'running',
      teamPhase: payload.teamPhase ?? session.runtime.teamPhase,
      modelWait: payload.modelWait,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
    }),
  }
}

export function applyTurnStartState(
  session: ChatSession,
  payload: StreamTurnStartPayload
): ChatStreamSessionUpdateResult {
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        teamPhase: 'requesting-model',
        modelWait: undefined,
        activeTurn: payload.turn ?? session.runtime.activeTurn,
        connectionRetryAttempt: null,
        connectionRetryMaxAttempts: null,
        connectionRetryMessage: null,
      }),
      'turn-start',
      {
        turn: payload.turn,
      }
    ),
  }
}

export function applyUsageTelemetryState(
  session: ChatSession,
  payload: StreamUsageTelemetryPayload
): ChatStreamSessionUpdateResult {
  return {
    session: createRuntimeUpdatedSession(session, {
      usageTelemetry: updateUsageLedger(session.runtime.usageTelemetry, payload),
    }),
  }
}

export function applyContextUsageEstimateState(
  session: ChatSession,
  payload: StreamContextUsageEstimatePayload
): ChatStreamSessionUpdateResult {
  // 逐项取：恢复日志里旧版本写下的同类事件多带的字段不进会话状态。
  const {
    turn,
    model,
    estimatedTokens,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    percent,
    timestamp,
  } = payload
  const usage: Omit<StreamContextUsageEstimatePayload, 'kind'> = {
    turn,
    model,
    estimatedTokens,
    contextWindow,
    usableContextWindow,
    reservedOutputTokens,
    percent,
    timestamp,
  }
  if (payload.contextWindowEstimated) usage.contextWindowEstimated = true

  return {
    session: createRuntimeUpdatedSession(session, {
      lastContextUsageEstimate: usage,
    }),
  }
}

export function applyTurnEndState(
  session: ChatSession,
  payload: StreamTurnEndPayload
): ChatStreamSessionUpdateResult {
  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        teamPhase: session.runtime.teamPhase,
        activeTurn: null,
        completedTurns: payload.turn ?? session.runtime.completedTurns,
        modelWait: undefined,
        connectionRetryAttempt: null,
        connectionRetryMaxAttempts: null,
        connectionRetryMessage: null,
      }),
      'turn-end',
      {
        turn: payload.turn,
      }
    ),
  }
}

export function applyReconnectingState(
  session: ChatSession,
  payload: StreamReconnectingPayload
): ChatStreamSessionUpdateResult {
  // 重连总次数可缺席（服务商没给上限时是无限重连）：缺席即 null，不沿用上一次的上限——
  // 沿用会让 UI 显示「3/5」这种由两次不同重连拼出来的假进度。
  const maxAttempts = toNullable(payload.maxAttempts)
  const errorMessage = payload.message?.trim() || null

  const reconnectingTracePayload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
  if (isPresent(session.runtime.activeTurn)) {
    reconnectingTracePayload.turn = session.runtime.activeTurn
  }
  if (isPresent(errorMessage)) {
    reconnectingTracePayload.summary = errorMessage
  }

  return {
    session: appendSessionTrace(
      createRuntimeUpdatedSession(session, {
        status: 'running',
        connectionRetryAttempt: payload.attempt,
        connectionRetryMaxAttempts: maxAttempts,
        connectionRetryMessage: errorMessage,
        modelWait: undefined,
      }),
      'reconnecting',
      reconnectingTracePayload
    ),
  }
}

export function applyAbortedState(
  session: ChatSession,
  payload: StreamAbortedPayload
): ChatStreamSessionUpdateResult {
  // 完成回执已提交后，迟到的重复停止通知不能改写这一轮的结局。
  if (session.runtime.status === 'completed') return { session, shouldStopStreaming: true }
  const summary = payload.message
  const turnMeta = getRunMarkerTurnMeta(session, 'aborted')

  const stoppedSession = createStoppedSession(session, {
    status: 'aborted',
    teamPhase: null,
    activeTurn: null,
    lastError: payload.message ?? session.runtime.lastError,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(stoppedSession, 'aborted', summary, turnMeta),
    'aborted',
    {
      summary,
    }
  )

  return {
    shouldStopStreaming: true,
    session: markRunningToolCallsFinishedOnInterrupt(
      traceSession,
      summary ?? session.runtime.lastError ?? ''
    ),
  }
}

export function applyDoneState(
  session: ChatSession,
  payload: StreamDonePayload
): ChatStreamSessionUpdateResult {
  const finishedAt = Date.now()
  const turnMeta = getRunMarkerTurnMeta(session, 'completed')
  const stoppedSession = createStoppedSession(session, {
    activeTurn: null,
    goalStatus: payload.goalStatus,
    status: getCompletedRuntimeStatus(session),
    teamPhase: 'completed',
    lastRunFinishedAt: session.runtime.lastRunFinishedAt ?? finishedAt,
  })
  const completedSessionBase =
    getCompletedRuntimeStatus(session) === 'completed'
      ? setLastAssistantMessageRunMarker(stoppedSession, 'completed', payload.message, turnMeta)
      : stoppedSession

  const doneTracePayload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
  if (isPresent(payload.message)) {
    doneTracePayload.summary = payload.message
  }

  return {
    shouldStopStreaming: true,
    session: appendSessionTrace(completedSessionBase, 'done', doneTracePayload),
  }
}

export function applyStreamEndToSession(
  session: ChatSession,
  interruptionMessage: string
): ChatSession {
  // 传输关闭本身不证明运行完成；取消回执仍由 stopping 屏障处理。
  if (session.runtime.status === 'running' || session.runtime.status === 'stopping')
    return applyStreamErrorToSession(session, interruptionMessage)

  // 已有终态或等待交互是权威状态，关闭传输不能清掉仍可回答的卡片。
  return { ...session, isStreaming: false }
}
