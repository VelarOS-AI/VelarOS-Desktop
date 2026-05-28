import { asRecord } from '@utils'

import type {
  SelfIterationEventRecord,
  SelfIterationTaskEvaluation,
  SelfIterationTaskEvidenceKind,
  SelfIterationTaskQualityEvidence,
  SelfIterationTaskRequest,
  SelfIterationTaskRunnerExecution,
} from '@shared/types'

export type SelfIterationExternalTaskDecisionAction =
  | 'inspect-blocker'
  | 'inspect-result'
  | 'poll'
  | 'provide-input'
  | 'repair'
  | 'stop-passed'

export interface SelfIterationExternalTaskDecision {
  taskId: string
  createdAt: number
  recommendedAction: SelfIterationExternalTaskDecisionAction
  resultStatus: string
  runId: Nullable<string>
  runnerStatus: Nullable<string>
  outcome: string
  primaryCategory: string
  confidence: string
  summary: string
  signals: string[]
  nextActions: string[]
  request: Nullable<SelfIterationTaskRequest>
  qualityEvidence: Nullable<SelfIterationTaskQualityEvidence>
  recentEvents: SelfIterationExternalTaskEventSummary[]
  repairRequest: Nullable<SelfIterationTaskRequest>
}

export interface SelfIterationExternalTaskEventSummary {
  id: string
  kind: SelfIterationEventRecord['kind']
  title: string
  summary: Nullable<string>
  createdAt: number
}

function asString(value: any): Nullable<string> {
  return isString(value) ? value : null
}

function asStringArray(value: any): string[] {
  return isArray(value) ? value.filter((entry): entry is string => isString(entry)) : []
}

function isTaskRequest(value: any): value is SelfIterationTaskRequest {
  const request = asRecord(value)
  return (
    !!request &&
    isString(request.objective) &&
    isString(request.mode) &&
    isString(request.workspaceRoot) &&
    isNumber(request.maxRounds) &&
    isString(request.qualityPolicy) &&
    isBoolean(request.allowPromotion)
  )
}

function isTaskEvaluation(value: any): value is SelfIterationTaskEvaluation {
  const evaluation = asRecord(value)
  return (
    !!evaluation &&
    evaluation.kind === 'velaros.selfIterationTaskEvaluation' &&
    isString(evaluation.outcome) &&
    isString(evaluation.primaryCategory) &&
    isString(evaluation.confidence) &&
    isString(evaluation.summary)
  )
}

function isTaskQualityEvidence(value: any): value is SelfIterationTaskQualityEvidence {
  const evidence = asRecord(value)
  return (
    !!evidence &&
    evidence.kind === 'velaros.selfIterationTaskQualityEvidence' &&
    isString(evidence.status)
  )
}

function isTaskRunnerExecution(value: any): value is SelfIterationTaskRunnerExecution {
  const execution = asRecord(value)
  return (
    !!execution &&
    execution.kind === 'velaros.selfIterationTaskRunnerExecution' &&
    isString(execution.status)
  )
}

function requestFromDispatch(value: any): Nullable<SelfIterationTaskRequest> {
  const dispatch = asRecord(value)
  if (!dispatch) return null
  const objective = asString(dispatch.objective)
  const mode = asString(dispatch.mode)
  const workspaceRoot = asString(dispatch.workspaceRoot)
  const qualityPolicy = asString(dispatch.qualityPolicy)
  if (!objective || !mode || !workspaceRoot || !qualityPolicy) return null

  return {
    objective,
    mode: mode as SelfIterationTaskRequest['mode'],
    workspaceRoot,
    maxRounds:isNumber(dispatch.maxRounds) ? dispatch.maxRounds : 1,
    qualityPolicy: qualityPolicy as SelfIterationTaskRequest['qualityPolicy'],
    allowPromotion: !!dispatch.allowPromotion,
    requiredEvidence: asStringArray(dispatch.requiredEvidence) as SelfIterationTaskRequest['requiredEvidence'],
  }
}

function requestForTask(
  events: readonly SelfIterationEventRecord[],
  taskId: string
): Nullable<SelfIterationTaskRequest> {
  for (const event of events) {
    const payload = asRecord(event.payload)
    if (!payload || payload.taskId !== taskId) continue
    if (isTaskRequest(payload.request)) return payload.request
    const dispatchRequest = requestFromDispatch(payload.dispatch)
    if (dispatchRequest) return dispatchRequest
  }

  return null
}

