import type { ToolCategoryId } from '@velaros-ai/core/types'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

const WorkspaceEnvelopeStatus = {
  Accepted: 'accepted',
  Running: 'running',
  Completed: 'completed',
  Failed: 'failed',
  Timeout: 'timeout',
  Rejected: 'rejected',
  Cancelled: 'cancelled',
} as const

type WorkspaceEnvelopeStatusValue =
  (typeof WorkspaceEnvelopeStatus)[keyof typeof WorkspaceEnvelopeStatus]

const WorkspaceInstanceStatus = {
  Idle: 'idle',
  Ready: 'ready',
  Running: 'running',
  Blocked: 'blocked',
  Suspended: 'suspended',
} as const

type WorkspaceInstanceStatusValue =
  (typeof WorkspaceInstanceStatus)[keyof typeof WorkspaceInstanceStatus]

const WorkspaceRunStatus = {
  Idle: 'idle',
  Running: 'running',
  Blocked: 'blocked',
  AwaitingInput: 'awaiting-input',
  Suspended: 'suspended',
  Interrupted: 'interrupted',
  Completed: 'completed',
  Failed: 'failed',
} as const

type WorkspaceRunStatusValue = (typeof WorkspaceRunStatus)[keyof typeof WorkspaceRunStatus]

type WorkspaceEnvelopeVerb = 'delegate' | 'notify' | 'query'
type WorkspaceEnvelopePriority = 'interrupt' | 'high' | 'normal' | 'background'
type WorkspaceRunKind = 'principal' | 'background'
type WorkspaceCrewExecutionTaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted'

interface WorkspaceArtifactHandle {
  artifactId: string
  kind: string
  label: string
  ref: string
}

interface WorkspaceEnvelopeToolScope {
  toolNames?: readonly string[]
  toolCategories?: readonly ToolCategoryId[]
}

interface WorkspaceEnvelopeConstraints {
  readonly: boolean
  toolScope?: WorkspaceEnvelopeToolScope
  maxTurns?: number
  deadlineMs?: number
  idempotencyKey?: string
  needsPrincipal?: boolean
}

interface WorkspaceEnvelope {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  verb: WorkspaceEnvelopeVerb
  priority: WorkspaceEnvelopePriority
  correlationId: string
  causationChain: string[]
  prompt: string
  contextRefs: WorkspaceArtifactHandle[]
  constraints: WorkspaceEnvelopeConstraints
}

interface WorkspaceEnvelopeResult {
  envelopeId: string
  correlationId: string
  status: WorkspaceEnvelopeStatusValue
  summary: string
  artifacts: WorkspaceArtifactHandle[]
  error?: {
    code: string
    message: string
  }
}

interface WorkspaceInstance {
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  root: Nullable<string>
  label: string
  parentCrewSessionId: string
  laneSourceSessionId: string
  status: WorkspaceInstanceStatusValue
  createdAt: number
  updatedAt: number
}

interface WorkspaceInstanceRegistrationInput {
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  root: Nullable<string>
  label: string
  parentCrewSessionId: string
  laneSourceSessionId: string
  status?: WorkspaceInstanceStatusValue
  runId?: string
  runKind?: WorkspaceRunKind
  title?: string
  transcriptRef?: string
  debugRef?: string
  artifactRefs?: WorkspaceArtifactHandle[]
}

interface AgentRunRecord {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: WorkspaceRunKind
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  title: string
  runStatus: WorkspaceRunStatusValue
  lastEnvelopeStatus: Nullable<WorkspaceEnvelopeStatusValue>
  createdAt: number
  updatedAt: number
  transcriptRef: string
  debugRef: string
  artifactRefs: WorkspaceArtifactHandle[]
}

interface AgentRunWorkspaceGroup {
  parentCrewSessionId: string
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  runs: AgentRunRecord[]
}

interface WorkspaceInstancePresence {
  instanceId: string
  label: string
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  status: WorkspaceInstanceStatusValue
  mailboxDepth: number
  runId: Nullable<string>
  runKind: Nullable<WorkspaceRunKind>
  runStatus: Nullable<WorkspaceRunStatusValue>
  lastEnvelopeStatus: Nullable<WorkspaceEnvelopeStatusValue>
  updatedAt: number
}

interface WorkspaceCrewPresenceSnapshot {
  parentCrewSessionId: string
  instances: WorkspaceInstancePresence[]
}

interface WorkspaceCrewDebugEvent {
  eventId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: Nullable<string>
  runId: Nullable<string>
  envelopeId: Nullable<string>
  correlationId: Nullable<string>
  causationChain: string[]
  sequence: number
  timestamp: number
  kind: string
  payload: Record<string, unknown>
}

type WorkspaceCrewDebugScope =
  | { kind: 'crew' }
  | { kind: 'instance'; instanceId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'envelope'; envelopeId: string }

interface WorkspaceEnvelopeDebugEntry {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  verb: WorkspaceEnvelopeVerb
  priority: WorkspaceEnvelopePriority
  correlationId: string
  causationChain: string[]
  deadlineMs: Nullable<number>
  idempotencyKey: Nullable<string>
  status: WorkspaceEnvelopeStatusValue
  executionTaskStatus: WorkspaceCrewExecutionTaskStatus
  payloadSummary: {
    promptPreview: string
    contextRefCount: number
    readonly: boolean
  }
  future: Nullable<WorkspaceCrewDeadlineFutureSnapshot>
  result: Nullable<WorkspaceEnvelopeResult>
}

