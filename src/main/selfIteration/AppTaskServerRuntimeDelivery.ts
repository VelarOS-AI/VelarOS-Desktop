import type {
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  SelfIterationSupervisorAppendMessageRequest,
  SelfIterationSupervisorProvideApprovalRequest,
  SelfIterationTaskStatus,
} from '@shared/types'

import { notFoundAppError } from './AppTaskServerRequest'

interface AppTaskServerRuntimeDeliveryServicePort {
  provideExecutionInput(request: ExecutionProvideInputRequest): ExecutionRecord
  resolveExecutionConfirmation(request: ExecutionResolveConfirmationRequest): ExecutionRecord
}

interface AppTaskServerRuntimeDeliveryArtifactStore {
  readTaskStatus(workspaceRoot: string, taskId: string): SelfIterationTaskStatus
}

interface SelfIterationSupervisorRuntimeDelivery {
  execution: Nullable<ExecutionRecord>
  skippedReason: Nullable<string>
}

function summarizeRuntimeExecution(execution: ExecutionRecord): Record<string, unknown> {
  return {
    executionId: execution.id,
    sourceSessionId: execution.sourceSessionId,
    status: execution.status,
    roleId: execution.roleId,
    currentTaskId: execution.currentTaskId,
    awaitingConfirmation: execution.awaitingConfirmation,
    awaitingInput: execution.awaitingInput,
  }
}

/** Bridges supervisor controls into an active internal runtime when one is waiting. */
class AppTaskServerRuntimeDelivery {
  constructor(
    private readonly service: AppTaskServerRuntimeDeliveryServicePort,
    private readonly artifactStore: AppTaskServerRuntimeDeliveryArtifactStore
  ) {}

  public readTaskStatusIfAvailable(
    workspaceRoot: string,
    taskId: string
  ): Nullable<SelfIterationTaskStatus> {
    try {
      return this.artifactStore.readTaskStatus(workspaceRoot, taskId)
    } catch (error) {
      if (notFoundAppError(error)) {
        return null
      }
      throw error
    }
  }

  public tryProvideRuntimeInput(
    taskStatus: Nullable<SelfIterationTaskStatus>,
    request: SelfIterationSupervisorAppendMessageRequest
  ): SelfIterationSupervisorRuntimeDelivery {
    if (request.target !== 'internal-ai-debug-session') {
      return {
        execution: null,
        skippedReason: 'Supervisor note target does not deliver into the internal AI runtime.',
      }
    }

    if (!taskStatus) {
      return {
        execution: null,
        skippedReason:
          'Task status artifact is not available, so the internal session cannot be resolved.',
      }
    }

    try {
      return {
        execution: this.service.provideExecutionInput({
          sessionId: taskStatus.runner.sessionId,
          answer: request.message,
        }),
        skippedReason: null,
      }
    } catch (error) {
      const appError = notFoundAppError(error)
      if (appError) {
        return {
          execution: null,
          skippedReason: appError.message,
        }
      }
      throw error
    }
  }

  public tryResolveRuntimeConfirmation(
    taskStatus: Nullable<SelfIterationTaskStatus>,
    request: SelfIterationSupervisorProvideApprovalRequest
  ): SelfIterationSupervisorRuntimeDelivery {
    if (!taskStatus) {
      return {
        execution: null,
        skippedReason:
          'Task status artifact is not available, so the internal session cannot be resolved.',
      }
    }

    try {
      const confirmationRequest: ExecutionResolveConfirmationRequest = {
        sessionId: taskStatus.runner.sessionId,
        approved: request.decision === 'approved',
      }
      if (request.reason) {
        confirmationRequest.rejectionMessage = request.reason
      }

      return {
        execution: this.service.resolveExecutionConfirmation(confirmationRequest),
        skippedReason: null,
      }
    } catch (error) {
      const appError = notFoundAppError(error)
      if (appError) {
        return {
          execution: null,
          skippedReason: appError.message,
        }
      }
      throw error
    }
  }
}

export { AppTaskServerRuntimeDelivery, summarizeRuntimeExecution }
export type { SelfIterationSupervisorRuntimeDelivery }
