import type {
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorApprovalRiskLevel,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorQualityStatus,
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
import type { AppTaskServerRuntimeDelivery } from './AppTaskServerRuntimeDelivery'
import {
  type AppTaskServerSupervisorControlArtifactStore,
  resolveSupervisorLedgerRunContext,
  resolveSupervisorRuntimeControlContext,
} from './AppTaskServerSupervisorControlRequest'
import {
  recordSupervisorEvaluationControl,
  recordSupervisorProfileControl,
  recordSupervisorQualityControl,
  recordSupervisorTurnControl,
  type SupervisorEvaluationControlRequest,
  type SupervisorProfileControlRequest,
  type SupervisorQualityControlRequest,
  type SupervisorTurnControlRequest,
} from './AppTaskServerSupervisorLedgerControl'
import {
  recordSupervisorApprovalControl,
  recordSupervisorMessageControl,
  type SupervisorAppendMessageControlRequest,
  type SupervisorProvideApprovalControlRequest,
} from './AppTaskServerSupervisorRuntimeControl'

interface AppTaskServerSupervisorControlsServicePort {
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
}

interface AppTaskServerSupervisorControlsOptions {
  service: AppTaskServerSupervisorControlsServicePort
  artifactStore: AppTaskServerSupervisorControlArtifactStore
  runtimeDelivery: AppTaskServerRuntimeDelivery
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

    const turnRequest: SupervisorTurnControlRequest = {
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

    return recordSupervisorTurnControl(this.options.service, turnRequest)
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
    const evaluationRequest: SupervisorEvaluationControlRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      summary,
      evaluation,
      loop,
    }
    return recordSupervisorEvaluationControl(this.options.service, evaluationRequest)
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

    const appendRequest: SupervisorAppendMessageControlRequest = {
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
    return recordSupervisorMessageControl({
      service: this.options.service,
      request: appendRequest,
      runtimeDelivery,
    })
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

    const controlRequest: SupervisorProfileControlRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      profile,
    }
    return recordSupervisorProfileControl(this.options.service, controlRequest, route)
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
    const qualityRequest: SupervisorQualityControlRequest = {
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

    return recordSupervisorQualityControl(this.options.service, qualityRequest)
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

    const approvalRequest: SupervisorProvideApprovalControlRequest = {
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
    return recordSupervisorApprovalControl({
      service: this.options.service,
      request: approvalRequest,
      runtimeDelivery,
    })
  }
}

export { AppTaskServerSupervisorControls }
export type { AppTaskServerSupervisorControlsServicePort }
