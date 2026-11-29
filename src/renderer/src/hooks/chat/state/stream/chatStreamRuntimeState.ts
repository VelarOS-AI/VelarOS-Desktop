import { isRunGuidanceMessage, type StreamStatePayload } from '@velaros/ipc/protocol'

import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'

import { isAwaitingInteractionRunStatus } from '../../runtime/models/chatRuntimeLifecycle'
import { applyInteractionAnswerToSession } from '../session/chatExecutionActions'

import { applyAwaitingConfirmationState, applyAwaitingInputState } from './chatStreamAwaitState'
import { withoutConversationPreviews } from './chatStreamConversationMessages'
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

/** 这些帧允许继续收正文，但只有带真实回答回执的 phase 可以清除等待交互。 */
const RunningStateKinds: ReadonlySet<StreamStatePayload['kind']> = new Set([
  'phase',
  'turn-start',
  'reconnecting',
])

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
          messages: session.messages.map((message) =>
            message.id === payload.inputId ? { ...message, guidanceStatus: 'applied' } : message
          ),
          runtime: target
            ? session.runtime
            : {
                ...session.runtime,
                unmatchedAppliedInputIds: [
                  ...new Set([
                    ...(session.runtime.unmatchedAppliedInputIds ?? []),
                    payload.inputId,
                  ]),
                ],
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
    case 'context-compacted':
      return {
        session: {
          ...session,
          runtime: {
            ...session.runtime,
            lastCompactionAt: Math.max(session.runtime.lastCompactionAt ?? 0, payload.timestamp),
          },
        },
      }
    case 'turn-start':
      return applyTurnStartState(session, payload)
    case 'turn-end':
      return applyTurnEndState(session, payload)
    case 'reconnecting':
      return applyReconnectingState(session, payload)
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

export function applyStreamStateToSession(
  session: ChatSession,
  payload: StreamStatePayload
): ChatStreamSessionUpdateResult {
  // 异步提问期间模型仍可解释问题；阶段变化只能恢复收流，不能替用户回答。
  const awaiting = isAwaitingInteractionRunStatus(session.runtime.status)
  const resumed = awaiting && payload.kind === 'phase' && !!payload.interactionResolved
  const result = reduceStreamStateToSession(
    resumed ? applyInteractionAnswerToSession(session) : session,
    payload
  )
  if (awaiting && RunningStateKinds.has(payload.kind)) {
    result.shouldResumeStreaming = true
    if (!resumed) {
      result.session = {
        ...result.session,
        isStreaming: true,
        runtime: {
          ...result.session.runtime,
          status: session.runtime.status,
          teamPhase: 'waiting-confirmation',
        },
      }
    }
  }
  if (payload.kind === 'done' || payload.kind === 'aborted' || payload.kind === 'error') {
    result.session = {
      ...result.session,
      messages: withoutConversationPreviews(result.session.messages),
    }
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
