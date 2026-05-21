import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'

import { AppError } from '@shared/error'
import type {
  SelfIterationTaskEvaluation,
  SelfIterationTaskEvidence,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskRequest,
  SelfIterationTaskResult,
  SelfIterationTaskResultStatus,
  SelfIterationTaskRunnerReference,
  SelfIterationTaskStatus,
  SelfIterationTaskStatusArtifacts,
} from '@shared/types'

const TaskArtifactRoot = '.velaros/self-iteration'

interface SelfIterationTaskArtifactWriteResult {
  taskDir: string
  status: SelfIterationTaskStatus
  result: SelfIterationTaskResult
  ledger: Record<string, unknown>
}

interface SelfIterationTaskLedger {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskRun'
  taskId: string
  status: SelfIterationTaskResultStatus
  request: SelfIterationTaskRequest
  qualityEvidence?: LooseOptional<SelfIterationTaskStatus['qualityEvidence']>
  evaluation?: LooseOptional<SelfIterationTaskEvaluation>
  result: SelfIterationTaskResult
  artifacts: SelfIterationTaskStatusArtifacts
}

interface SelfIterationLatestTaskPointer {
  schemaVersion: 1
  taskId: string
  taskJsonPath?: string
}

export type SelfIterationTaskArtifactEntrypoint = 'app-http' | 'app-service'

interface WriteSelfIterationTaskArtifactOptions {
  entrypoint?: SelfIterationTaskArtifactEntrypoint
}

function toRepoPath(rootDir: string, absolutePath: string): string {
  const repoPath = relative(rootDir, absolutePath)
  return repoPath ? repoPath.split(sep).join('/') : '.'
}

function assertSafeTaskId(taskId: string): void {
  if (!taskId.trim() || taskId.includes('/') || taskId.includes('\\') || taskId.includes('..')) {
    throw new AppError('VALIDATION', `Invalid self-iteration task id: ${taskId}`)
  }
}

function readJsonFile<T>(path: string): T {
  if (!existsSync(path)) {
    throw new AppError('NOT_FOUND', `Self-iteration task artifact does not exist: ${path}`)
  }

  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as T
  } catch (error) {
    throw new AppError('VALIDATION', `Invalid self-iteration task artifact JSON: ${path}`, error)
  }
}

function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf-8')
}

