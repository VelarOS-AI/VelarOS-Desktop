import type {
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorEventSummary,
} from '@shared/types'

const SupervisorControlActions: readonly SelfIterationSupervisorControlAction[] = [
  'abort-run',
  'append-message',
  'inspect-runtime-context',
  'probe-tool',
  'provide-approval',
  'record-supervisor-turn',
  'record-supervisor-evaluation',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
  'takeover-turn',
]

interface SelfIterationEventStreamSource {
  getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot
  getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail
}

function isSupervisorControlAction(value: any): value is SelfIterationSupervisorControlAction {
  return (
    isString(value) &&
    SupervisorControlActions.includes(value as SelfIterationSupervisorControlAction)
  )
}

function extractSupervisorEventSummaries(
  events: readonly SelfIterationEventRecord[]
): SelfIterationSupervisorEventSummary[] {
  return events.flatMap((event) => {
    const payload = isPlainObject(event.payload) ? event.payload : {}
    const action = payload.action
    if (!isSupervisorControlAction(action)) return []

    return [
      {
        eventId: toNullable(event.id),
        runId: toNullable(event.runId),
        action,
        title: event.title,
        summary: toNullable(event.summary),
        requestedBy: isString(payload.requestedBy) ? payload.requestedBy : null,
        delivery: isString(payload.delivery) ? payload.delivery : null,
        createdAt: Number.isFinite(event.createdAt) ? event.createdAt : null,
        payload,
      },
    ]
  })
}

function buildSelfIterationRunEventTail(
  request: SelfIterationRunEventTailRequest,
  snapshot: SelfIterationSnapshot
): SelfIterationRunEventTail {
  const afterEventCreatedAt = request.afterEventCreatedAt
  const events = isNumber(afterEventCreatedAt)
    ? snapshot.events.filter((event) => event.createdAt > afterEventCreatedAt)
    : snapshot.events
  const latestEventCreatedAt = snapshot.events.reduce<Nullable<number>>(
    (latest, event) => (isNull(latest) || event.createdAt > latest ? event.createdAt : latest),
    null
  )
  const nextPollRequest: SelfIterationRunEventTailRequest = {
    ...request,
    afterEventCreatedAt: toOptional(latestEventCreatedAt ?? afterEventCreatedAt),
  }

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationRunEventTail',
    generatedAt: new Date().toISOString(),
    request,
    activeRun: snapshot.activeRun,
    recentRuns: snapshot.recentRuns,
    events,
    eventCount: events.length,
    latestEventCreatedAt,
    resumeBrief: snapshot.resumeBrief,
    nextPollRequest,
  }
}

function buildSelfIterationSupervisorEventStream(
  request: SelfIterationSupervisorEventStreamRequest,
  source: SelfIterationEventStreamSource
): SelfIterationSupervisorEventStream {
  const probeSessionId = request.sessionId ?? `supervisor:${request.taskId}`
  const probeRequest: SelfIterationSnapshotRequest = {
    sessionId: probeSessionId,
    workspaceRoot: request.workspaceRoot,
    runId: toOptional(request.runId),
    scope: 'workspace',
    eventLimit: toOptional(request.eventLimit),
    runLimit: toOptional(request.runLimit),
  }

  const probeSnapshot = source.getSnapshot(probeRequest)
  const sessionId = request.sessionId ?? probeSnapshot.activeRun?.sessionId ?? probeSessionId
  const runId = request.runId ?? probeSnapshot.activeRun?.id
  const streamRequest: SelfIterationSupervisorEventStreamRequest = {
    taskId: request.taskId,
    workspaceRoot: request.workspaceRoot,
    sessionId,
    runId: toOptional(runId),
    afterEventCreatedAt: toOptional(request.afterEventCreatedAt),
    eventLimit: toOptional(request.eventLimit),
    runLimit: toOptional(request.runLimit),
  }

  const eventTailRequest: SelfIterationRunEventTailRequest = {
    sessionId,
    workspaceRoot: request.workspaceRoot,
    runId: toOptional(runId),
    scope: 'workspace',
    afterEventCreatedAt: toOptional(request.afterEventCreatedAt),
    eventLimit: toOptional(request.eventLimit),
    runLimit: toOptional(request.runLimit),
  }

  const eventTail = source.getRunEventTail(eventTailRequest)
  const controls = extractSupervisorEventSummaries(eventTail.events)
  const nextPollRequest: SelfIterationSupervisorEventStreamRequest = {
    taskId: request.taskId,
    workspaceRoot: request.workspaceRoot,
    sessionId,
    runId: toOptional(runId),
    eventLimit: toOptional(request.eventLimit),
    runLimit: toOptional(request.runLimit),
    afterEventCreatedAt: toOptional(eventTail.latestEventCreatedAt),
  }

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorEventStream',
    generatedAt: new Date().toISOString(),
    taskId: request.taskId,
    workspaceRoot: request.workspaceRoot,
    runId: toNullable(runId),
    sessionId,
    request: streamRequest,
    eventTail,
    controls,
    controlCount: controls.length,
    latestEventCreatedAt: eventTail.latestEventCreatedAt,
    nextPollRequest,
  }
}

export {
  buildSelfIterationRunEventTail,
  buildSelfIterationSupervisorEventStream,
  extractSupervisorEventSummaries,
}
export type { SelfIterationEventStreamSource }
