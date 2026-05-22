import type {
  AiManagerActionHistory,
  AiManagerActionRecord,
  AiManagerDirectiveHistory,
  AiManagerDirectiveRecord,
} from '@shared/types'
import type {
  SelfIterationSupervisorLaneDetail,
  SelfIterationSupervisorLaneDetailKey,
  SelfIterationSupervisorLaneItem,
  SelfIterationSupervisorLaneTone,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'

export type ExternalAiMonitorMessageKind = 'action' | 'control' | 'directive'

export type ExternalAiMonitorMessageSource = 'ai-manager' | 'supervisor-stream'

export interface ExternalAiMonitorMessage {
  id: string
  kind: ExternalAiMonitorMessageKind
  source: ExternalAiMonitorMessageSource
  actorLabel: string
  title: string
  body: Nullable<string>
  status: string
  tone: SelfIterationSupervisorLaneTone
  createdAt: number
  details: SelfIterationSupervisorLaneDetail[]
}

interface BuildAiManagerMonitorMessagesInput {
  directives: Nullable<AiManagerDirectiveHistory>
  actions: Nullable<AiManagerActionHistory>
  limit?: number
}

interface MergeExternalAiMonitorMessagesInput {
  aiManagerMessages: readonly ExternalAiMonitorMessage[]
  controls: readonly SelfIterationSupervisorLaneItem[]
  limit?: number
}

const DefaultAiManagerMessageLimit = 40
const DefaultMonitorMessageLimit = 80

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

function actorLabel(
  record: Pick<AiManagerDirectiveRecord | AiManagerActionRecord, 'actor'>
): string {
  return record.actor.label ?? record.actor.id
}

function directiveToMonitorMessage(record: AiManagerDirectiveRecord): ExternalAiMonitorMessage {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'requestedBy', actorLabel(record))
  appendDetail(details, 'intent', record.intent)
  appendDetail(details, 'status', record.status)
  appendDetail(details, 'task', record.target.taskId)
  appendDetail(details, 'run', record.target.runId)
  appendDetail(details, 'session', record.target.sessionId)
  appendDetail(details, 'observed', record.request.observations)
  appendDetail(details, 'actionSummary', record.request.completedActions)
  appendDetail(details, 'routes', record.result?.actionRoutes.length)
  appendDetail(details, 'source', record.artifacts.recordJson)

  return {
    id: `directive:${record.directiveId}`,
    kind: 'directive',
    source: 'ai-manager',
    actorLabel: actorLabel(record),
    title: record.intent,
    body: record.error?.message ?? record.instruction,
    status: record.status,
    tone: toneForStatus(record.status),
    createdAt: timestampOf(record.createdAt),
    details,
  }
}

function summarizeActionParams(record: AiManagerActionRecord): Nullable<string> {
  const params = record.request.params
  if (!params) return null

  switch (record.action) {
    case 'append-message':
      return detailValue(params.message)
    case 'probe-tool':
      return detailValue(params.toolName) ?? detailValue(params.args)
    case 'provide-approval':
      return detailValue(params.decision)
    case 'run-quality':
      return detailValue(params.status) ?? detailValue(params.suiteIds)
    default:
      return detailValue(params)
  }
}

function actionBody(record: AiManagerActionRecord): Nullable<string> {
  if (record.error) return record.error.message

  return summarizeActionParams(record) ?? record.result?.outputKind ?? record.capabilityId
}

function actionToMonitorMessage(record: AiManagerActionRecord): ExternalAiMonitorMessage {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'requestedBy', actorLabel(record))
  appendDetail(details, 'tool', record.action)
  appendDetail(details, 'status', record.status)
  appendDetail(details, 'task', record.target.taskId)
  appendDetail(details, 'run', record.target.runId)
  appendDetail(details, 'session', record.target.sessionId)
  appendDetail(details, 'directive', record.directiveId)
  appendDetail(details, 'message', summarizeActionParams(record))
  appendDetail(details, 'output', record.result?.outputKind)
  appendDetail(details, 'source', record.artifacts.recordJson)

  return {
    id: `action:${record.actionId}`,
    kind: 'action',
    source: 'ai-manager',
    actorLabel: actorLabel(record),
    title: record.action,
    body: actionBody(record),
    status: record.status,
    tone: toneForStatus(record.status),
    createdAt: timestampOf(record.createdAt),
    details,
  }
}

function controlToMonitorMessage(item: SelfIterationSupervisorLaneItem): ExternalAiMonitorMessage {
  return {
    id: `control:${item.id}`,
    kind: 'control',
    source: 'supervisor-stream',
    actorLabel: item.requestedBy ?? 'external-ai',
    title: item.title,
    body: item.summary,
    status: item.action,
    tone: item.tone,
    createdAt: item.createdAt,
    details: item.details,
  }
}

function sortMonitorMessages(
  messages: readonly ExternalAiMonitorMessage[],
  limit: number
): ExternalAiMonitorMessage[] {
  return [...messages]
    .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
    .slice(-limit)
}

export function buildAiManagerMonitorMessages({
  directives,
  actions,
  limit = DefaultAiManagerMessageLimit,
}: BuildAiManagerMonitorMessagesInput): ExternalAiMonitorMessage[] {
  return sortMonitorMessages(
    [
      ...(directives?.records ?? []).map(directiveToMonitorMessage),
      ...(actions?.records ?? []).map(actionToMonitorMessage),
    ],
    limit
  )
}

export function mergeExternalAiMonitorMessages({
  aiManagerMessages,
  controls,
  limit = DefaultMonitorMessageLimit,
}: MergeExternalAiMonitorMessagesInput): ExternalAiMonitorMessage[] {
  return sortMonitorMessages(
    [...aiManagerMessages, ...controls.map(controlToMonitorMessage)],
    limit
  )
}
