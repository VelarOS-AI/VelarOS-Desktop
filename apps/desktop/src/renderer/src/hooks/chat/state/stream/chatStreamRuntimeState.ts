import type { StreamStatePayload } from '@velaros-ai/core/types'

import type { ChatSession } from '@hooks/chat'

import { applyAwaitingConfirmationState, applyAwaitingInputState } from './chatStreamAwaitState'
import { applyErrorState, applyStreamErrorToSession } from './chatStreamFailureState'
import {
  applyAbortedState,
  applyContextUsageEstimateState,
  applyDoneState,
  applyPhaseState,
  applyReconnectingState,
  applyRetryingTurnState,
  applyStreamEndToSession,
  applyTurnEndState,
  applyTurnStartState,
  applyUsageTelemetryState,
} from './chatStreamProgressState'
import { type ChatStreamSessionUpdateResult } from './chatStreamRuntime.shared'

export function applyStreamStateToSession(
  session: ChatSession,
  payload: StreamStatePayload
): ChatStreamSessionUpdateResult {
  switch (payload.kind) {
    case 'phase':
      return applyPhaseState(session, payload)
    // agent 回合内的历史压缩仍会发这个事件，但治理状态的权威已整条搬进
    // `context-usage-estimate` 的 governance 投影，渲染层不再自持压缩状态机——原样放行。
    case 'context-compaction':
      return { session }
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
    case 'retrying-turn':
      return applyRetryingTurnState(session, payload)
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

export { applyStreamEndToSession, applyStreamErrorToSession }
