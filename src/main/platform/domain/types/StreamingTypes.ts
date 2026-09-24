import type {
  ChatStreamEvent,
  ChatStreamSnapshotItem,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'

export interface RecoveryState {
  version: 1
  sourceSessionId: string
  latestSequence: number
  acknowledgedSequence: number
  isStreaming: boolean
  items: ChatStreamSnapshotItem[]
}

export type RecoveryOperation =
  { kind: 'start' } | { kind: 'delta'; text: string } | { kind: 'event'; event: ChatStreamEvent }

export interface PendingOperation {
  operation: RecoveryOperation
  resolve: (sequence: number) => void
  reject: (error: unknown) => void
}

export interface RecoveryLane {
  writable: boolean
  sourceSessionId: string
  state: Promise<RecoveryState>
  tail: Promise<void>
  pending: PendingOperation[]
  timer: Nullable<TimerLease>
  closed: boolean
  failure: unknown
}

export interface StreamRecoveryOptions {
  pathOf(sessionId: string): string
  sessionsRoot(): string
  reportError(error: unknown, sessionId: string): void
  batchDelayMs?: number
}
export type StreamStateOpaqueKind =
  'usage-telemetry' | 'context-usage-estimate' | 'awaiting-confirmation'
export type StreamStateCheckedPayload = Exclude<StreamStatePayload, { kind: StreamStateOpaqueKind }>
