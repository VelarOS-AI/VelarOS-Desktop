import { isRunGuidanceMessage, type StreamStatePayload } from '@velaros/ipc/protocol'

import type { ChatSession } from '@hooks/chat'

import { applyAwaitingConfirmationState, applyAwaitingInputState } from './chatStreamAwaitState'
import { applyErrorState, applyStreamErrorToSession } from './chatStreamFailureState'
import {
  applyAbortedState,
  applyContextUsageEstimateState,
  applyDoneState,
  applyPhaseState,
  applyReconnectingState,
  applyStreamEndToSession,
  applyTurnEndState,
  applyTurnStartState,
  applyUsageTelemetryState,
} from './chatStreamProgressState'
import { type ChatStreamSessionUpdateResult } from './chatStreamRuntime.shared'
import { withoutConversationPreviews } from './chatStreamConversationState'

function reduceStreamStateToSession(
  session: ChatSession,
  payload: StreamStatePayload
): ChatStreamSessionUpdateResult {
  switch (payload.kind) {
    case 'input-applied': {
      const target = session.messages.find((message) => message.id === payload.inputId)
      // 运行中补充的消息被纳入才标「已纳入」；一轮的首条输入本来就属于这一轮，不加状态。
      if (target && !isRunGuidanceMessage(target)) return { session }
      return {
        session: {
          ...session,
          messages: session.messages.map((message) => message.id === payload.inputId
            ? { ...message, guidanceStatus: 'applied' } : message),
          runtime: target ? session.runtime : {
            ...session.runtime,
            unmatchedAppliedInputIds: [...new Set([...(session.runtime.unmatchedAppliedInputIds ?? []), payload.inputId])],
          },
        },
      }
    }
    case 'phase':
      return applyPhaseState(session, payload)
    case 'usage-telemetry':
      return applyUsageTelemetryState(session, payload)
    case 'context-usage-estimate':
      return applyContextUsageEstimateState(session, payload)
    case 'turn-start':
      return applyTurnStartState(session, payload)
    case 'turn-end':
      return applyTurnEndState(session, payload)
    case 'reconnecting':
      return applyReconnectingState(session, payload)
    // 整轮重试只出现在升级前留下的恢复日志里，当前运行时不再产生。
    case 'retrying-turn':
      return { session }
    case 'aborted':
      return applyAbortedState(session, payload)
    case 'awaiting-confirmation':
      return applyAwaitingConfirmationState(session, payload)
    case 'awaiting-input':
      return applyAwaitingInputState(session, payload)
    case 'error':
      return applyErrorState(session, payload)
    case 'done':
      return applyDoneState(session, payload)
  }
}

export function applyStreamStateToSession(session: ChatSession, payload: StreamStatePayload): ChatStreamSessionUpdateResult {
  const result = reduceStreamStateToSession(session, payload)
  if (payload.kind === 'done' || payload.kind === 'aborted' || payload.kind === 'error') {
    result.session = { ...result.session, messages: withoutConversationPreviews(result.session.messages) }
  }
  // 终态流帧可先于 worker 清理到达；停止中的可见终态由取消回执提交。
  if (session.runtime.status !== 'stopping') return result
  return {
    ...result,
    shouldStopStreaming: false,
    session: { ...result.session, runtime: { ...result.session.runtime, status: 'stopping' } },
  }
}

export { applyStreamEndToSession, applyStreamErrorToSession }
