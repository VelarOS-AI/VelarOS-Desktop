import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskStatus,
} from '@shared/types'

import { requireQueryString } from './AppTaskServerRequest'
import {
  normalizeAbortRunRequest,
  normalizeExecutionRequest,
  normalizePreparationRequest,
  normalizeRunEventTailRequest,
  withGatewayPreparationIdentity,
  withGatewayTaskIdentity,
} from './AppTaskServerTaskRequest'

interface AppTaskServerTaskLifecycleServicePort {
  buildTaskGatewayPlan(request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan
  prepareTaskRun(
    request: SelfIterationTaskRequest,
    options?: {
      taskId?: string
      sessionId?: string
    }
  ): SelfIterationTaskRunPreparation
  executeTaskRun(
    request: SelfIterationTaskExecutionRequest
  ): Promise<SelfIterationTaskExecutionResult>
  getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail
  abortRun(request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult
}

interface AppTaskServerTaskLifecycleArtifactStore {
  readLatestTaskStatus(workspaceRoot: string): SelfIterationTaskStatus
  readTaskStatus(workspaceRoot: string, taskId: string): SelfIterationTaskStatus
  writeAppExecutionResult(
    request: SelfIterationTaskExecutionRequest,
    result: SelfIterationTaskExecutionResult
  ): {
    status: SelfIterationTaskStatus
    result: SelfIterationTaskStatus['result']
  }
}

interface AppTaskServerDevSessionUpsertInput {
  request: SelfIterationTaskRequest
  taskId: string
  sessionId: string
  runId?: LooseOptional<string>
  isStreaming: boolean
}

interface AppTaskServerTaskLifecycleOptions {
  service: AppTaskServerTaskLifecycleServicePort
  artifactStore: AppTaskServerTaskLifecycleArtifactStore
  onDevSessionUpsert(input: AppTaskServerDevSessionUpsertInput): void
}

class AppTaskServerTaskLifecycle {
  constructor(private readonly options: AppTaskServerTaskLifecycleOptions) {}

  public readLatestStatus(url: URL): {
    status: SelfIterationTaskStatus
    result: SelfIterationTaskStatus['result']
    evaluation: SelfIterationTaskStatus['evaluation']
    artifacts: SelfIterationTaskStatus['artifacts']
  } {
    const status = this.options.artifactStore.readLatestTaskStatus(
      requireQueryString(url, 'workspaceRoot')
    )
    return {
      status,
      result: status.result,
      evaluation: status.evaluation,
      artifacts: status.artifacts,
    }
  }

  public planTask(body: Record<string, unknown>): { plan: SelfIterationTaskGatewayPlan } {
    const prepared = normalizePreparationRequest(body)
    return {
      plan: this.options.service.buildTaskGatewayPlan(prepared.request),
    }
  }

  public prepareTask(body: Record<string, unknown>): {
    preparation: SelfIterationTaskRunPreparation
  } {
    const prepared = withGatewayPreparationIdentity(normalizePreparationRequest(body))
    const preparation = this.options.service.prepareTaskRun(prepared.request, {
      taskId: prepared.taskId,
      sessionId: prepared.sessionId,
    })
    this.options.onDevSessionUpsert({
      request: prepared.request,
      taskId: preparation.taskId,
      sessionId: preparation.run.sessionId,
      runId: preparation.run.id,
      isStreaming: false,
    })
    return { preparation }
  }

  public async executeTask(body: Record<string, unknown>): Promise<{
    execution: SelfIterationTaskExecutionResult
    status: SelfIterationTaskStatus
    result: SelfIterationTaskStatus['result']
    artifacts: SelfIterationTaskStatus['artifacts']
    evaluation: SelfIterationTaskExecutionResult['evaluation']
    runnerExecution: SelfIterationTaskExecutionResult['runnerExecution']
    qualityEvidence: SelfIterationTaskExecutionResult['qualityEvidence']
  }> {
    const executionRequest = withGatewayTaskIdentity(normalizeExecutionRequest(body))
    this.options.onDevSessionUpsert({
      request: executionRequest.request,
      taskId: executionRequest.taskId!,
      sessionId: executionRequest.sessionId!,
      runId: null,
      isStreaming: true,
    })
    const execution = await this.options.service.executeTaskRun(executionRequest)
    const persisted = this.options.artifactStore.writeAppExecutionResult(
      executionRequest,
      execution
    )
    return {
      execution,
      status: persisted.status,
      result: persisted.result,
      artifacts: persisted.status.artifacts,
      evaluation: execution.evaluation,
      runnerExecution: execution.runnerExecution,
      qualityEvidence: execution.qualityEvidence,
    }
  }

  public readTaskStatus(
    url: URL,
    taskId: string
  ): {
    status: SelfIterationTaskStatus
    result: SelfIterationTaskStatus['result']
    evaluation: SelfIterationTaskStatus['evaluation']
    artifacts: SelfIterationTaskStatus['artifacts']
  } {
    const status = this.options.artifactStore.readTaskStatus(
      requireQueryString(url, 'workspaceRoot'),
      taskId
    )
    return {
      status,
      result: status.result,
      evaluation: status.evaluation,
      artifacts: status.artifacts,
    }
  }

  public readRunEventTail(body: Record<string, unknown>): {
    tail: SelfIterationRunEventTail
  } {
    return {
      tail: this.options.service.getRunEventTail(normalizeRunEventTailRequest(body)),
    }
  }

  public abortRun(body: Record<string, unknown>): {
    abort: SelfIterationAbortRunResult
  } {
    return {
      abort: this.options.service.abortRun(normalizeAbortRunRequest(body)),
    }
  }
}

export { AppTaskServerTaskLifecycle }
export type {
  AppTaskServerDevSessionUpsertInput,
  AppTaskServerTaskLifecycleServicePort,
}
