import { isArray, isEmpty,isObject, toNullable } from '@velaros/core'

import { mapWorkspaceEnvelopeStatusToExecutionTaskStatus } from './envelope-status'
import type {
  AgentRunRecord,
  CrewDebugSnapshot,
  WorkspaceCrewDeadlineFutureSnapshot,
  WorkspaceCrewDeadlineSnapshot,
  WorkspaceCrewDebugEvent,
  WorkspaceCrewDebugScope,
  WorkspaceCrewReaperSnapshot,
  WorkspaceEnvelope,
  WorkspaceEnvelopeDebugEntry,
  WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatusValue,
  WorkspaceInstance,
  WorkspaceToolSpaceDebugSnapshot,
  WorkspaceWaitForGraphSnapshot,
} from './types'
import { WorkspaceEnvelopeStatus } from './types'

interface BuildCrewDebugSnapshotInput {
  parentCrewSessionId: string
  selectedScope: WorkspaceCrewDebugScope
  instances: WorkspaceInstance[]
  runs: AgentRunRecord[]
  envelopes: WorkspaceEnvelope[]
  deadlineFutures: WorkspaceCrewDeadlineFutureSnapshot[]
  idleSuspendPendingCount?: number
  resultsByEnvelopeId: ReadonlyMap<string, WorkspaceEnvelopeResult>
  events: WorkspaceCrewDebugEvent[]
}

const RedactedPayloadValue = '[REDACTED_CREW_DEBUG_PAYLOAD]'
const SensitiveDebugPayloadKeyPattern = /(transcript|history|messages)/iu

function sanitizeCrewDebugPayload(value: unknown): unknown {
  if (isArray(value)) return value.map(sanitizeCrewDebugPayload)
  if (!value || !isObject(value)) return value

  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (SensitiveDebugPayloadKeyPattern.test(key)) {
      result[key] = RedactedPayloadValue
      continue
    }
    result[key] = sanitizeCrewDebugPayload(item)
  }
  return result
}

function sanitizeCrewDebugEvent(event: WorkspaceCrewDebugEvent): WorkspaceCrewDebugEvent {
  return {
    ...event,
    payload: sanitizeCrewDebugPayload(event.payload) as Record<string, unknown>,
  }
}

function summarizePrompt(prompt: string): string {
  return prompt.length > 200 ? `${prompt.slice(0, 197)}...` : prompt
}

function buildEnvelopeDebugEntry(
  envelope: WorkspaceEnvelope,
  future: Nullable<WorkspaceCrewDeadlineFutureSnapshot>,
  result: Nullable<WorkspaceEnvelopeResult>
): WorkspaceEnvelopeDebugEntry {
  const status = result?.status ?? WorkspaceEnvelopeStatus.Accepted
  return {
    envelopeId: envelope.envelopeId,
    fromInstanceId: envelope.fromInstanceId,
    toInstanceId: envelope.toInstanceId,
    verb: envelope.verb,
    priority: envelope.priority,
    correlationId: envelope.correlationId,
    causationChain: [...envelope.causationChain],
    deadlineMs: toNullable(envelope.constraints.deadlineMs),
    idempotencyKey: toNullable(envelope.constraints.idempotencyKey),
    status,
    executionTaskStatus: mapWorkspaceEnvelopeStatusToExecutionTaskStatus(status),
    payloadSummary: {
      promptPreview: summarizePrompt(envelope.prompt),
      contextRefCount: envelope.contextRefs.length,
      readonly: envelope.constraints.readonly,
    },
    future,
    result,
  }
}

function selectInstanceIdsForScope(
  scope: WorkspaceCrewDebugScope,
  runs: readonly AgentRunRecord[]
): Nullable<Set<string>> {
  switch (scope.kind) {
    case 'crew':
      return null
    case 'instance':
      return new Set([scope.instanceId])
    case 'run': {
      const run = runs.find((item) => item.runId === scope.runId)
      return new Set(run ? [run.instanceId] : [])
    }
    case 'envelope':
      return null
  }
}

function buildWaitForGraph(envelopes: readonly WorkspaceEnvelope[]): WorkspaceWaitForGraphSnapshot {
  return {
    edges: envelopes.map((envelope) => ({
      fromInstanceId: envelope.fromInstanceId,
      toInstanceId: envelope.toInstanceId,
      envelopeId: envelope.envelopeId,
      correlationId: envelope.correlationId,
    })),
  }
}

function buildDeadlineSnapshot(
  envelopes: readonly WorkspaceEnvelope[],
  deadlineFutures: readonly WorkspaceCrewDeadlineFutureSnapshot[]
): WorkspaceCrewDeadlineSnapshot {
  const envelopeIds = new Set(envelopes.map((envelope) => envelope.envelopeId))
  const futures = deadlineFutures.filter((future) => envelopeIds.has(future.envelopeId))
  const pendingDeadlines = futures
    .filter((future) => future.state === 'pending')
    .map((future) => future.deadlineAt)
  return {
    pendingCount: pendingDeadlines.length,
    nextDeadlineAt: isEmpty(pendingDeadlines) ? null : Math.min(...pendingDeadlines),
    futures,
  }
}

