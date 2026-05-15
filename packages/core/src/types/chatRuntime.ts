import type { ErrorCode } from '../error'

import type { TeamExecutionPhase } from './team'

export interface StreamPhasePayload {
  kind: 'phase'
  teamPhase: TeamExecutionPhase
}

export interface StreamContextCompactionPayload {
  kind: 'context-compaction'
  turn: number
  estimatedTokensBefore: number
  estimatedTokensAfter: number
  percentBefore: number
  percentAfter: number
  removedMessages: number
  passes: number
  targetPercent: number
}

export interface StreamTurnStartPayload {
  kind: 'turn-start'
  turn: number
}

export interface StreamTurnEndPayload {
  kind: 'turn-end'
  turn: number
}

export interface StreamReconnectingPayload {
  kind: 'reconnecting'
  attempt: number
  maxAttempts?: number | null
  message?: string | null
}

export interface StreamDonePayload {
  kind: 'done'
  message?: string
}

export interface StreamAbortedPayload {
  kind: 'aborted'
  message: string
  executionId?: string
  code?: ErrorCode
}

export interface StreamErrorPayload {
  kind: 'error'
  message: string
  code?: ErrorCode
}

export interface StreamMaxStepsPayload {
  kind: 'max-steps'
  steps: number
  message?: string
}

export interface StreamAwaitingConfirmationPayload {
  kind: 'awaiting-confirmation'
  executionId: string
  confirmationMessage: string
}

export interface StreamAwaitingInputPayload {
  kind: 'awaiting-input'
  executionId: string
  question: string
}

export type ChatRuntimeEvent =
  | StreamPhasePayload
  | StreamContextCompactionPayload
  | StreamTurnStartPayload
  | StreamTurnEndPayload
  | StreamReconnectingPayload
  | StreamDonePayload
  | StreamAbortedPayload
  | StreamErrorPayload
  | StreamMaxStepsPayload
  | StreamAwaitingConfirmationPayload
  | StreamAwaitingInputPayload

export type StreamStateKind = ChatRuntimeEvent['kind']
export type StreamStatePayload = ChatRuntimeEvent

export const ChatRuntimeEvents = {
  phase(teamPhase: TeamExecutionPhase): StreamPhasePayload {
    return {
      kind: 'phase',
      teamPhase,
    }
  },

  contextCompaction(
    payload: Omit<StreamContextCompactionPayload, 'kind'>
  ): StreamContextCompactionPayload {
    return {
      kind: 'context-compaction',
      ...payload,
    }
  },

  turnStart(turn: number): StreamTurnStartPayload {
    return {
      kind: 'turn-start',
      turn,
    }
  },

  turnEnd(turn: number): StreamTurnEndPayload {
    return {
      kind: 'turn-end',
      turn,
    }
  },

  reconnecting(
    attempt: number,
    maxAttempts?: number | null,
    message?: string | null
  ): StreamReconnectingPayload {
    return {
      kind: 'reconnecting',
      attempt,
      maxAttempts: maxAttempts ?? null,
      message: message ?? null,
    }
  },

  done(message?: string): StreamDonePayload {
    return {
      kind: 'done',
      message,
    }
  },

  aborted(message: string, executionId?: string, code?: ErrorCode): StreamAbortedPayload {
    return {
      kind: 'aborted',
      message,
      executionId,
      code,
    }
  },

  error(message: string, code?: ErrorCode): StreamErrorPayload {
    return {
      kind: 'error',
      message,
      code,
    }
  },

  maxSteps(steps: number, message?: string): StreamMaxStepsPayload {
    return {
      kind: 'max-steps',
      steps,
      message,
    }
  },

  awaitingConfirmation(
    executionId: string,
    confirmationMessage: string
  ): StreamAwaitingConfirmationPayload {
    return {
      kind: 'awaiting-confirmation',
      executionId,
      confirmationMessage,
    }
  },

  awaitingInput(executionId: string, question: string): StreamAwaitingInputPayload {
    return {
      kind: 'awaiting-input',
      executionId,
      question,
    }
  },
} as const
