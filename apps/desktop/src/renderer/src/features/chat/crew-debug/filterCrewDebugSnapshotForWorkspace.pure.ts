import { isEmpty } from '@velaros-ai/core'

import type {
  CrewDebugEnvelopeEntry,
  CrewDebugRunStatus,
  CrewDebugSnapshot,
} from './crewDebugTypes'

const TerminalEnvelopeStatuses = new Set<CrewDebugEnvelopeEntry['status']>([
  'completed',
  'failed',
  'timeout',
  'rejected',
  'cancelled',
])

function normalizeWorkspaceRoot(workspaceRoot?: LooseOptional<string>): Nullable<string> {
  const normalized = workspaceRoot?.trim()
  return normalized ? normalized : null
}

function isActiveRunStatus(status: CrewDebugRunStatus): boolean {
  return status === 'running' || status === 'blocked'
}

export function filterCrewDebugSnapshotForWorkspaceRoot(
  snapshot: CrewDebugSnapshot,
  workspaceRoot?: LooseOptional<string>
): CrewDebugSnapshot {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot)
  if (!normalizedWorkspaceRoot) return snapshot

  const scopedInstanceIds = new Set(
    snapshot.instances
      .filter((instance) => normalizeWorkspaceRoot(instance.root) === normalizedWorkspaceRoot)
      .map((instance) => instance.instanceId)
  )
  const runs = snapshot.runs.filter(
    (run) =>
      normalizeWorkspaceRoot(run.workspaceRoot) === normalizedWorkspaceRoot ||
      scopedInstanceIds.has(run.instanceId)
  )
  for (const run of runs) scopedInstanceIds.add(run.instanceId)

  const instances = snapshot.instances.filter((instance) =>
    scopedInstanceIds.has(instance.instanceId)
  )
  const envelopes = snapshot.envelopes.filter(
    (envelope) =>
      scopedInstanceIds.has(envelope.fromInstanceId) &&
      scopedInstanceIds.has(envelope.toInstanceId)
  )
  const envelopeIds = new Set(envelopes.map((envelope) => envelope.envelopeId))
  const runIds = new Set(runs.map((run) => run.runId))
  const deadlineFutures = snapshot.deadlineSnapshot.futures.filter((future) =>
    envelopeIds.has(future.envelopeId)
  )
  const pendingDeadlines = deadlineFutures
    .filter((future) => future.state === 'pending')
    .map((future) => future.deadlineAt)
  const deadlinePendingCount = pendingDeadlines.length
  const terminalEnvelopeCount = envelopes.filter((envelope) =>
    TerminalEnvelopeStatuses.has(envelope.status)
  ).length
  const idleSuspendPendingCount = 0

  return {
    ...snapshot,
    instances,
    runs,
    envelopes,
    waitForGraph: {
      edges: snapshot.waitForGraph.edges.filter((edge) => envelopeIds.has(edge.envelopeId)),
    },
    deadlineSnapshot: {
      pendingCount: deadlinePendingCount,
      nextDeadlineAt: isEmpty(pendingDeadlines) ? null : Math.min(...pendingDeadlines),
      futures: deadlineFutures,
    },
    reaperSnapshot: {
      deadlinePendingCount,
      idleSuspendPendingCount,
      pendingCleanupCount: deadlinePendingCount + idleSuspendPendingCount,
      activeRunCount: runs.filter((run) => isActiveRunStatus(run.runStatus)).length,
      blockedRunCount: runs.filter((run) => run.runStatus === 'blocked').length,
      suspendedRunCount: runs.filter((run) => run.runStatus === 'suspended').length,
      interruptedRunCount: runs.filter((run) => run.runStatus === 'interrupted').length,
      cancellableEnvelopeCount: envelopes.length - terminalEnvelopeCount,
      terminalEnvelopeCount,
    },
    leaseSnapshot: {
      leases: snapshot.leaseSnapshot.leases.filter(
        (lease) => !lease.instanceId || scopedInstanceIds.has(lease.instanceId)
      ),
    },
    toolSpaceSnapshot: snapshot.toolSpaceSnapshot.filter(
      (toolSpace) =>
        scopedInstanceIds.has(toolSpace.instanceId) ||
        normalizeWorkspaceRoot(toolSpace.workspaceRoot) === normalizedWorkspaceRoot
    ),
    events: snapshot.events.filter((event) => {
      if (!scopedInstanceIds.has(event.instanceId)) return false
      if (event.runId && !runIds.has(event.runId)) return false
      return !event.envelopeId || envelopeIds.has(event.envelopeId)
    }),
  }
}