function isTerminalEnvelopeStatus(status: WorkspaceEnvelopeStatusValue): boolean {
  return (
    status === WorkspaceEnvelopeStatus.Completed ||
    status === WorkspaceEnvelopeStatus.Failed ||
    status === WorkspaceEnvelopeStatus.Timeout ||
    status === WorkspaceEnvelopeStatus.Rejected ||
    status === WorkspaceEnvelopeStatus.Cancelled
  )
}

function buildReaperSnapshot(input: {
  runs: readonly AgentRunRecord[]
  envelopes: readonly WorkspaceEnvelope[]
  resultsByEnvelopeId: ReadonlyMap<string, WorkspaceEnvelopeResult>
  deadlinePendingCount: number
  idleSuspendPendingCount: number
}): WorkspaceCrewReaperSnapshot {
  const envelopeStatuses = input.envelopes.map(
    (envelope) => input.resultsByEnvelopeId.get(envelope.envelopeId)?.status ??
      WorkspaceEnvelopeStatus.Accepted
  )
  const terminalEnvelopeCount = envelopeStatuses.filter(isTerminalEnvelopeStatus).length
  return {
    deadlinePendingCount: input.deadlinePendingCount,
    idleSuspendPendingCount: input.idleSuspendPendingCount,
    pendingCleanupCount: input.deadlinePendingCount + input.idleSuspendPendingCount,
    activeRunCount: input.runs.filter(
      (run) => run.runStatus === 'running' || run.runStatus === 'blocked'
    ).length,
    blockedRunCount: input.runs.filter((run) => run.runStatus === 'blocked').length,
    suspendedRunCount: input.runs.filter((run) => run.runStatus === 'suspended').length,
    interruptedRunCount: input.runs.filter((run) => run.runStatus === 'interrupted').length,
    cancellableEnvelopeCount: envelopeStatuses.length - terminalEnvelopeCount,
    terminalEnvelopeCount,
  }
}

function buildToolSpaceSnapshot(
  instances: readonly WorkspaceInstance[]
): WorkspaceToolSpaceDebugSnapshot[] {
  return instances.map((instance) => ({
    instanceId: instance.instanceId,
    spaceKind: instance.spaceKind,
    workspaceRoot: instance.root,
  }))
}

function buildCrewDebugSnapshot(input: BuildCrewDebugSnapshotInput): CrewDebugSnapshot {
  const scopedInstanceIds = selectInstanceIdsForScope(input.selectedScope, input.runs)
  const scopedEnvelopeId = input.selectedScope.kind === 'envelope'
    ? input.selectedScope.envelopeId
    : null
  const instances = input.instances.filter(
    (instance) => !scopedInstanceIds || scopedInstanceIds.has(instance.instanceId)
  )
  const runs = input.runs.filter((run) => {
    if (input.selectedScope.kind === 'run') return run.runId === input.selectedScope.runId
    return !scopedInstanceIds || scopedInstanceIds.has(run.instanceId)
  })
  const envelopes = input.envelopes.filter((envelope) => {
    if (scopedEnvelopeId) return envelope.envelopeId === scopedEnvelopeId
    return (
      !scopedInstanceIds ||
      scopedInstanceIds.has(envelope.fromInstanceId) ||
      scopedInstanceIds.has(envelope.toInstanceId)
    )
  })
  const events = input.events.filter((event) => {
    switch (input.selectedScope.kind) {
      case 'crew':
        return true
      case 'run':
        return event.runId === input.selectedScope.runId
      case 'instance':
        return event.instanceId === input.selectedScope.instanceId
      case 'envelope':
        return event.envelopeId === input.selectedScope.envelopeId
    }
    return false
  })
  const deadlineSnapshot = buildDeadlineSnapshot(envelopes, input.deadlineFutures)

  return {
    parentCrewSessionId: input.parentCrewSessionId,
    selectedScope: input.selectedScope,
    instances,
    runs,
    envelopes: envelopes.map((envelope) =>
      buildEnvelopeDebugEntry(
        envelope,
        toNullable(
          input.deadlineFutures.find((future) => future.envelopeId === envelope.envelopeId)
        ),
        toNullable(input.resultsByEnvelopeId.get(envelope.envelopeId))
      )
    ),
    waitForGraph: buildWaitForGraph(envelopes),
    deadlineSnapshot,
    reaperSnapshot: buildReaperSnapshot({
      runs,
      envelopes,
      resultsByEnvelopeId: input.resultsByEnvelopeId,
      deadlinePendingCount: deadlineSnapshot.pendingCount,
      idleSuspendPendingCount: input.idleSuspendPendingCount ?? 0,
    }),
    leaseSnapshot: { leases: [] },
    toolSpaceSnapshot: buildToolSpaceSnapshot(instances),
    events: events.map(sanitizeCrewDebugEvent),
  }
}

export {
  buildCrewDebugSnapshot,
  sanitizeCrewDebugEvent,
  sanitizeCrewDebugPayload,
}
export type { BuildCrewDebugSnapshotInput }
