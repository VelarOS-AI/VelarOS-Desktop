import type {
  SelfIterationEventRecord,
  SelfIterationRunPhase,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
  TeamExecutionPhase,
} from '@shared/types'

export interface TraceEventLike {
  id: string
  kind: string
  timestamp: number
  summary?: string
  toolName?: string
  toolCallId?: string
  error?: string
}

export type LedgerRuntimeStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'aborted'
  | 'failed'
  | 'max-steps'
  | 'awaiting-confirmation'
  | 'awaiting-input'

export type LedgerRuntimePhase = LooseOptional<TeamExecutionPhase>

const TERMINAL_RUN_STATUSES = new Set<SelfIterationRunStatus>(['aborted', 'completed', 'failed'])

export function isTerminalSelfIterationRun(run: Nullable<SelfIterationRunRecord>): boolean {
  return run ? TERMINAL_RUN_STATUSES.has(run.status) : false
}

export function mapLedgerRuntimeStatus(
  status: LedgerRuntimeStatus
): Nullable<SelfIterationRunStatus> {
  switch (status) {
    case 'running':
      return 'running'
    case 'awaiting-confirmation':
      return 'awaiting-confirmation'
    case 'awaiting-input':
    case 'max-steps':
      return 'paused'
    case 'aborted':
      return 'aborted'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'idle':
      return null
  }
}

export function mapLedgerRuntimePhase(phase: LedgerRuntimePhase): Nullable<SelfIterationRunPhase> {
  switch (phase) {
    case 'creating-task':
    case 'collecting-context':
    case 'building-prompt':
    case 'requesting-model':
    case 'preparing':
    case 'understanding':
    case 'researching':
      return 'discover'
    case 'planning':
      return 'plan'
    case 'executing':
    case 'executing-tool':
      return 'mutate'
    case 'verifying':
      return 'verify'
    case 'synthesizing':
    case 'completed':
      return 'review'
    case 'waiting-confirmation':
      return 'paused'
    case null:
    case undefined:
      return null
  }

  return null
}

export function buildSelfIterationContinuationBrief(
  run: SelfIterationRunRecord,
  trace: TraceEventLike[],
  latestUserInstruction?: string
): string {
  const recentTrace = trace
    .slice(-8)
    .map((event) => `- ${event.kind}: ${event.summary ?? event.toolName ?? event.error ?? '-'}`)
    .join('\n')
  const normalizedLatestInstruction = latestUserInstruction?.trim()

  return [
    `Self-iteration run: ${run.id}`,
    `Workspace: ${run.workspaceRoot}`,
    `Objective: ${run.objective}`,
    normalizedLatestInstruction && normalizedLatestInstruction !== run.objective
      ? `Latest user instruction: ${normalizedLatestInstruction}`
      : null,
    `Status: ${run.status}`,
    `Phase: ${run.phase}`,
    `Current step: ${run.currentStep || '-'}`,
    recentTrace ? `Recent trace:\n${recentTrace}` : 'Recent trace: none',
    'Resume by checking the current diff, continuing the smallest useful next step, and running relevant verification before reporting completion.',
  ]
    .filter((line): line is string => isPresent(line))
    .join('\n')
}

export function collectRecordedLedgerTraceIds(events: SelfIterationEventRecord[]): Set<string> {
  return new Set(
    events
      .map((event) => (isString(event.payload.traceId) ? event.payload.traceId : null))
      .filter((traceId): traceId is string => !!traceId)
  )
}
