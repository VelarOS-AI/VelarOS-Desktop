import type { ErrorCode } from '../error'

import type { ChatProviderId } from './system'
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

export type ChatContextUsageAccountingSource =
  | 'provider'
  | 'provider-count'
  | 'gateway-cost'
  | 'local-estimate'

export type ChatContextUsageAccountingConfidence = 'high' | 'medium' | 'low'

export type ChatContextEvidenceKind =
  | 'file-read'
  | 'file-change'
  | 'command-output'
  | 'verification'
  | 'artifact'
  | 'generic'

export type ChatContextEvidenceImportance = 'pinned' | 'high' | 'medium' | 'low'
export type ChatContextEvidenceFreshness = 'fresh' | 'stale' | 'unknown'
export type ChatContextEvidenceLifecycle =
  | 'active'
  | 'pinned'
  | 'consumed'
  | 'verified'
  | 'demoted'
  | 'stale'
  | 'reread-required'

export interface ChatContextEvidenceRecord {
  id: string
  toolCallId: string
  toolName: string
  kind: ChatContextEvidenceKind
  importance: ChatContextEvidenceImportance
  lifecycle: ChatContextEvidenceLifecycle
  createdAt: number
  summary: string
  path?: string | null
  revision?: string | null
  contentHash?: string | null
  excerpt?: string | null
  fullPayloadRef?: string | null
  freshness?: ChatContextEvidenceFreshness | null
  score?: number | null
  metadata?: Record<string, unknown>
}

export interface StreamUsageTelemetryPayload {
  kind: 'usage-telemetry'
  turn: number | null
  provider?: ChatProviderId | null
  model: string
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  reasoningTokens: number | null
  cachedInputTokens?: number | null
  costUsd?: number | null
  source: ChatContextUsageAccountingSource
  confidence: ChatContextUsageAccountingConfidence
  timestamp: number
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
  | StreamUsageTelemetryPayload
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

  usageTelemetry(
    payload: Omit<StreamUsageTelemetryPayload, 'kind' | 'timestamp'> & {
      timestamp?: number
    }
  ): StreamUsageTelemetryPayload {
    return {
      kind: 'usage-telemetry',
      timestamp: payload.timestamp ?? Date.now(),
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
