import { isArray, isPlainObject } from '@velaros-ai/core'
import type { ExecutionTaskStatus } from '@velaros-ai/core/types'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

type CrewDebugEnvelopeStatus =
  | 'accepted'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timeout'
  | 'rejected'
  | 'cancelled'

type CrewDebugInstanceStatus = 'idle' | 'ready' | 'running' | 'blocked' | 'suspended'
type CrewDebugRunStatus =
  | 'idle'
  | 'running'
  | 'blocked'
  | 'awaiting-input'
  | 'suspended'
  | 'interrupted'
  | 'completed'
  | 'failed'

type CrewDebugRunKind = 'principal' | 'background'
type CrewDebugEnvelopeVerb = 'delegate' | 'notify' | 'query'
type CrewDebugEnvelopePriority = 'interrupt' | 'high' | 'normal' | 'background'

interface CrewDebugArtifactHandle {
  artifactId: string
  kind: string
  label: string
  ref: string
}

interface CrewDebugInstance {
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  root: Nullable<string>
  label: string
  parentCrewSessionId: string
  laneSourceSessionId: string
  status: CrewDebugInstanceStatus
  createdAt: number
  updatedAt: number
}

interface CrewDebugAgentRunRecord {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: CrewDebugRunKind
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  title: string
  runStatus: CrewDebugRunStatus
  lastEnvelopeStatus: Nullable<CrewDebugEnvelopeStatus>
  createdAt: number
  updatedAt: number
  transcriptRef: string
  debugRef: string
  artifactRefs: CrewDebugArtifactHandle[]
}

interface CrewDebugEnvelopeResult {
  envelopeId: string
  correlationId: string
  status: CrewDebugEnvelopeStatus
  summary: string
  artifacts: CrewDebugArtifactHandle[]
  error?: {
    code: string
    message: string
  }
}

interface CrewDebugEnvelopeEntry {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  verb: CrewDebugEnvelopeVerb
  priority: CrewDebugEnvelopePriority
  correlationId: string
  causationChain: string[]
  deadlineMs: Nullable<number>
  idempotencyKey: Nullable<string>
  status: CrewDebugEnvelopeStatus
  executionTaskStatus: ExecutionTaskStatus
  payloadSummary: {
    promptPreview: string
    contextRefCount: number
    readonly: boolean
  }
  future: Nullable<CrewDebugDeadlineFutureSnapshot>
  result: Nullable<CrewDebugEnvelopeResult>
}

interface CrewDebugDeadlineFutureSnapshot {
  envelopeId: string
  correlationId: string
  fromInstanceId: string
  toInstanceId: string
  deadlineAt: number
  state: 'pending' | 'resolved'
  resultStatus: Nullable<CrewDebugEnvelopeStatus>
}

interface CrewDebugEvent {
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

type CrewDebugScope =
  | { kind: 'crew' }
  | { kind: 'instance'; instanceId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'envelope'; envelopeId: string }

interface CrewDebugLeaseEntry extends Record<string, unknown> {
  kind?: string
  instanceId?: string
  leaseId?: string
  laneSourceSessionId?: string
}

interface CrewDebugSnapshot {
  parentCrewSessionId: string
  selectedScope: CrewDebugScope
  instances: CrewDebugInstance[]
  runs: CrewDebugAgentRunRecord[]
  envelopes: CrewDebugEnvelopeEntry[]
  waitForGraph: {
    edges: Array<{
      fromInstanceId: string
      toInstanceId: string
      envelopeId: string
      correlationId: string
    }>
  }
  deadlineSnapshot: {
    pendingCount: number
    nextDeadlineAt: Nullable<number>
    futures: CrewDebugDeadlineFutureSnapshot[]
  }
  reaperSnapshot: {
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
  leaseSnapshot: { leases: CrewDebugLeaseEntry[] }
  toolSpaceSnapshot: Array<{
    instanceId: string
    spaceKind: WorkspaceSpaceKind
    workspaceRoot: Nullable<string>
  }>
  events: CrewDebugEvent[]
}

export type {
  CrewDebugAgentRunRecord,
  CrewDebugDeadlineFutureSnapshot,
  CrewDebugEnvelopeEntry,
  CrewDebugEvent,
  CrewDebugInstance,
  CrewDebugLeaseEntry,
  CrewDebugRunStatus,
  CrewDebugScope,
  CrewDebugSnapshot,
}

/**
 * IPC 载荷 → CrewDebugSnapshot 的唯一边界守卫（§12.5 边界解析一次，与类型同居单源）。
 * 主进程经 IPC 递来的快照是不透明信封（Record<string, unknown>），此处按结构最小面收窄。
 */
export function isCrewDebugSnapshot(value: unknown): value is CrewDebugSnapshot {
  return (
    isPlainObject(value) &&
    isArray(value.instances) &&
    isArray(value.runs) &&
    isArray(value.envelopes) &&
    isPlainObject(value.deadlineSnapshot) &&
    isArray(value.events)
  )
}
