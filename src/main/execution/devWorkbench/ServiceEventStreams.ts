import type {
  DevWorkbenchRunEventTail,
  DevWorkbenchRunEventTailRequest,
  DevWorkbenchSnapshot,
} from '@shared/types'

function buildDevWorkbenchRunEventTail(
  request: DevWorkbenchRunEventTailRequest,
  snapshot: DevWorkbenchSnapshot
): DevWorkbenchRunEventTail {
  const afterEventCreatedAt = request.afterEventCreatedAt
  const events = isNumber(afterEventCreatedAt)
    ? snapshot.events.filter((event) => event.createdAt > afterEventCreatedAt)
    : snapshot.events
  const latestEventCreatedAt = snapshot.events.reduce<Nullable<number>>(
    (latest, event) => (isNull(latest) || event.createdAt > latest ? event.createdAt : latest),
    null
  )
  const nextPollRequest: DevWorkbenchRunEventTailRequest = {
    ...request,
    afterEventCreatedAt: toOptional(latestEventCreatedAt ?? afterEventCreatedAt),
  }

  return {
    schemaVersion: 1,
    kind: 'velaros.devWorkbenchRunEventTail',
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

export { buildDevWorkbenchRunEventTail }
