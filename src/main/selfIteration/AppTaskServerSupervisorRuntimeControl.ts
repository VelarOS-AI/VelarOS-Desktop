import type {
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationSupervisorAppendMessageRequest,
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorProvideApprovalRequest,
} from '@shared/types'

import {
  type SelfIterationSupervisorRuntimeDelivery,
  summarizeRuntimeExecution,
} from './AppTaskServerRuntimeDelivery'
import { messagePreview } from './AppTaskServerSupervisorControlPresentation'

interface SupervisorRuntimeControlServicePort {
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
}

type SupervisorAppendMessageControlRequest = Omit<
  SelfIterationSupervisorAppendMessageRequest,
  'requestedBy' | 'runId'
> & {
  requestedBy: string
  runId: string
}

type SupervisorProvideApprovalControlRequest = Omit<
  SelfIterationSupervisorProvideApprovalRequest,
  'requestedBy' | 'runId'
> & {
  requestedBy: string
  runId: string
}

function resolveSupervisorRuntimeControlDelivery(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): SelfIterationSupervisorControlResult['delivery'] {
  return runtimeDelivery.execution ? 'runtime-applied' : 'ledger-only'
}

function buildSupervisorRuntimeControlPayload(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): {
  runtimeExecution: Nullable<Record<string, unknown>>
  runtimeDeliverySkippedReason: Nullable<string>
} {
  return {
    runtimeExecution: runtimeDelivery.execution
      ? summarizeRuntimeExecution(runtimeDelivery.execution)
      : null,
    runtimeDeliverySkippedReason: toNullable(runtimeDelivery.skippedReason),
  }
}

function buildSupervisorMessageControlNextActions(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): string[] {
  return runtimeDelivery.execution
    ? [
        'Use observe_task or POST /runs/events to confirm the runtime-applied supervisor message is visible in the run ledger.',
        'Continue observing the internal AI execution; it should resume from the external supervisor input.',
      ]
    : [
        'Use observe_task or POST /runs/events to confirm the message is visible in the run ledger.',
        'No internal execution was waiting for input, so this message remains an auditable supervisor event for the next repair or control turn.',
      ]
}

function buildSupervisorApprovalControlTitle(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery,
  decision: SelfIterationSupervisorApprovalDecision
): string {
  if (runtimeDelivery.execution) {
    return decision === 'approved'
      ? 'Supervisor approval applied to runtime'
      : 'Supervisor denial applied to runtime'
  }

  return decision === 'approved' ? 'Supervisor approval granted' : 'Supervisor approval denied'
}

function buildSupervisorApprovalControlNextActions(
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
): string[] {
  return runtimeDelivery.execution
    ? [
        'Use observe_task or POST /runs/events to confirm the runtime-applied approval is visible in the run ledger.',
        'Continue observing the internal AI execution; it should resume from the external supervisor decision.',
      ]
    : [
        'Use observe_task or POST /runs/events to confirm the approval control is visible in the run ledger.',
        'No internal execution was waiting for confirmation, so this approval remains an auditable supervisor event for the next repair or control turn.',
      ]
}

function recordSupervisorMessageControl({
  service,
  request,
  runtimeDelivery,
}: {
  service: SupervisorRuntimeControlServicePort
  request: SupervisorAppendMessageControlRequest
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
}): SelfIterationSupervisorControlResult {
  const delivery = resolveSupervisorRuntimeControlDelivery(runtimeDelivery)
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'user-command',
    title: runtimeDelivery.execution
      ? 'Supervisor message delivered to runtime'
      : 'Supervisor message appended',
    summary: messagePreview(request.message),
    payload: {
      action: 'append-message',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      target: request.target,
      delivery,
      message: request.message,
      ...buildSupervisorRuntimeControlPayload(runtimeDelivery),
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: 'append-message',
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery,
    event,
    nextActions: buildSupervisorMessageControlNextActions(runtimeDelivery),
  }
}

function recordSupervisorApprovalControl({
  service,
  request,
  runtimeDelivery,
}: {
  service: SupervisorRuntimeControlServicePort
  request: SupervisorProvideApprovalControlRequest
  runtimeDelivery: SelfIterationSupervisorRuntimeDelivery
}): SelfIterationSupervisorControlResult {
  const delivery = resolveSupervisorRuntimeControlDelivery(runtimeDelivery)
  const event = service.appendEvent({
    runId: request.runId,
    kind: 'user-command',
    title: buildSupervisorApprovalControlTitle(runtimeDelivery, request.decision),
    summary: request.reason ?? `${request.decision} ${request.riskLevel} risk request`,
    payload: {
      action: 'provide-approval',
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      requestedBy: request.requestedBy,
      delivery,
      decision: request.decision,
      riskLevel: request.riskLevel,
      approvalId: toNullable(request.approvalId),
      target: toNullable(request.target),
      reason: toNullable(request.reason),
      ...buildSupervisorRuntimeControlPayload(runtimeDelivery),
    },
  })

  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationSupervisorControlResult',
    generatedAt: new Date().toISOString(),
    action: 'provide-approval',
    taskId: request.taskId,
    runId: request.runId,
    status: 'recorded',
    delivery,
    event,
    nextActions: buildSupervisorApprovalControlNextActions(runtimeDelivery),
  }
}

export {
  buildSupervisorApprovalControlNextActions,
  buildSupervisorApprovalControlTitle,
  buildSupervisorMessageControlNextActions,
  buildSupervisorRuntimeControlPayload,
  recordSupervisorApprovalControl,
  recordSupervisorMessageControl,
  resolveSupervisorRuntimeControlDelivery,
}
export type {
  SupervisorAppendMessageControlRequest,
  SupervisorProvideApprovalControlRequest,
  SupervisorRuntimeControlServicePort,
}
