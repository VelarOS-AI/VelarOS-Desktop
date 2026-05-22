import { asRecord } from '@utils'

import type {
  SelfIterationEventRecord,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorEventSummary,
} from '@shared/types'

export type SelfIterationSupervisorLaneTone = 'active' | 'default' | 'error' | 'success' | 'warning'

export type SelfIterationSupervisorLaneDetailKey =
  | 'actionSummary'
  | 'appliesTo'
  | 'approval'
  | 'command'
  | 'category'
  | 'decision'
  | 'delivery'
  | 'directive'
  | 'effectiveScope'
  | 'intent'
  | 'message'
  | 'model'
  | 'nextWatch'
  | 'observed'
  | 'outcome'
  | 'output'
  | 'profile'
  | 'qualityPolicy'
  | 'qualityRun'
  | 'qualityRuns'
  | 'qualityStatus'
  | 'reason'
  | 'repairs'
  | 'requestedBy'
  | 'risk'
  | 'run'
  | 'runtime'
  | 'routes'
  | 'segments'
  | 'session'
  | 'source'
  | 'status'
  | 'stopReason'
  | 'suites'
  | 'turnResult'
  | 'target'
  | 'task'
  | 'tool'
  | 'tools'
  | 'orchestrator'
  | 'visible'

export interface SelfIterationSupervisorLaneDetail {
  key: SelfIterationSupervisorLaneDetailKey
  value: string
}

export interface SelfIterationSupervisorLaneItem {
  id: string
  eventId: string
  taskId: Nullable<string>
  runId: string
  action: SelfIterationSupervisorControlAction
  title: string
  summary: Nullable<string>
  requestedBy: Nullable<string>
  delivery: Nullable<string>
  tone: SelfIterationSupervisorLaneTone
  createdAt: number
  details: SelfIterationSupervisorLaneDetail[]
}

const SupervisorLaneActions = [
  'abort-run',
  'append-message',
  'inspect-runtime-context',
  'probe-tool',
  'provide-approval',
  'record-supervisor-evaluation',
  'record-supervisor-turn',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
  'takeover-turn',
] as const satisfies readonly SelfIterationSupervisorControlAction[]

function asStringValue(value: unknown): Nullable<string> {
  return isString(value) && !value.isBlank ? value : null
}

function actionFromPayload(value: unknown): Nullable<SelfIterationSupervisorControlAction> {
  const text = asStringValue(value)
  if (!text) return null

  return toNullable(SupervisorLaneActions.find((action) => action === text))
}

