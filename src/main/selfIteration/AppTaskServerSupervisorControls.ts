import type {
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationSupervisorAppendMessageRequest,
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorApprovalRiskLevel,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorProvideApprovalRequest,
  SelfIterationSupervisorQualityStatus,
  SelfIterationSupervisorRecordEvaluationRequest,
  SelfIterationSupervisorRecordTurnRequest,
  SelfIterationSupervisorRunQualityRequest,
  SelfIterationTaskQualityPolicy,
} from '@shared/types'

import {
  optionalPlainObjectValue,
  optionalStringArrayValue,
  optionalStringValue,
  requirePlainObjectValue,
  requireStringEnumValue,
  requireStringValue,
} from './AppTaskServerRequest'
import type { SelfIterationSupervisorProfileControlRoute } from './AppTaskServerRoutes'
import {
  profileControlRuntimeSkippedReason,
  type SelfIterationSupervisorProfileControlRequest,
} from './AppTaskServerRoutes'
import type { AppTaskServerRuntimeDelivery } from './AppTaskServerRuntimeDelivery'
import {
  type AppTaskServerSupervisorControlArtifactStore,
  resolveSupervisorLedgerRunContext,
  resolveSupervisorRuntimeControlContext,
} from './AppTaskServerSupervisorControlRequest'
import {
  buildSupervisorApprovalControlNextActions,
  buildSupervisorApprovalControlTitle,
  buildSupervisorMessageControlNextActions,
  buildSupervisorRuntimeControlPayload,
  resolveSupervisorRuntimeControlDelivery,
} from './AppTaskServerSupervisorRuntimeControl'

const MessagePreviewMaxLength = 240

interface AppTaskServerSupervisorControlsServicePort {
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
}

interface AppTaskServerSupervisorControlsOptions {
  service: AppTaskServerSupervisorControlsServicePort
  artifactStore: AppTaskServerSupervisorControlArtifactStore
  runtimeDelivery: AppTaskServerRuntimeDelivery
}

function messagePreview(message: string): string {
  return message.length > MessagePreviewMaxLength
    ? `${message.slice(0, MessagePreviewMaxLength)}...[truncated]`
    : message
}

class AppTaskServerSupervisorControls {
  constructor(private readonly options: AppTaskServerSupervisorControlsOptions) {}

