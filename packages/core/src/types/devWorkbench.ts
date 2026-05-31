export type DevWorkbenchRunStatus =
  | 'running'
  | 'awaiting-confirmation'
  | 'paused'
  | 'aborted'
  | 'completed'
  | 'failed'

export type DevWorkbenchRunPhase =
  | 'discover'
  | 'plan'
  | 'mutate'
  | 'verify'
  | 'repair'
  | 'review'
  | 'paused'

export type DevWorkbenchEventKind =
  | 'created'
  | 'user-command'
  | 'chat-dispatched'
  | 'trace'
  | 'status'
  | 'verification'
  | 'resume'
  | 'abort'
  | 'note'
  | 'error'

export interface DevWorkbenchRunRecord {
  id: string
  sessionId: string
  workspaceRoot: string
  objective: string
  status: DevWorkbenchRunStatus
  phase: DevWorkbenchRunPhase
  currentStep: string
  continuationBrief: string
  createdAt: number
  updatedAt: number
  completedAt: Nullable<number>
}

export interface DevWorkbenchEventRecord {
  id: string
  runId: string
  kind: DevWorkbenchEventKind
  title: string
  summary: Nullable<string>
  payload: Record<string, unknown>
  createdAt: number
}

export interface DevWorkbenchSnapshot {
  activeRun: Nullable<DevWorkbenchRunRecord>
  recentRuns: DevWorkbenchRunRecord[]
  events: DevWorkbenchEventRecord[]
  resumeBrief: Nullable<string>
}

export interface DevWorkbenchLedgerChangedEvent {
  schemaVersion: 1
  kind: 'velaros.devWorkbenchLedgerChanged'
  generatedAt: string
  workspaceRoot: string
  sessionId: string
  runId: string
  changeKind: 'run-created' | 'run-updated' | 'event-appended'
  run: DevWorkbenchRunRecord
  event: Nullable<DevWorkbenchEventRecord>
}

export interface DevWorkbenchCreateRunRequest {
  sessionId: string
  workspaceRoot: string
  objective: string
}

export type DevWorkbenchSnapshotScope = 'session' | 'workspace'

export interface DevWorkbenchSnapshotRequest {
  sessionId: string
  workspaceRoot: string
  runId?: string
  eventLimit?: number
  runLimit?: number
  scope?: DevWorkbenchSnapshotScope
}

export interface DevWorkbenchRunEventTailRequest extends DevWorkbenchSnapshotRequest {
  afterEventCreatedAt?: number
}

export interface DevWorkbenchRunEventTail {
  schemaVersion: 1
  kind: 'velaros.devWorkbenchRunEventTail'
  generatedAt: string
  request: DevWorkbenchRunEventTailRequest
  activeRun: Nullable<DevWorkbenchRunRecord>
  recentRuns: DevWorkbenchRunRecord[]
  events: DevWorkbenchEventRecord[]
  eventCount: number
  latestEventCreatedAt: Nullable<number>
  resumeBrief: Nullable<string>
  nextPollRequest: DevWorkbenchRunEventTailRequest
}

export interface DevWorkbenchAbortRunRequest {
  runId: string
  workspaceRoot: string
  reason?: LooseOptional<string>
  requestedBy?: LooseOptional<string>
}

export interface DevWorkbenchAbortRunResult {
  schemaVersion: 1
  kind: 'velaros.devWorkbenchRunAbortResult'
  generatedAt: string
  aborted: boolean
  run: DevWorkbenchRunRecord
  event: Nullable<DevWorkbenchEventRecord>
  nextActions: string[]
}

export interface DevWorkbenchAppendEventRequest {
  runId: string
  kind: DevWorkbenchEventKind
  title: string
  summary?: LooseOptional<string>
  payload?: Record<string, unknown>
}

export interface DevWorkbenchUpdateRunRequest {
  runId: string
  status?: DevWorkbenchRunStatus
  phase?: DevWorkbenchRunPhase
  currentStep?: string
  continuationBrief?: string
}