function uniqueStrings(values: Array<Nullable<string> | string>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function resultStatusForExecution(
  execution: SelfIterationTaskExecutionResult
): SelfIterationTaskResultStatus {
  if (
    execution.runnerExecution.status === 'awaiting-confirmation' ||
    execution.runnerExecution.status === 'awaiting-input'
  ) {
    return 'needs-input'
  }

  switch (execution.evaluation.outcome) {
    case 'passed':
      return 'passed'
    case 'blocked':
      return 'blocked'
    case 'needs-repair':
      return 'failed'
  }
}

function evidenceStatusForQuality(status: Nullable<string>): SelfIterationTaskEvidence['status'] {
  const statusMap: Record<string, SelfIterationTaskEvidence['status']> = {
    failed: 'failed',
    missing: 'blocked',
    passed: 'passed',
    stale: 'warning',
  }
  return status ? statusMap[status] ?? 'info' : 'info'
}

function buildRunnerReference(
  execution: SelfIterationTaskExecutionResult
): SelfIterationTaskRunnerReference {
  const dispatch = execution.preparation.dispatch
  const runId = dispatch.runId
  return {
    sessionId: dispatch.sessionId,
    runId,
    dispatchStatus: dispatch.status,
    executionStatus: execution.runnerExecution.status,
    observeScope: 'workspace',
    taskStatusCommand: `node scripts/self-iteration/task-gateway.mjs status --task-id ${dispatch.taskId} --full --json`,
    appIpcMethod: 'selfIteration.executeSelfIterationTaskRun',
    abortIpcMethod: 'selfIteration.abortSelfIterationRun',
    abortRunRequest: runId
      ? {
          runId,
          workspaceRoot: dispatch.workspaceRoot,
          reason: `External AI requested abort for task ${dispatch.taskId}.`,
          requestedBy: 'external-ai',
          stopTarget: true,
          forceTarget: false,
        }
      : null,
    ledgerSnapshotRequest: {
      sessionId: dispatch.sessionId,
      workspaceRoot: dispatch.workspaceRoot,
      runId,
      scope: 'workspace',
    },
  }
}

function buildQualityEvidenceSummary(
  execution: SelfIterationTaskExecutionResult
): SelfIterationTaskStatus['qualityEvidence'] {
  const evidence = execution.qualityEvidence
  if (!evidence.qualityRunId || !evidence.runJsonPath) {
    return null
  }

  return {
    runId: evidence.qualityRunId,
    status: evidence.qualityStatus ?? evidence.status,
    runJsonPath: evidence.runJsonPath,
    summaryPath: evidence.summaryPath,
    htmlPath: evidence.htmlPath,
  }
}

function buildTaskEvidence(
  rootDir: string,
  taskDir: string,
  execution: SelfIterationTaskExecutionResult,
  artifacts: SelfIterationTaskStatusArtifacts,
  completedAt: string
): SelfIterationTaskEvidence[] {
  const taskRepoDir = toRepoPath(rootDir, taskDir)
  const qualityEvidence = execution.qualityEvidence
  const evidence: SelfIterationTaskEvidence[] = [
    {
      kind: 'log',
      status: 'info',
      summary: 'Task execution was recorded by the VelarOS app-local self-iteration pipeline.',
      path: artifacts.taskJson,
      createdAt: completedAt,
      metadata: {
        appExecutionJson: artifacts.appExecutionJson,
        runnerExecutionJson: artifacts.runnerExecutionJson,
        requestedMode: execution.preparation.dispatch.mode,
        dispatchStatus: execution.preparation.dispatch.status,
      },
    },
    {
      kind: 'runtime',
      status: execution.runnerExecution.error ? 'failed' : 'info',
      summary: `Internal runner status: ${execution.runnerExecution.status}.`,
      path: `${taskRepoDir}/runner-execution.json`,
      createdAt: execution.runnerExecution.completedAt ?? completedAt,
      metadata: {
        executionId: execution.runnerExecution.executionId,
        eventCounts: execution.runnerExecution.eventCounts,
      },
    },
  ]

  if (qualityEvidence.runJsonPath) {
    evidence.push({
      kind: 'quality-report',
      status: evidenceStatusForQuality(qualityEvidence.qualityStatus ?? qualityEvidence.status),
      summary: qualityEvidence.freshnessReason,
      path: qualityEvidence.runJsonPath,
      createdAt: qualityEvidence.completedAt ?? completedAt,
      metadata: {
        qualityRunId: qualityEvidence.qualityRunId,
        requiredSuites: qualityEvidence.requiredSuites,
        testSummary: qualityEvidence.testSummary,
      },
    })
  }

  return evidence
}

/**
 * 自迭代任务 artifact 写入器。
 *
 * 负责把应用内真实 runner 执行结果固化为 CLI/HTTP 共享的 task/result/status 文件。
 */
class SelfIterationTaskArtifactStore {
  /** 读取 workspace 中 latest-task 指针指向的任务状态。 */
  public readLatestTaskStatus(workspaceRoot: string): SelfIterationTaskStatus {
    const rootDir = resolve(workspaceRoot)
    const latestPath = resolve(rootDir, TaskArtifactRoot, 'latest-task.json')
    const latest = readJsonFile<SelfIterationLatestTaskPointer>(latestPath)
    const taskJsonPath = latest.taskJsonPath
    if (!taskJsonPath) {
      throw new AppError('NOT_FOUND', `Latest self-iteration task pointer has no taskJsonPath.`)
    }

    return this.readTaskLedgerStatus(resolve(rootDir, taskJsonPath))
  }

  /** 读取指定 taskId 的任务状态。 */
  public readTaskStatus(workspaceRoot: string, taskId: string): SelfIterationTaskStatus {
    assertSafeTaskId(taskId)
    const rootDir = resolve(workspaceRoot)
    return this.readTaskLedgerStatus(resolve(rootDir, TaskArtifactRoot, 'tasks', taskId, 'task.json'))
  }

  /** 写入 app-local 执行结果，并更新 latest-task 指针。 */
  public writeAppExecutionResult(
    request: SelfIterationTaskExecutionRequest,
    execution: SelfIterationTaskExecutionResult,
    options: WriteSelfIterationTaskArtifactOptions = {}
  ): SelfIterationTaskArtifactWriteResult {
    const rootDir = resolve(execution.preparation.dispatch.workspaceRoot)
    const taskId = execution.preparation.taskId
    const taskDir = resolve(rootDir, TaskArtifactRoot, 'tasks', taskId)
    const startedAt =
      execution.runnerExecution.startedAt ?? execution.preparation.dispatch.generatedAt
    const completedAt = execution.runnerExecution.completedAt ?? new Date().toISOString()
    const artifacts = this.buildArtifacts(rootDir, taskDir)
    const result = this.buildResult(rootDir, taskDir, execution, artifacts, startedAt, completedAt)
    const status = this.buildStatus(request, execution, result, artifacts)
    const ledger = this.buildLedger(
      request,
      execution,
      result,
      status,
      startedAt,
      completedAt,
      options.entrypoint ?? 'app-http'
    )

    writeJsonFile(resolve(taskDir, 'input.json'), request)
    writeJsonFile(resolve(taskDir, 'request.json'), request.request)
    writeJsonFile(resolve(taskDir, 'adapter-plan.json'), execution.preparation.plan)
    writeJsonFile(resolve(taskDir, 'runner-dispatch.json'), execution.preparation.dispatch)
    writeJsonFile(resolve(taskDir, 'runner-execution.json'), execution.runnerExecution)
    writeJsonFile(resolve(taskDir, 'quality-evidence.json'), execution.qualityEvidence)
    writeJsonFile(resolve(taskDir, 'evaluation.json'), execution.evaluation)
    writeJsonFile(resolve(taskDir, 'app-execution.json'), execution)
    writeJsonFile(resolve(taskDir, 'result.json'), result)
    writeJsonFile(resolve(taskDir, 'task.json'), ledger)
    this.writeLatestTaskPointer(rootDir, status)

    return {
      taskDir,
      status,
      result,
      ledger,
    }
  }

  private readTaskLedgerStatus(taskJsonPath: string): SelfIterationTaskStatus {
    const ledger = readJsonFile<SelfIterationTaskLedger>(taskJsonPath)
    if (ledger.kind !== 'velaros.selfIterationTaskRun') {
      throw new AppError('VALIDATION', `Unexpected self-iteration task ledger kind: ${ledger.kind}`)
    }

    return this.buildStatusFromLedger(ledger)
  }

  private buildStatusFromLedger(ledger: SelfIterationTaskLedger): SelfIterationTaskStatus {
    const evaluation = ledger.evaluation ?? ledger.result.evaluation
    if (!evaluation) {
      throw new AppError(
        'VALIDATION',
        `Self-iteration task ledger is missing evaluation: ${ledger.taskId}`
      )
    }

    const qualityEvidence = toNullable(ledger.qualityEvidence)
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskStatus',
      generatedAt: new Date().toISOString(),
      taskId: ledger.taskId,
      status: ledger.result.status,
      request: ledger.request,
      runner: ledger.result.runner,
      result: ledger.result,
      evaluation,
      qualityEvidence,
      artifacts: {
        ...ledger.artifacts,
        qualityRunJson: toNullable(ledger.artifacts.qualityRunJson ?? qualityEvidence?.runJsonPath),
        qualitySummary: toNullable(ledger.artifacts.qualitySummary ?? qualityEvidence?.summaryPath),
        qualityHtml: toNullable(ledger.artifacts.qualityHtml ?? qualityEvidence?.htmlPath),
      },
      nextActions: ledger.result.nextActions,
    }
  }

  private buildArtifacts(rootDir: string, taskDir: string): SelfIterationTaskStatusArtifacts {
    return {
      inputJson: toRepoPath(rootDir, resolve(taskDir, 'input.json')),
      taskJson: toRepoPath(rootDir, resolve(taskDir, 'task.json')),
      requestJson: toRepoPath(rootDir, resolve(taskDir, 'request.json')),
      adapterPlanJson: toRepoPath(rootDir, resolve(taskDir, 'adapter-plan.json')),
      runnerDispatchJson: toRepoPath(rootDir, resolve(taskDir, 'runner-dispatch.json')),
      resultJson: toRepoPath(rootDir, resolve(taskDir, 'result.json')),
      appExecutionJson: toRepoPath(rootDir, resolve(taskDir, 'app-execution.json')),
      runnerExecutionJson: toRepoPath(rootDir, resolve(taskDir, 'runner-execution.json')),
      qualityEvidenceJson: toRepoPath(rootDir, resolve(taskDir, 'quality-evidence.json')),
      evaluationJson: toRepoPath(rootDir, resolve(taskDir, 'evaluation.json')),
      qualityRunJson: null,
      qualitySummary: null,
      qualityHtml: null,
    }
  }

  private buildResult(
    rootDir: string,
    taskDir: string,
    execution: SelfIterationTaskExecutionResult,
    artifacts: SelfIterationTaskStatusArtifacts,
    startedAt: string,
    completedAt: string
  ): SelfIterationTaskResult {
    const qualityEvidence = execution.qualityEvidence
    const resultStatus = resultStatusForExecution(execution)
    return {
      taskId: execution.preparation.taskId,
      status: resultStatus,
      runner: buildRunnerReference(execution),
      changedFiles: [],
      qualityRunIds: uniqueStrings([qualityEvidence.qualityRunId]),
      evidence: buildTaskEvidence(rootDir, taskDir, execution, artifacts, completedAt),
      evaluation: execution.evaluation,
      failureSummary: toOptional(execution.evaluation.outcome === 'passed' ? undefined : execution.evaluation.summary),
      nextActions: execution.evaluation.nextActions,
      startedAt,
      completedAt,
      promotion: {
        requested: execution.preparation.dispatch.allowPromotion,
        completed: false,
        requiresHostRestart: false,
      },
    }
  }

  private buildStatus(
    request: SelfIterationTaskExecutionRequest,
    execution: SelfIterationTaskExecutionResult,
    result: SelfIterationTaskResult,
    artifacts: SelfIterationTaskStatusArtifacts
  ): SelfIterationTaskStatus {
    const qualityEvidence = buildQualityEvidenceSummary(execution)
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskStatus',
      generatedAt: new Date().toISOString(),
      taskId: execution.preparation.taskId,
      status: result.status,
      request: request.request,
      runner: result.runner,
      result,
      evaluation: execution.evaluation,
      qualityEvidence,
      artifacts: {
        ...artifacts,
        qualityRunJson: toNullable(qualityEvidence?.runJsonPath),
        qualitySummary: toNullable(qualityEvidence?.summaryPath),
        qualityHtml: toNullable(qualityEvidence?.htmlPath),
      },
      nextActions: result.nextActions,
    }
  }

  private buildLedger(
    request: SelfIterationTaskExecutionRequest,
    execution: SelfIterationTaskExecutionResult,
    result: SelfIterationTaskResult,
    status: SelfIterationTaskStatus,
    startedAt: string,
    completedAt: string,
    entrypoint: SelfIterationTaskArtifactEntrypoint
  ): Record<string, unknown> {
    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskRun',
      taskId: execution.preparation.taskId,
      status: result.status,
      createdAt: startedAt,
      completedAt,
      gateway: {
        implementedInternalAiRunner: true,
        entrypoint,
        requestedMode: execution.preparation.dispatch.mode,
      },
      adapterPlan: execution.preparation.plan,
      runnerDispatch: execution.preparation.dispatch,
      runnerExecution: execution.runnerExecution,
      appExecution: execution,
      input: {
        path: toNullable(status.artifacts.inputJson),
        kind: 'SelfIterationTaskExecutionRequest',
      },
      source: null,
      request: request.request,
      qualityContext: null,
      guardrails: [],
      qualityEvidence: status.qualityEvidence,
      evaluation: execution.evaluation,
      result,
      artifacts: status.artifacts,
    }
  }

  private writeLatestTaskPointer(rootDir: string, status: SelfIterationTaskStatus): void {
    writeJsonFile(resolve(rootDir, TaskArtifactRoot, 'latest-task.json'), {
      schemaVersion: 1,
      taskId: status.taskId,
      status: status.status,
      createdAt: toNullable(status.result.startedAt),
      completedAt: toNullable(status.result.completedAt),
      requestMode: status.request.mode,
      objective: status.request.objective,
      profiles: {
        execution: toNullable(status.request.executionProfile),
        plugin: toNullable(status.request.pluginProfile),
        permission: toNullable(status.request.permissionProfile),
        supervisor: toNullable(status.request.supervisorProfile),
      },
      runner: status.runner,
      evaluation: {
        outcome: status.evaluation.outcome,
        primaryCategory: status.evaluation.primaryCategory,
        confidence: status.evaluation.confidence,
      },
      taskJsonPath: status.artifacts.taskJson,
      resultJsonPath: status.artifacts.resultJson,
      appExecutionJsonPath: toNullable(status.artifacts.appExecutionJson),
    })
  }
}

export { SelfIterationTaskArtifactStore }
export type { SelfIterationTaskArtifactWriteResult }