  public appendTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId } = resolveSupervisorLedgerRunContext({
      url,
      taskId,
      body,
      artifactStore: this.options.artifactStore,
      missingRunIdMessage:
        'Task has no runId; cannot record a supervisor turn in the run ledger.',
    })
    const observed = requireStringValue(body.observed, 'observed')
    const decision = requireStringValue(body.decision, 'decision')
    const actionSummary = optionalStringValue(body.actionSummary, 'actionSummary')
    const reasonSummary = optionalStringValue(body.reasonSummary, 'reasonSummary')
    const result = optionalStringValue(body.result, 'result')
    const nextWatch = optionalStringValue(body.nextWatch, 'nextWatch')

    const turnRequest: SelfIterationSupervisorRecordTurnRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      observed,
      decision,
      actionSummary: toOptional(actionSummary),
      reasonSummary: toOptional(reasonSummary),
      result: toOptional(result),
      nextWatch: toOptional(nextWatch),
    }

    const event = this.options.service.appendEvent({
      runId,
      kind: 'note',
      title: 'Supervisor turn recorded',
      summary: messagePreview(decision),
      payload: {
        action: 'record-supervisor-turn',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        observed: turnRequest.observed,
        decision: turnRequest.decision,
        actionSummary: toNullable(turnRequest.actionSummary),
        reasonSummary: toNullable(turnRequest.reasonSummary),
        result: toNullable(turnRequest.result),
        nextWatch: toNullable(turnRequest.nextWatch),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'record-supervisor-turn',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use the Supervisor Lane or observe_task to review this external AI loop turn next to the internal AI run events.',
        'Keep one supervisor turn per observe-decision-act cycle so future external agents can replay the debugging chain.',
      ],
    }
  }

  public appendEvaluation(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId } = resolveSupervisorLedgerRunContext({
      url,
      taskId,
      body,
      artifactStore: this.options.artifactStore,
      missingRunIdMessage:
        'Task has no runId; cannot record a supervisor evaluation in the run ledger.',
    })
    const evaluation = requirePlainObjectValue(body.evaluation, 'evaluation')
    const loop = optionalPlainObjectValue(body.loop, 'loop') ?? {}
    const summary =
      optionalStringValue(body.summary, 'summary') ??
      optionalStringValue(evaluation.summary, 'evaluation.summary') ??
      `Supervisor evaluation: ${optionalStringValue(evaluation.outcome, 'evaluation.outcome') ?? 'unknown'}`
    const evaluationRequest: SelfIterationSupervisorRecordEvaluationRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      summary,
      evaluation,
      loop,
    }
    const event = this.options.service.appendEvent({
      runId,
      kind: 'note',
      title: 'Supervisor evaluation recorded',
      summary: messagePreview(summary),
      payload: {
        action: 'record-supervisor-evaluation',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        evaluation: evaluationRequest.evaluation,
        loop: evaluationRequest.loop ?? {},
        outcome: toNullable(evaluation.outcome),
        stopReason: toNullable(evaluation.stopReason),
        repairActions: toNullable(evaluation.repairActions),
        qualityRuns: toNullable(evaluation.qualityRuns),
        latestQualityStatus: toNullable(evaluation.latestQualityStatus),
        latestQualityRunId: toNullable(evaluation.latestQualityRunId),
        finalTaskId: toNullable(evaluation.finalTaskId),
        issues: toNullable(evaluation.issues),
        nextActions: toNullable(evaluation.nextActions),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'record-supervisor-evaluation',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use the Supervisor Lane or observe_task to review the external supervisor evaluation.',
        'Use the recorded outcome, stop reason, and issues to decide the next control action.',
      ],
    }
  }

  public appendMessage(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId, taskStatus } =
      resolveSupervisorRuntimeControlContext({
        url,
        taskId,
        body,
        artifactStore: this.options.artifactStore,
        runtimeDelivery: this.options.runtimeDelivery,
        missingRunIdMessage:
          'Task has no runId; cannot append a supervisor message to the run ledger.',
      })
    const message = requireStringValue(body.message, 'message')
    const target = optionalStringValue(body.target, 'target') ?? 'internal-ai-debug-session'

    const appendRequest: SelfIterationSupervisorAppendMessageRequest = {
      taskId,
      workspaceRoot,
      runId,
      message,
      requestedBy,
      target: target === 'supervisor-note' ? 'supervisor-note' : 'internal-ai-debug-session',
    }
    const runtimeDelivery = this.options.runtimeDelivery.tryProvideRuntimeInput(
      taskStatus,
      appendRequest
    )
    const delivery = resolveSupervisorRuntimeControlDelivery(runtimeDelivery)
    const event = this.options.service.appendEvent({
      runId,
      kind: 'user-command',
      title: runtimeDelivery.execution
        ? 'Supervisor message delivered to runtime'
        : 'Supervisor message appended',
      summary: messagePreview(message),
      payload: {
        action: 'append-message',
        taskId,
        workspaceRoot,
        requestedBy,
        target: appendRequest.target,
        delivery,
        message,
        ...buildSupervisorRuntimeControlPayload(runtimeDelivery),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'append-message',
      taskId,
      runId,
      status: 'recorded',
      delivery,
      event,
      nextActions: buildSupervisorMessageControlNextActions(runtimeDelivery),
    }
  }

  public appendProfileControl(
    url: URL,
    taskId: string,
    route: SelfIterationSupervisorProfileControlRoute,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId } = resolveSupervisorLedgerRunContext({
      url,
      taskId,
      body,
      artifactStore: this.options.artifactStore,
      missingRunIdMessage:
        'Task has no runId; cannot record supervisor profile control in the run ledger.',
    })
    const profile = requirePlainObjectValue(body.profile, 'profile')

    const controlRequest: SelfIterationSupervisorProfileControlRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      profile,
    }
    const runtimeDeliverySkippedReason = profileControlRuntimeSkippedReason(route)
    const event = this.options.service.appendEvent({
      runId,
      kind: 'user-command',
      title: route.title,
      summary: route.summary,
      payload: {
        action: route.action,
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        profile: controlRequest.profile,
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
      taskId,
      runId,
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

  public appendQualityRun(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId } = resolveSupervisorLedgerRunContext({
      url,
      taskId,
      body,
      artifactStore: this.options.artifactStore,
      missingRunIdMessage:
        'Task has no runId; cannot record supervisor quality run in the run ledger.',
    })
    const qualityRunId = requireStringValue(body.qualityRunId, 'qualityRunId')
    const status = requireStringEnumValue<SelfIterationSupervisorQualityStatus>(
      body.status,
      'status',
      ['passed', 'failed', 'skipped', 'unknown']
    )
    const qualityPolicy = optionalStringValue(body.qualityPolicy, 'qualityPolicy')
    const policy = qualityPolicy
      ? requireStringEnumValue<SelfIterationTaskQualityPolicy>(qualityPolicy, 'qualityPolicy', [
          'changed',
          'focused',
          'full',
        ])
      : null
    const command = optionalStringValue(body.command, 'command')
    const suiteIds = optionalStringArrayValue(body.suiteIds, 'suiteIds')
    const artifacts = optionalPlainObjectValue(body.artifacts, 'artifacts') ?? {}
    const result = optionalPlainObjectValue(body.result, 'result') ?? {}
    const qualityRequest: SelfIterationSupervisorRunQualityRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      qualityRunId,
      status,
      suiteIds,
      artifacts,
      result,
      qualityPolicy: toOptional(policy),
      command: toOptional(command),
    }

    const event = this.options.service.appendEvent({
      runId,
      kind: 'verification',
      title: 'Supervisor quality run recorded',
      summary: `${qualityRunId}: ${status}`,
      payload: {
        action: 'run-quality',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'external-executed',
        qualityRunId: qualityRequest.qualityRunId,
        status: qualityRequest.status,
        suiteIds: qualityRequest.suiteIds ?? [],
        qualityPolicy: toNullable(qualityRequest.qualityPolicy),
        command: toNullable(qualityRequest.command),
        artifacts: qualityRequest.artifacts ?? {},
        result: qualityRequest.result ?? {},
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'run-quality',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'external-executed',
      event,
      nextActions: [
        'Use observe_task to confirm the external quality run is visible in the internal run ledger.',
        'Use the recorded quality artifacts to decide whether to repair code, prompts, tools, permissions, or docs.',
      ],
    }
  }

  public appendApproval(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const { workspaceRoot, requestedBy, runId, taskStatus } =
      resolveSupervisorRuntimeControlContext({
        url,
        taskId,
        body,
        artifactStore: this.options.artifactStore,
        runtimeDelivery: this.options.runtimeDelivery,
        missingRunIdMessage:
          'Task has no runId; cannot record supervisor approval in the run ledger.',
      })
    const decision = requireStringEnumValue<SelfIterationSupervisorApprovalDecision>(
      body.decision,
      'decision',
      ['approved', 'denied']
    )
    const riskLevel = requireStringEnumValue<SelfIterationSupervisorApprovalRiskLevel>(
      body.riskLevel,
      'riskLevel',
      ['low', 'high']
    )
    const reason = optionalStringValue(body.reason, 'reason')
    const approvalId = optionalStringValue(body.approvalId, 'approvalId')
    const target = optionalStringValue(body.target, 'target')

    const approvalRequest: SelfIterationSupervisorProvideApprovalRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      decision,
      riskLevel,
      approvalId: toOptional(approvalId),
      target: toOptional(target),
      reason: toOptional(reason),
    }

    const runtimeDelivery = this.options.runtimeDelivery.tryResolveRuntimeConfirmation(
      taskStatus,
      approvalRequest
    )
    const delivery = resolveSupervisorRuntimeControlDelivery(runtimeDelivery)
    const event = this.options.service.appendEvent({
      runId,
      kind: 'user-command',
      title: buildSupervisorApprovalControlTitle(runtimeDelivery, decision),
      summary: reason ?? `${decision} ${riskLevel} risk request`,
      payload: {
        action: 'provide-approval',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery,
        decision: approvalRequest.decision,
        riskLevel: approvalRequest.riskLevel,
        approvalId: toNullable(approvalRequest.approvalId),
        target: toNullable(approvalRequest.target),
        reason: toNullable(approvalRequest.reason),
        ...buildSupervisorRuntimeControlPayload(runtimeDelivery),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'provide-approval',
      taskId,
      runId,
      status: 'recorded',
      delivery,
      event,
      nextActions: buildSupervisorApprovalControlNextActions(runtimeDelivery),
    }
  }
}

export { AppTaskServerSupervisorControls }
export type { AppTaskServerSupervisorControlsServicePort }
