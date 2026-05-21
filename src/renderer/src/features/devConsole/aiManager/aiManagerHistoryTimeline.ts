import type {
  AiManagerActionHistory,
  AiManagerActionRecord,
  AiManagerDirectiveHistory,
  AiManagerDirectiveRecord,
} from '@shared/types'
import type {
  SelfIterationSupervisorLaneDetail,
  SelfIterationSupervisorLaneDetailKey,
  SelfIterationSupervisorLaneTone,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'

export type AiManagerHistoryTimelineKind = 'action' | 'directive'

export interface AiManagerHistoryTimelineItem {
  id: string
  kind: AiManagerHistoryTimelineKind
  title: string
  summary: Nullable<string>
  status: string
  tone: SelfIterationSupervisorLaneTone
  createdAt: number
  details: SelfIterationSupervisorLaneDetail[]
}

interface BuildAiManagerHistoryTimelineInput {
  directives: Nullable<AiManagerDirectiveHistory>
  actions: Nullable<AiManagerActionHistory>
  limit?: number
}

const DefaultTimelineLimit = 40

function appendDetail(
  details: SelfIterationSupervisorLaneDetail[],
  key: SelfIterationSupervisorLaneDetailKey,
  value: unknown
): void {
  const normalized = detailValue(value)
  if (!normalized) return

  details.push({
    key,
    value: normalized.truncate(220),
  })
}

function detailValue(value: unknown): Nullable<string> {
  if (isString(value)) return value.isBlank ? null : value
  if (isNumber(value) || isBoolean(value)) return String(value)
  if (isArray(value)) {
    const values = value
      .map((entry) => detailValue(entry))
      .filter((entry): entry is string => !!entry)
    return values.isEmpty ? null : values.join(', ')
  }
  if (isPlainObject(value)) return JSON.stringify(value)
  return null
}

function timestampOf(value: string): number {
  const parsed = Date.parse(value)
  return isFiniteNumber(parsed) ? parsed : Date.now()
}

function toneForStatus(
  status: AiManagerDirectiveRecord['status']
): SelfIterationSupervisorLaneTone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return 'error'
    case 'started':
      return 'active'
  }
}

function actorLabel(record: Pick<AiManagerDirectiveRecord, 'actor'>): string {
  return record.actor.label ?? record.actor.id
}

function directiveToTimelineItem(record: AiManagerDirectiveRecord): AiManagerHistoryTimelineItem {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'requestedBy', actorLabel(record))
  appendDetail(details, 'intent', record.intent)
  appendDetail(details, 'status', record.status)
  appendDetail(details, 'task', record.target.taskId)
  appendDetail(details, 'run', record.target.runId)
  appendDetail(details, 'session', record.target.sessionId)
  appendDetail(details, 'routes', record.result?.actionRoutes.length)
  appendDetail(details, 'source', record.artifacts.recordJson)

  return {
    id: `directive:${record.directiveId}`,
    kind: 'directive',
    title: record.intent,
    summary: record.error?.message ?? record.instruction,
    status: record.status,
    tone: toneForStatus(record.status),
    createdAt: timestampOf(record.createdAt),
    details,
  }
}

function actionSummary(record: AiManagerActionRecord): Nullable<string> {
  if (record.error) return record.error.message
  return record.result?.outputKind ?? record.capabilityId
}

function actionToTimelineItem(record: AiManagerActionRecord): AiManagerHistoryTimelineItem {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'requestedBy', actorLabel(record))
  appendDetail(details, 'tool', record.action)
  appendDetail(details, 'status', record.status)
  appendDetail(details, 'task', record.target.taskId)
  appendDetail(details, 'run', record.target.runId)
  appendDetail(details, 'session', record.target.sessionId)
  appendDetail(details, 'directive', record.directiveId)
  appendDetail(details, 'output', record.result?.outputKind)
  appendDetail(details, 'source', record.artifacts.recordJson)

  return {
    id: `action:${record.actionId}`,
    kind: 'action',
    title: record.action,
    summary: actionSummary(record),
    status: record.status,
    tone: toneForStatus(record.status),
    createdAt: timestampOf(record.createdAt),
    details,
  }
}

function buildAiManagerHistoryTimeline({
  directives,
  actions,
  limit = DefaultTimelineLimit,
}: BuildAiManagerHistoryTimelineInput): AiManagerHistoryTimelineItem[] {
  return [
    ...(directives?.records ?? []).map(directiveToTimelineItem),
    ...(actions?.records ?? []).map(actionToTimelineItem),
  ]
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, limit)
}

export { buildAiManagerHistoryTimeline }
