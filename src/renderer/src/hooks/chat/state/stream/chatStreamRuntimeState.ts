import { isRunGuidanceMessage, type StreamStatePayload } from '@velaros/ipc/protocol'

import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'

import { isAwaitingInteractionRunStatus } from '../../runtime/models/chatRuntimeLifecycle'
import { applyInteractionAnswerToSession } from '../session/chatExecutionActions'

import { applyAwaitingConfirmationState, applyAwaitingInputState } from './chatStreamAwaitState'
import { withoutConversationPreviews } from './chatStreamConversationState'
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

/** 说运行正在跑的状态：主进程把 Platform 的 answer 投成 phase，之后才有回合开始与重连。 */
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
    case 'verification':
      return { session: { ...session, runtime: { ...session.runtime, verification: payload } } }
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
  // 停在等回答的会话收到运行在跑的状态：回答已经交上了，不管是卡片、输入框、hooks 还是别的入口交的。
  // 按卡上回答的同一个转换切回运行，再由应用器重新开流；只改运行态、流还停着，后面的卡片、脚本卡和
  // 正文都会被当成已停会话的迟到输入丢掉。
  const resumed =
    isAwaitingInteractionRunStatus(session.runtime.status) && RunningStateKinds.has(payload.kind)
  const result = reduceStreamStateToSession(
    resumed ? applyInteractionAnswerToSession(session) : session,
    payload
  )
  if (resumed) result.shouldResumeStreaming = true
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
