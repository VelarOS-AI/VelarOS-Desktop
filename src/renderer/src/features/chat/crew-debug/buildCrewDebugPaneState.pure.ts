import type {
  CrewDebugAgentRunRecord,
  CrewDebugEnvelopeEntry,
  CrewDebugEvent,
  CrewDebugInstance,
  CrewDebugSnapshot,
} from './crewDebugTypes'

interface CrewDebugPaneSummary {
  instanceCount: number
  runCount: number
  envelopeCount: number
  runningRunCount: number
  blockedInstanceCount: number
  waitForEdgeCount: number
}

interface CrewDebugRunDetailHandoff {
  runId: string
  laneSourceSessionId: string
  transcriptRef: string
  debugRef: string
}

interface CrewDebugPaneState {
  parentCrewSessionId: string
  selectedScope: CrewDebugSnapshot['selectedScope']
  summary: CrewDebugPaneSummary
  instances: CrewDebugInstance[]
  runs: CrewDebugAgentRunRecord[]
  envelopes: CrewDebugEnvelopeEntry[]
  topologyEdges: CrewDebugSnapshot['waitForGraph']['edges']
  selectedRunDetail: Nullable<CrewDebugRunDetailHandoff>
  events: CrewDebugEvent[]
}

const SensitiveCrewDebugPayloadKeyPattern = /(transcript|history|messages)/iu

function sanitizeCrewDebugPayloadForRenderer(value: unknown): unknown {
  if (isArray(value)) return value.map(sanitizeCrewDebugPayloadForRenderer)
  if (!value || !isObject(value)) return value

  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (SensitiveCrewDebugPayloadKeyPattern.test(key)) continue
    result[key] = sanitizeCrewDebugPayloadForRenderer(item)
  }
  return result
}

function sanitizeCrewDebugEventForRenderer(
  event: CrewDebugEvent
): CrewDebugEvent {
  return {
    ...event,
    payload: sanitizeCrewDebugPayloadForRenderer(event.payload) as Record<string, unknown>,
  }
}

function selectRunForScope(
  snapshot: CrewDebugSnapshot
): Nullable<CrewDebugAgentRunRecord> {
  if (snapshot.selectedScope.kind !== 'run') return null
  const { runId } = snapshot.selectedScope
  return toNullable(snapshot.runs.find((run) => run.runId === runId))
}

function filterInstances(snapshot: CrewDebugSnapshot): CrewDebugInstance[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.instances
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.instances.filter(
        (instance) => instance.instanceId === instanceId
      )
    }
    case 'run': {
      const run = selectRunForScope(snapshot)
      return run
        ? snapshot.instances.filter((instance) => instance.instanceId === run.instanceId)
        : []
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      const envelope = snapshot.envelopes.find(
        (item) => item.envelopeId === envelopeId
      )
      if (!envelope) return []
      return snapshot.instances.filter(
        (instance) =>
          instance.instanceId === envelope.fromInstanceId ||
          instance.instanceId === envelope.toInstanceId
      )
    }
  }
}

function filterRuns(snapshot: CrewDebugSnapshot): CrewDebugAgentRunRecord[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.runs
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.runs.filter((run) => run.instanceId === instanceId)
    }
    case 'run': {
      const { runId } = snapshot.selectedScope
      return snapshot.runs.filter((run) => run.runId === runId)
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      const envelope = snapshot.envelopes.find(
        (item) => item.envelopeId === envelopeId
      )
      if (!envelope) return []
      return snapshot.runs.filter(
        (run) =>
          run.instanceId === envelope.fromInstanceId ||
          run.instanceId === envelope.toInstanceId
      )
    }
  }
}

function filterEnvelopes(snapshot: CrewDebugSnapshot): CrewDebugEnvelopeEntry[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.envelopes
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.envelopes.filter(
        (envelope) =>
          envelope.fromInstanceId === instanceId ||
          envelope.toInstanceId === instanceId
      )
    }
    case 'run': {
      const run = selectRunForScope(snapshot)
      if (!run) return []
      return snapshot.envelopes.filter(
        (envelope) =>
          envelope.fromInstanceId === run.instanceId ||
          envelope.toInstanceId === run.instanceId
      )
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      return snapshot.envelopes.filter(
        (envelope) => envelope.envelopeId === envelopeId
      )
    }
  }
}

function filterEvents(snapshot: CrewDebugSnapshot): CrewDebugEvent[] {
  const events = snapshot.events.filter((event) => {
    switch (snapshot.selectedScope.kind) {
      case 'crew':
        return true
      case 'instance': {
        const { instanceId } = snapshot.selectedScope
        return event.instanceId === instanceId
      }
      case 'run': {
        const { runId } = snapshot.selectedScope
        return event.runId === runId
      }
      case 'envelope': {
        const { envelopeId } = snapshot.selectedScope
        return event.envelopeId === envelopeId
      }
    }
    return false
  })

  return events.map(sanitizeCrewDebugEventForRenderer)
}

function buildCrewDebugPaneState(snapshot: CrewDebugSnapshot): CrewDebugPaneState {
  const instances = filterInstances(snapshot)
  const runs = filterRuns(snapshot)
  const envelopes = filterEnvelopes(snapshot)
  const selectedRun = selectRunForScope(snapshot)

  return {
    parentCrewSessionId: snapshot.parentCrewSessionId,
    selectedScope: snapshot.selectedScope,
    summary: {
      instanceCount: instances.length,
      runCount: runs.length,
      envelopeCount: envelopes.length,
      runningRunCount: runs.filter((run) => run.runStatus === 'running').length,
      blockedInstanceCount: instances.filter((instance) => instance.status === 'blocked').length,
      waitForEdgeCount: snapshot.waitForGraph.edges.length,
    },
    instances,
    runs,
    envelopes,
    topologyEdges: snapshot.waitForGraph.edges.filter((edge) =>
      envelopes.some((envelope) => envelope.envelopeId === edge.envelopeId)
    ),
    selectedRunDetail: selectedRun
      ? {
          runId: selectedRun.runId,
          laneSourceSessionId: selectedRun.laneSourceSessionId,
          transcriptRef: selectedRun.transcriptRef,
          debugRef: selectedRun.debugRef,
        }
      : null,
    events: filterEvents(snapshot),
  }
}

export { buildCrewDebugPaneState }
export type { CrewDebugPaneState, CrewDebugPaneSummary, CrewDebugRunDetailHandoff }
