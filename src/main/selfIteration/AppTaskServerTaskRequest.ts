import type {
  SelfIterationAbortRunRequest,
  SelfIterationRunEventTailRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparationRequest,
} from '@shared/types'

import {
  optionalNumberValue,
  optionalStringArrayValue,
  optionalStringEnumValue,
  optionalStringValue,
  optionalTypedPlainObjectValue,
  requireBooleanValue,
  requireNumberValue,
  requirePlainObjectValue,
  requireStringEnumValue,
  requireStringValue,
} from './AppTaskServerRequest'
import { createSelfIterationTaskId } from './TaskGateway'

const SelfIterationTaskModes = ['analyze', 'edit', 'verify', 'repair', 'full-loop'] as const satisfies ReadonlyArray<SelfIterationTaskRequest['mode']>
const SelfIterationTaskQualityPolicies = ['changed', 'focused', 'full'] as const satisfies ReadonlyArray<SelfIterationTaskRequest['qualityPolicy']>
const SelfIterationSnapshotScopes = ['session', 'workspace'] as const satisfies ReadonlyArray<SelfIterationRunEventTailRequest['scope']>

function normalizeExecutionRequest(
  body: Record<string, unknown>
): SelfIterationTaskExecutionRequest {
  const maybeRequest = body.request
  const request = requireSelfIterationTaskRequest(
    isPlainObject(maybeRequest) ? maybeRequest : body,
    'request'
  )

  return {
    request,
    taskId: toOptional(optionalStringValue(body.taskId, 'taskId')),
    sessionId: toOptional(optionalStringValue(body.sessionId, 'sessionId')),
    timeoutMs: toOptional(optionalNumberValue(body.timeoutMs, 'timeoutMs')),
  }
}

function normalizePreparationRequest(
  body: Record<string, unknown>
): SelfIterationTaskRunPreparationRequest {
  const maybeRequest = body.request
  const request = requireSelfIterationTaskRequest(
    isPlainObject(maybeRequest) ? maybeRequest : body,
    'request'
  )

  return {
    request,
    taskId: toOptional(optionalStringValue(body.taskId, 'taskId')),
    sessionId: toOptional(optionalStringValue(body.sessionId, 'sessionId')),
  }
}

function requireSelfIterationTaskRequest(value: unknown, field: string): SelfIterationTaskRequest {
  const record = requirePlainObjectValue(value, field)
  const request: SelfIterationTaskRequest = {
    objective: requireStringValue(record.objective, `${field}.objective`),
    mode: requireStringEnumValue(record.mode, `${field}.mode`, SelfIterationTaskModes),
    workspaceRoot: requireStringValue(record.workspaceRoot, `${field}.workspaceRoot`),
    maxRounds: requireNumberValue(record.maxRounds, `${field}.maxRounds`),
    qualityPolicy: requireStringEnumValue(
      record.qualityPolicy,
      `${field}.qualityPolicy`,
      SelfIterationTaskQualityPolicies
    ),
    allowPromotion: requireBooleanValue(record.allowPromotion, `${field}.allowPromotion`),
  }

  const targetBranch = optionalStringValue(record.targetBranch, `${field}.targetBranch`)
  if (targetBranch) request.targetBranch = targetBranch

  const requiredEvidence = optionalStringArrayValue(
    record.requiredEvidence,
    `${field}.requiredEvidence`
  )
  if (!requiredEvidence.isEmpty) {
    request.requiredEvidence = requiredEvidence as SelfIterationTaskRequest['requiredEvidence']
  }

  const executionProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['executionProfile']>(
    record.executionProfile,
    `${field}.executionProfile`
  )
  if (executionProfile) request.executionProfile = executionProfile

  const pluginProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['pluginProfile']>(
    record.pluginProfile,
    `${field}.pluginProfile`
  )
  if (pluginProfile) request.pluginProfile = pluginProfile

  const permissionProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['permissionProfile']>(
    record.permissionProfile,
    `${field}.permissionProfile`
  )
  if (permissionProfile) request.permissionProfile = permissionProfile

  const supervisorProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['supervisorProfile']>(
    record.supervisorProfile,
    `${field}.supervisorProfile`
  )
  if (supervisorProfile) request.supervisorProfile = supervisorProfile

  return request
}

function normalizeRunEventTailRequest(body: Record<string, unknown>): SelfIterationRunEventTailRequest {
  return {
    sessionId: requireStringValue(body.sessionId, 'sessionId'),
    workspaceRoot: requireStringValue(body.workspaceRoot, 'workspaceRoot'),
    runId: toOptional(optionalStringValue(body.runId, 'runId')),
    eventLimit: toOptional(optionalNumberValue(body.eventLimit, 'eventLimit')),
    runLimit: toOptional(optionalNumberValue(body.runLimit, 'runLimit')),
    scope: toOptional(optionalStringEnumValue(body.scope, 'scope', SelfIterationSnapshotScopes)),
    afterEventCreatedAt: toOptional(
      optionalNumberValue(body.afterEventCreatedAt, 'afterEventCreatedAt')
    ),
  }
}

function normalizeAbortRunRequest(body: Record<string, unknown>): SelfIterationAbortRunRequest {
  return {
    runId: requireStringValue(body.runId, 'runId'),
    workspaceRoot: requireStringValue(body.workspaceRoot, 'workspaceRoot'),
    reason: toOptional(optionalStringValue(body.reason, 'reason')),
    requestedBy: toOptional(optionalStringValue(body.requestedBy, 'requestedBy')),
  }
}

function createGatewayDevSessionId(taskId: string): string {
  return `session-${taskId}`
}

function withGatewayTaskIdentity(
  request: SelfIterationTaskExecutionRequest
): SelfIterationTaskExecutionRequest {
  const taskId = request.taskId ?? createSelfIterationTaskId()
  return {
    ...request,
    taskId,
    sessionId: request.sessionId ?? createGatewayDevSessionId(taskId),
  }
}

function withGatewayPreparationIdentity(
  request: SelfIterationTaskRunPreparationRequest
): SelfIterationTaskRunPreparationRequest {
  const taskId = request.taskId ?? createSelfIterationTaskId()
  return {
    ...request,
    taskId,
    sessionId: request.sessionId ?? createGatewayDevSessionId(taskId),
  }
}

function basenameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

function truncateTitleText(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/g, ' ')
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength - 3)}...`
}

function buildGatewayDevSessionTitle(request: SelfIterationTaskRequest): string {
  const workspaceName = basenameFromPath(request.workspaceRoot)
  const objective = truncateTitleText(request.objective, 56)
  return objective ? `${workspaceName}: ${objective}` : `Dev Session: ${workspaceName}`
}

export {
  buildGatewayDevSessionTitle,
  createGatewayDevSessionId,
  normalizeAbortRunRequest,
  normalizeExecutionRequest,
  normalizePreparationRequest,
  normalizeRunEventTailRequest,
  requireSelfIterationTaskRequest,
  withGatewayPreparationIdentity,
  withGatewayTaskIdentity,
}