function compactJson(value: unknown): Nullable<string> {
  const record = asRecord(value)
  if (!record) return null

  return JSON.stringify(record)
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
  return compactJson(value)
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

function toneFor(
  action: SelfIterationSupervisorControlAction,
  payload: Record<string, unknown>
): SelfIterationSupervisorLaneTone {
  switch (action) {
    case 'abort-run':
      return 'warning'
    case 'provide-approval':
      return payload.decision === 'denied' ? 'error' : 'success'
    case 'run-quality':
      switch (payload.status) {
        case 'passed':
          return 'success'
        case 'failed':
          return 'error'
        case 'skipped':
          return 'warning'
        default:
          return 'active'
      }
    case 'record-supervisor-evaluation':
      switch (payload.outcome) {
        case 'passed':
          return 'success'
        case 'needs-repair':
          return 'error'
        case 'blocked':
        case 'review-required':
          return 'warning'
        default:
          return 'active'
      }
    case 'set-execution-profile':
    case 'set-permission-profile':
    case 'set-plugin-profile':
    case 'takeover-turn':
      return 'active'
    case 'record-supervisor-turn':
      return 'active'
    case 'append-message':
      return payload.delivery === 'runtime-applied' ? 'active' : 'default'
    case 'inspect-runtime-context':
      return payload.source === 'latest-execution' ? 'success' : 'active'
    case 'probe-tool':
      switch (payload.status) {
        case 'passed':
          return 'success'
        case 'blocked':
          return 'warning'
        case 'failed':
          return 'error'
        default:
          return 'active'
      }
    default:
      return 'default'
  }
}

function detailsFor(
  runId: Nullable<string>,
  eventSummary: Nullable<string>,
  action: SelfIterationSupervisorControlAction,
  payload: Record<string, unknown>
): SelfIterationSupervisorLaneDetail[] {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'task', payload.taskId)
  appendDetail(details, 'run', runId)
  appendDetail(details, 'requestedBy', payload.requestedBy)
  appendDetail(details, 'delivery', payload.delivery)

  switch (action) {
    case 'abort-run':
      appendDetail(details, 'reason', eventSummary)
      break
    case 'append-message':
      appendDetail(details, 'message', payload.message)
      appendDetail(details, 'runtime', payload.runtimeExecution)
      appendDetail(details, 'status', payload.runtimeDeliverySkippedReason)
      break
    case 'inspect-runtime-context':
      appendDetail(details, 'source', payload.source)
      appendDetail(details, 'session', payload.sessionId)
      appendDetail(details, 'model', payload.model)
      appendDetail(details, 'tools', payload.toolCount)
      appendDetail(details, 'segments', payload.promptSegmentCount)
      appendDetail(details, 'orchestrator', payload.orchestratorMode)
      break
    case 'takeover-turn':
      appendDetail(details, 'intent', payload.intent)
      appendDetail(details, 'message', payload.instructionPreview)
      appendDetail(details, 'source', payload.source)
      appendDetail(details, 'session', payload.sessionId)
      appendDetail(details, 'tools', payload.toolCount)
      appendDetail(details, 'orchestrator', payload.orchestratorMode)
      appendDetail(details, 'routes', payload.actionRoutes)
      break
    case 'probe-tool':
      appendDetail(details, 'tool', payload.toolName)
      appendDetail(details, 'status', payload.status)
      appendDetail(details, 'visible', payload.visible)
      appendDetail(details, 'category', payload.categoryId)
      appendDetail(details, 'risk', payload.riskReasons)
      appendDetail(details, 'output', payload.outputPreview)
      appendDetail(details, 'reason', payload.error)
      break
    case 'provide-approval':
      appendDetail(details, 'decision', payload.decision)
      appendDetail(details, 'risk', payload.riskLevel)
      appendDetail(details, 'approval', payload.approvalId)
      appendDetail(details, 'target', payload.target)
      appendDetail(details, 'reason', payload.reason)
      appendDetail(details, 'runtime', payload.runtimeExecution)
      appendDetail(details, 'status', payload.runtimeDeliverySkippedReason)
      break
    case 'record-supervisor-turn':
      appendDetail(details, 'observed', payload.observed)
      appendDetail(details, 'decision', payload.decision)
      appendDetail(details, 'actionSummary', payload.actionSummary)
      appendDetail(details, 'reason', payload.reasonSummary)
      appendDetail(details, 'turnResult', payload.result)
      appendDetail(details, 'nextWatch', payload.nextWatch)
      break
    case 'record-supervisor-evaluation': {
      const evaluation = asRecord(payload.evaluation)
      appendDetail(details, 'outcome', payload.outcome)
      appendDetail(details, 'stopReason', payload.stopReason)
      appendDetail(details, 'repairs', payload.repairActions)
      appendDetail(details, 'qualityRuns', payload.qualityRuns ?? evaluation?.qualityRuns)
      appendDetail(
        details,
        'qualityStatus',
        payload.latestQualityStatus ?? evaluation?.latestQualityStatus
      )
      appendDetail(
        details,
        'qualityRun',
        payload.latestQualityRunId ?? evaluation?.latestQualityRunId
      )
      appendDetail(details, 'turnResult', payload.evaluation)
      appendDetail(details, 'nextWatch', payload.nextActions)
      break
    }
    case 'run-quality':
      appendDetail(details, 'status', payload.status)
      appendDetail(details, 'qualityRun', payload.qualityRunId)
      appendDetail(details, 'suites', payload.suiteIds)
      appendDetail(details, 'qualityPolicy', payload.qualityPolicy)
      appendDetail(details, 'command', payload.command)
      break
    case 'set-execution-profile':
    case 'set-permission-profile':
    case 'set-plugin-profile':
      appendDetail(details, 'profile', payload.profile)
      appendDetail(details, 'appliesTo', payload.appliesTo)
      appendDetail(details, 'effectiveScope', payload.effectiveScope)
      appendDetail(details, 'status', payload.runtimeDeliverySkippedReason)
      break
  }

  return details
}

function eventToSupervisorSummary(
  event: SelfIterationEventRecord
): Nullable<SelfIterationSupervisorEventSummary> {
  const payload = asRecord(event.payload)
  if (!payload) return null
  const action = actionFromPayload(payload.action)
  if (!action) return null

  return {
    eventId: event.id,
    runId: event.runId,
    action,
    title: event.title,
    summary: event.summary,
    requestedBy: asStringValue(payload.requestedBy),
    delivery: asStringValue(payload.delivery),
    createdAt: event.createdAt,
    payload,
  }
}

function stableSummaryId(summary: SelfIterationSupervisorEventSummary, index: number): string {
  return (
    summary.eventId ??
    [summary.action, summary.runId ?? 'no-run', summary.createdAt ?? 'no-time', index].join(':')
  )
}

export function buildSupervisorLaneItemsFromEventSummaries(
  controls: readonly SelfIterationSupervisorEventSummary[],
  limit = 24
): SelfIterationSupervisorLaneItem[] {
  return [...controls]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .flatMap((summary, index): SelfIterationSupervisorLaneItem[] => {
      const payload = asRecord(summary.payload)
      if (!payload) return []

      const eventId = stableSummaryId(summary, index)
      const requestedBy = summary.requestedBy ?? asStringValue(payload.requestedBy)
      const delivery = summary.delivery ?? asStringValue(payload.delivery)
      const taskId = asStringValue(payload.taskId)
      return [
        {
          id: `supervisor-lane:${eventId}`,
          eventId,
          taskId,
          runId: summary.runId ?? '',
          action: summary.action,
          title: summary.title,
          summary: summary.summary,
          requestedBy,
          delivery,
          tone: toneFor(summary.action, payload),
          createdAt: summary.createdAt ?? 0,
          details: detailsFor(summary.runId, summary.summary, summary.action, payload),
        },
      ]
    })
    .slice(0, limit)
}

/** 从 workspace 级自迭代账本中提取外部 supervisor 控制事件。 */
export function buildSupervisorLaneItems(
  events: readonly SelfIterationEventRecord[],
  limit = 24
): SelfIterationSupervisorLaneItem[] {
  const summaries = events
    .map((event) => eventToSupervisorSummary(event))
    .filter((summary): summary is SelfIterationSupervisorEventSummary => !!summary)
  return buildSupervisorLaneItemsFromEventSummaries(summaries, limit)
}