interface WorkspaceWaitForGraphSnapshot {
  edges: Array<{
    fromInstanceId: string
    toInstanceId: string
    envelopeId: string
    correlationId: string
  }>
}

interface WorkspaceCrewDeadlineFutureSnapshot {
  envelopeId: string
  correlationId: string
  fromInstanceId: string
  toInstanceId: string
  deadlineAt: number
  state: 'pending' | 'resolved'
  resultStatus: Nullable<WorkspaceEnvelopeStatusValue>
}

interface WorkspaceCrewDeadlineSnapshot {
  pendingCount: number
  nextDeadlineAt: Nullable<number>
  futures: WorkspaceCrewDeadlineFutureSnapshot[]
}

interface WorkspaceCrewLeaseSnapshot {
  leases: Array<Record<string, unknown>>
}

interface WorkspaceCrewReaperSnapshot {
  deadlinePendingCount: number
  idleSuspendPendingCount: number
  pendingCleanupCount: number
  activeRunCount: number
  blockedRunCount: number
  suspendedRunCount: number
  interruptedRunCount: number
  cancellableEnvelopeCount: number
  terminalEnvelopeCount: number
}

interface WorkspaceToolSpaceDebugSnapshot {
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
}

interface CrewDebugSnapshot {
  parentCrewSessionId: string
  selectedScope: WorkspaceCrewDebugScope
  instances: WorkspaceInstance[]
  runs: AgentRunRecord[]
  envelopes: WorkspaceEnvelopeDebugEntry[]
  waitForGraph: WorkspaceWaitForGraphSnapshot
  deadlineSnapshot: WorkspaceCrewDeadlineSnapshot
  reaperSnapshot: WorkspaceCrewReaperSnapshot
  leaseSnapshot: WorkspaceCrewLeaseSnapshot
  toolSpaceSnapshot: WorkspaceToolSpaceDebugSnapshot[]
  events: WorkspaceCrewDebugEvent[]
}

interface WorkspaceCrewEnvelopeRequest {
  targetInstanceId: string
  verb: WorkspaceEnvelopeVerb
  prompt: string
  readonly: boolean
  priority?: WorkspaceEnvelopePriority
  deadlineMs: number
  idempotencyKey: string
  contextRefs: WorkspaceArtifactHandle[]
}

type WorkspaceCrewDelegateRequest = WorkspaceCrewEnvelopeRequest & {
  verb: Extract<WorkspaceEnvelopeVerb, 'delegate'>
}

interface WorkspaceCrewToolContext {
  isPrincipal: () => boolean
  listInstances: () => WorkspaceInstance[]
  submit: (input: WorkspaceCrewEnvelopeRequest) => Promise<WorkspaceEnvelopeResult>
  delegate: (input: WorkspaceCrewDelegateRequest) => Promise<WorkspaceEnvelopeResult>
}

function isTerminalWorkspaceEnvelopeStatus(status: WorkspaceEnvelopeStatusValue): boolean {
  switch (status) {
    case WorkspaceEnvelopeStatus.Completed:
    case WorkspaceEnvelopeStatus.Failed:
    case WorkspaceEnvelopeStatus.Timeout:
    case WorkspaceEnvelopeStatus.Rejected:
    case WorkspaceEnvelopeStatus.Cancelled:
      return true
    case WorkspaceEnvelopeStatus.Accepted:
    case WorkspaceEnvelopeStatus.Running:
      return false
  }
}

function mapWorkspaceEnvelopeStatusToExecutionTaskStatus(
  status: WorkspaceEnvelopeStatusValue
): WorkspaceCrewExecutionTaskStatus {
  switch (status) {
    case WorkspaceEnvelopeStatus.Accepted:
      return 'pending'
    case WorkspaceEnvelopeStatus.Running:
      return 'running'
    case WorkspaceEnvelopeStatus.Completed:
      return 'completed'
    case WorkspaceEnvelopeStatus.Cancelled:
      return 'aborted'
    case WorkspaceEnvelopeStatus.Failed:
    case WorkspaceEnvelopeStatus.Timeout:
    case WorkspaceEnvelopeStatus.Rejected:
      return 'failed'
  }
}

export {
  isTerminalWorkspaceEnvelopeStatus,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceStatus,
  WorkspaceRunStatus,
}
export type {
  AgentRunRecord,
  AgentRunWorkspaceGroup,
  CrewDebugSnapshot,
  WorkspaceArtifactHandle,
  WorkspaceCrewDeadlineFutureSnapshot,
  WorkspaceCrewDeadlineSnapshot,
  WorkspaceCrewDebugEvent,
  WorkspaceCrewDebugScope,
  WorkspaceCrewDelegateRequest,
  WorkspaceCrewEnvelopeRequest,
  WorkspaceCrewExecutionTaskStatus,
  WorkspaceCrewLeaseSnapshot,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceCrewReaperSnapshot,
  WorkspaceCrewToolContext,
  WorkspaceEnvelope,
  WorkspaceEnvelopeConstraints,
  WorkspaceEnvelopeDebugEntry,
  WorkspaceEnvelopePriority,
  WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatusValue,
  WorkspaceEnvelopeToolScope,
  WorkspaceEnvelopeVerb,
  WorkspaceInstance,
  WorkspaceInstancePresence,
  WorkspaceInstanceRegistrationInput,
  WorkspaceInstanceStatusValue,
  WorkspaceRunKind,
  WorkspaceRunStatusValue,
  WorkspaceToolSpaceDebugSnapshot,
  WorkspaceWaitForGraphSnapshot,
}
