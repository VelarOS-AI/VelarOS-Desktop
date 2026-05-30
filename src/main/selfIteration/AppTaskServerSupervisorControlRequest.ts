import { AppError } from '@shared/error'
import type { SelfIterationTaskStatus } from '@shared/types'

import {
  optionalStringValue,
  requireQueryString,
} from './AppTaskServerRequest'
import type { AppTaskServerRuntimeDelivery } from './AppTaskServerRuntimeDelivery'

interface AppTaskServerSupervisorControlArtifactStore {
  readTaskStatus(workspaceRoot: string, taskId: string): SelfIterationTaskStatus
}

interface ResolveSupervisorLedgerRunContextOptions {
  url: URL
  taskId: string
  body: Record<string, unknown>
  artifactStore: AppTaskServerSupervisorControlArtifactStore
  missingRunIdMessage: string
}

interface ResolveSupervisorRuntimeControlContextOptions
  extends ResolveSupervisorLedgerRunContextOptions {
  runtimeDelivery: AppTaskServerRuntimeDelivery
}

interface SupervisorLedgerRunContext {
  workspaceRoot: string
  requestedBy: string
  runId: string
}

interface SupervisorRuntimeControlContext extends SupervisorLedgerRunContext {
  taskStatus: Nullable<SelfIterationTaskStatus>
}

function resolveSupervisorControlWorkspaceRoot(
  url: URL,
  body: Record<string, unknown>
): string {
  return optionalStringValue(body.workspaceRoot, 'workspaceRoot') ?? requireQueryString(url, 'workspaceRoot')
}

function resolveSupervisorControlRequestedBy(body: Record<string, unknown>): string {
  return optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
}

function resolveSupervisorLedgerRunContext({
  url,
  taskId,
  body,
  artifactStore,
  missingRunIdMessage,
}: ResolveSupervisorLedgerRunContextOptions): SupervisorLedgerRunContext {
  const workspaceRoot = resolveSupervisorControlWorkspaceRoot(url, body)
  const requestedBy = resolveSupervisorControlRequestedBy(body)
  const runId =
    optionalStringValue(body.runId, 'runId') ??
    artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

  if (!runId) {
    throw new AppError('VALIDATION', missingRunIdMessage)
  }

  return {
    workspaceRoot,
    requestedBy,
    runId,
  }
}

function resolveSupervisorRuntimeControlContext({
  url,
  taskId,
  body,
  artifactStore,
  runtimeDelivery,
  missingRunIdMessage,
}: ResolveSupervisorRuntimeControlContextOptions): SupervisorRuntimeControlContext {
  const workspaceRoot = resolveSupervisorControlWorkspaceRoot(url, body)
  const requestedBy = resolveSupervisorControlRequestedBy(body)
  const explicitRunId = optionalStringValue(body.runId, 'runId')
  const taskStatus = explicitRunId
    ? runtimeDelivery.readTaskStatusIfAvailable(workspaceRoot, taskId)
    : artifactStore.readTaskStatus(workspaceRoot, taskId)
  const runId = explicitRunId ?? taskStatus?.runner.runId

  if (!runId) {
    throw new AppError('VALIDATION', missingRunIdMessage)
  }

  return {
    workspaceRoot,
    requestedBy,
    runId,
    taskStatus,
  }
}

export {
  resolveSupervisorControlRequestedBy,
  resolveSupervisorControlWorkspaceRoot,
  resolveSupervisorLedgerRunContext,
  resolveSupervisorRuntimeControlContext,
}
export type {
  AppTaskServerSupervisorControlArtifactStore,
  SupervisorLedgerRunContext,
  SupervisorRuntimeControlContext,
}