function taskIdForEvent(event: SelfIterationEventRecord): Nullable<string> {
  const payload = asRecord(event.payload)
  if (!payload) return null
  const taskId = asString(payload.taskId)
  if (taskId) return taskId
  const dispatch = asRecord(payload.dispatch)
  return asString(dispatch?.taskId)
}

function recentEventsForTask(
  events: readonly SelfIterationEventRecord[],
  taskId: string
): SelfIterationExternalTaskEventSummary[] {
  return events
    .filter((event) => taskIdForEvent(event) === taskId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 4)
    .map((event) => ({
      id: event.id,
      kind: event.kind,
      title: event.title,
      summary: event.summary,
      createdAt: event.createdAt,
    }))
}

function firstPresentString(values: ReadonlyArray<LooseOptional<string>>): Nullable<string> {
  for (const value of values) {
    if (isString(value) && !value.isBlank) return value
  }

  return null
}

function resultStatusForEvaluation(evaluation: SelfIterationTaskEvaluation): string {
  switch (evaluation.outcome) {
    case 'passed':
      return 'passed'
    case 'blocked':
      return 'blocked'
    case 'needs-repair':
      return 'failed'
  }
}

function actionFor(
  resultStatus: string,
  evaluation: SelfIterationTaskEvaluation
): SelfIterationExternalTaskDecisionAction {
  if (resultStatus === 'passed' || evaluation.outcome === 'passed') return 'stop-passed'
  if (resultStatus === 'needs-input') return 'provide-input'
  if (resultStatus === 'failed' || evaluation.outcome === 'needs-repair') return 'repair'
  if (resultStatus === 'blocked' || evaluation.outcome === 'blocked') return 'inspect-blocker'
  return 'inspect-result'
}

function uniqueEvidence(request: SelfIterationTaskRequest): SelfIterationTaskEvidenceKind[] {
  const defaults: SelfIterationTaskEvidenceKind[] = ['diff', 'tests', 'quality-report']
  return [...new Set([...(request.requiredEvidence ?? []), ...defaults])]
}

function buildRepairRequest(
  taskId: string,
  request: Nullable<SelfIterationTaskRequest>,
  evaluation: SelfIterationTaskEvaluation
): Nullable<SelfIterationTaskRequest> {
  if (!request || evaluation.outcome !== 'needs-repair') return null

  return {
    ...request,
    objective: [
      `Repair self-iteration task ${taskId}: ${evaluation.summary}`,
      `Original objective: ${request.objective}`,
      `Primary category: ${evaluation.primaryCategory}`,
    ].join('\n\n'),
    mode: 'repair',
    maxRounds: Math.max(1, request.maxRounds),
    requiredEvidence: uniqueEvidence(request),
  }
}

/** 从 workspace 级自我迭代账本事件中推导最新外部任务决策。 */
export function pickLatestExternalTaskDecision(
  events: readonly SelfIterationEventRecord[]
): Nullable<SelfIterationExternalTaskDecision> {
  const orderedEvents = [...events].sort((a, b) => b.createdAt - a.createdAt)

  for (const event of orderedEvents) {
    const payload = asRecord(event.payload)
    const taskId = asString(payload?.taskId)
    const evaluation = isTaskEvaluation(payload?.evaluation) ? payload.evaluation : null
    if (!taskId || !evaluation) continue

    const request = requestForTask(orderedEvents, taskId)
    const runnerExecution = isTaskRunnerExecution(payload?.runnerExecution)
      ? payload.runnerExecution
      : null
    const qualityEvidence = isTaskQualityEvidence(payload?.qualityEvidence)
      ? payload.qualityEvidence
      : null
    const resultStatus = resultStatusForEvaluation(evaluation)
    const recommendedAction = actionFor(resultStatus, evaluation)
    return {
      taskId,
      createdAt: event.createdAt,
      recommendedAction,
      resultStatus,
      runId: firstPresentString([evaluation.runId, runnerExecution?.runId, qualityEvidence?.runId]),
      runnerStatus: toNullable(runnerExecution?.status),
      outcome: evaluation.outcome,
      primaryCategory: evaluation.primaryCategory,
      confidence: evaluation.confidence,
      summary: evaluation.summary,
      signals: evaluation.signals,
      nextActions: evaluation.nextActions,
      request,
      qualityEvidence,
      recentEvents: recentEventsForTask(orderedEvents, taskId),
      repairRequest: buildRepairRequest(taskId, request, evaluation),
    }
  }

  return null
}
