import { asRecord } from '@utils'

import type { SelfIterationEventRecord, SelfIterationSupervisorControlAction } from '@shared/types'

export type SelfIterationSupervisorLaneTone = 'active' | 'default' | 'error' | 'success' | 'warning'

export type SelfIterationSupervisorLaneDetailKey =
  | 'actionSummary'
  | 'approval'
  | 'command'
  | 'decision'
  | 'delivery'
  | 'forceTarget'
  | 'message'
  | 'nextWatch'
  | 'observed'
  | 'profile'
  | 'qualityPolicy'
  | 'qualityRun'
  | 'reason'
  | 'requestedBy'
  | 'risk'
  | 'run'
  | 'status'
  | 'stopTarget'
  | 'suites'
  | 'turnResult'
  | 'target'
  | 'task'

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
  'provide-approval',
  'record-supervisor-turn',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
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
    case 'set-execution-profile':
    case 'set-permission-profile':
    case 'set-plugin-profile':
      return 'active'
    case 'record-supervisor-turn':
      return 'active'
    case 'append-message':
    default:
      return 'default'
  }
}

function detailsFor(
  event: SelfIterationEventRecord,
  action: SelfIterationSupervisorControlAction,
  payload: Record<string, unknown>
): SelfIterationSupervisorLaneDetail[] {
  const details: SelfIterationSupervisorLaneDetail[] = []
  appendDetail(details, 'task', payload.taskId)
  appendDetail(details, 'run', event.runId)
  appendDetail(details, 'requestedBy', payload.requestedBy)
  appendDetail(details, 'delivery', payload.delivery)

  switch (action) {
    case 'abort-run':
      appendDetail(details, 'reason', event.summary)
      appendDetail(details, 'stopTarget', payload.stopTarget)
      appendDetail(details, 'forceTarget', payload.forceTarget)
      appendDetail(details, 'turnResult', payload.targetStop)
      break
    case 'append-message':
      appendDetail(details, 'message', payload.message)
      break
    case 'provide-approval':
      appendDetail(details, 'decision', payload.decision)
      appendDetail(details, 'risk', payload.riskLevel)
      appendDetail(details, 'approval', payload.approvalId)
      appendDetail(details, 'target', payload.target)
      appendDetail(details, 'reason', payload.reason)
      break
    case 'record-supervisor-turn':
      appendDetail(details, 'observed', payload.observed)
      appendDetail(details, 'decision', payload.decision)
      appendDetail(details, 'actionSummary', payload.actionSummary)
      appendDetail(details, 'reason', payload.reasonSummary)
      appendDetail(details, 'turnResult', payload.result)
      appendDetail(details, 'nextWatch', payload.nextWatch)
      break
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
      break
  }

  return details
}

/** 从 workspace 级自迭代账本中提取外部 supervisor 控制事件。 */
export function buildSupervisorLaneItems(
  events: readonly SelfIterationEventRecord[],
  limit = 24
): SelfIterationSupervisorLaneItem[] {
  return [...events]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((event): SelfIterationSupervisorLaneItem[] => {
      const payload = asRecord(event.payload)
      if (!payload) return []
      const action = actionFromPayload(payload.action)
      if (!action) return []

      const requestedBy = asStringValue(payload.requestedBy)
      const delivery = asStringValue(payload.delivery)
      const taskId = asStringValue(payload.taskId)
      return [
        {
          id: `supervisor-lane:${event.id}`,
          eventId: event.id,
          taskId,
          runId: event.runId,
          action,
          title: event.title,
          summary: event.summary,
          requestedBy,
          delivery,
          tone: toneFor(action, payload),
          createdAt: event.createdAt,
          details: detailsFor(event, action, payload),
        },
      ]
    })
    .slice(0, limit)
}
