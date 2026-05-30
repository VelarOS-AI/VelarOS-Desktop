import type {
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorRecordEvaluationRequest,
  SelfIterationSupervisorRecordTurnRequest,
  SelfIterationSupervisorRunQualityRequest,
} from '@shared/types'

import {
  profileControlRuntimeSkippedReason,
  type SelfIterationSupervisorProfileControlRequest,
  type SelfIterationSupervisorProfileControlRoute,
} from './AppTaskServerRoutes'
import { messagePreview } from './AppTaskServerSupervisorControlPresentation'

interface SupervisorLedgerControlServicePort {
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
}

type SupervisorTurnControlRequest = Omit<
  SelfIterationSupervisorRecordTurnRequest,
  'requestedBy' | 'runId'
> & {
  requestedBy: string
  runId: string
}

type SupervisorEvaluationControlRequest = Omit<
  SelfIterationSupervisorRecordEvaluationRequest,
  'requestedBy' | 'runId' | 'summary'
> & {
  requestedBy: string
  runId: string
  summary: string
}

type SupervisorProfileControlRequest = Omit<
  SelfIterationSupervisorProfileControlRequest,
  'requestedBy' | 'runId'
> & {
  requestedBy: string
  runId: string
}

type SupervisorQualityControlRequest = Omit<
  SelfIterationSupervisorRunQualityRequest,
  'requestedBy' | 'runId'
> & {
  requestedBy: string
  runId: string
}

function recordSupervisorTurnControl(
  service: SupervisorLedgerControlServicePort,
  request: SupervisorTurnControlRequest
): SelfIterationSupervisorControlResult {
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'note',
    title: 'Supervisor turn recorded',
    summary: messagePreview(request.decision),
    payload: {
      action: 'record-supervisor-turn',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      delivery: 'ledger-only',
      observed: request.observed,
      decision: request.decision,
      actionSummary: toNullable(request.actionSummary),
      reasonSummary: toNullable(request.reasonSummary),
      result: toNullable(request.result),
      nextWatch: toNullable(request.nextWatch),
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: 'record-supervisor-turn',
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery: 'ledger-only',
    event,
    nextActions: [
      'Use the Supervisor Lane or observe_task to review this external AI loop turn next to the internal AI run events.',
      'Keep one supervisor turn per observe-decision-act cycle so future external agents can replay the debugging chain.',
    ],
  }
}

function recordSupervisorEvaluationControl(
  service: SupervisorLedgerControlServicePort,
  request: SupervisorEvaluationControlRequest
): SelfIterationSupervisorControlResult {
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'note',
    title: 'Supervisor evaluation recorded',
    summary: messagePreview(request.summary),
    payload: {
      action: 'record-supervisor-evaluation',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      delivery: 'ledger-only',
      evaluation: request.evaluation,
      loop: request.loop ?? {},
      outcome: toNullable(request.evaluation.outcome),
      stopReason: toNullable(request.evaluation.stopReason),
      repairActions: toNullable(request.evaluation.repairActions),
      qualityRuns: toNullable(request.evaluation.qualityRuns),
      latestQualityStatus: toNullable(request.evaluation.latestQualityStatus),
      latestQualityRunId: toNullable(request.evaluation.latestQualityRunId),
      finalTaskId: toNullable(request.evaluation.finalTaskId),
      issues: toNullable(request.evaluation.issues),
      nextActions: toNullable(request.evaluation.nextActions),
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: 'record-supervisor-evaluation',
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery: 'ledger-only',
    event,
    nextActions: [
      'Use the Supervisor Lane or observe_task to review the external supervisor evaluation.',
      'Use the recorded outcome, stop reason, and issues to decide the next control action.',
    ],
  }
}

function recordSupervisorProfileControl(
  service: SupervisorLedgerControlServicePort,
  request: SupervisorProfileControlRequest,
  route: SelfIterationSupervisorProfileControlRoute
): SelfIterationSupervisorControlResult {
  const runtimeDeliverySkippedReason = profileControlRuntimeSkippedReason(route)
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'user-command',
    title: route.title,
    summary: route.summary,
    payload: {
      action: route.action,
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      delivery: 'ledger-only',
      profile: request.profile,
      profileKind: route.profileKind,
      hotUpdateSupported: false,
      appliesTo: 'next-repair-task',
      effectiveScope: 'next-dispatched-internal-run',
      runtimeDeliverySkippedReason,
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: route.action,
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery: 'ledger-only',
    event,
    nextActions: [
      'Use observe_task or POST /runs/events to confirm the profile control is visible in the run ledger.',
      'The next repair or dispatched internal AI runner will consume this profile event; active executions are not hot-swapped.',
      runtimeDeliverySkippedReason,
    ],
  }
}

function recordSupervisorQualityControl(
  service: SupervisorLedgerControlServicePort,
  request: SupervisorQualityControlRequest
): SelfIterationSupervisorControlResult {
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'verification',
    title: 'Supervisor quality run recorded',
    summary: `${request.qualityRunId}: ${request.status}`,
    payload: {
      action: 'run-quality',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      delivery: 'external-executed',
      qualityRunId: request.qualityRunId,
      status: request.status,
      suiteIds: request.suiteIds ?? [],
      qualityPolicy: toNullable(request.qualityPolicy),
      command: toNullable(request.command),
      artifacts: request.artifacts ?? {},
      result: request.result ?? {},
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: 'run-quality',
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery: 'external-executed',
    event,
    nextActions: [
      'Use observe_task to confirm the external quality run is visible in the internal run ledger.',
      'Use the recorded quality artifacts to decide whether to repair code, prompts, tools, permissions, or docs.',
    ],
  }
}

export {
  recordSupervisorEvaluationControl,
  recordSupervisorProfileControl,
  recordSupervisorQualityControl,
  recordSupervisorTurnControl,
}
export type {
  SupervisorEvaluationControlRequest,
  SupervisorLedgerControlServicePort,
  SupervisorProfileControlRequest,
  SupervisorQualityControlRequest,
  SupervisorTurnControlRequest,
}
