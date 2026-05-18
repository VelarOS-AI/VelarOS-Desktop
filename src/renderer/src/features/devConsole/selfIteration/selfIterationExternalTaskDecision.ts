import { asRecord } from '@utils'

import type {
  SelfIterationEventRecord,
  SelfIterationTaskEvaluation,
  SelfIterationTaskEvidenceKind,
  SelfIterationTaskRequest,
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
  outcome: string
  primaryCategory: string
  confidence: string
  summary: string
  nextActions: string[]
  request: Nullable<SelfIterationTaskRequest>
  repairRequest: Nullable<SelfIterationTaskRequest>
}

function asString(value: unknown): Nullable<string> {
  return typeof value === 'string' ? value : null
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function isTaskRequest(value: unknown): value is SelfIterationTaskRequest {
  const request = asRecord(value)
  return (
    !!request &&
    typeof request.objective === 'string' &&
    typeof request.mode === 'string' &&
    typeof request.workspaceRoot === 'string' &&
    typeof request.maxRounds === 'number' &&
    typeof request.qualityPolicy === 'string' &&
    typeof request.allowPromotion === 'boolean'
  )
}

function isTaskEvaluation(value: unknown): value is SelfIterationTaskEvaluation {
  const evaluation = asRecord(value)
  return (
    !!evaluation &&
    evaluation.kind === 'velaros.selfIterationTaskEvaluation' &&
    typeof evaluation.outcome === 'string' &&
    typeof evaluation.primaryCategory === 'string' &&
    typeof evaluation.confidence === 'string' &&
    typeof evaluation.summary === 'string'
  )
}

function requestFromDispatch(value: unknown): Nullable<SelfIterationTaskRequest> {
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
    maxRounds: typeof dispatch.maxRounds === 'number' ? dispatch.maxRounds : 1,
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
    const resultStatus = resultStatusForEvaluation(evaluation)
    const recommendedAction = actionFor(resultStatus, evaluation)
    return {
      taskId,
      createdAt: event.createdAt,
      recommendedAction,
      resultStatus,
      outcome: evaluation.outcome,
      primaryCategory: evaluation.primaryCategory,
      confidence: evaluation.confidence,
      summary: evaluation.summary,
      nextActions: evaluation.nextActions,
      request,
      repairRequest: buildRepairRequest(taskId, request, evaluation),
    }
  }

  return null
}
