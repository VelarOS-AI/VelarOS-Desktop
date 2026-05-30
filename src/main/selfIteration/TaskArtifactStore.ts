import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { AppError } from '@shared/error'
import type {
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskStatus,
} from '@shared/types'

import {
  buildSelfIterationLatestTaskPointer,
  buildSelfIterationTaskArtifacts,
  buildSelfIterationTaskLedger,
  buildSelfIterationTaskResult,
  buildSelfIterationTaskStatus,
  buildSelfIterationTaskStatusFromLedger,
  type SelfIterationLatestTaskPointer,
  type SelfIterationTaskArtifactEntrypoint,
  type SelfIterationTaskArtifactWriteResult,
  type SelfIterationTaskLedger,
  TaskArtifactRoot,
  type WriteSelfIterationTaskArtifactOptions,
} from './TaskArtifactProjection'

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

function writeJsonFile(path: string, value: any): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringifyPretty(value)}\n`, 'utf-8')
}

function assertSafeTaskId(taskId: string): void {
  if (!taskId.trim() || taskId.includes('/') || taskId.includes('\\') || taskId.includes('..')) {
    throw new AppError('VALIDATION', `Invalid self-iteration task id: ${taskId}`)
  }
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
    const artifacts = buildSelfIterationTaskArtifacts(rootDir, taskDir)
    const result = buildSelfIterationTaskResult(
      rootDir,
      taskDir,
      execution,
      artifacts,
      startedAt,
      completedAt
    )
    const status = buildSelfIterationTaskStatus(request, execution, result, artifacts)
    const ledger = buildSelfIterationTaskLedger(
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

    return buildSelfIterationTaskStatusFromLedger(ledger)
  }

  private writeLatestTaskPointer(
    rootDir: string,
    status: ReturnType<typeof buildSelfIterationTaskStatus>
  ): void {
    writeJsonFile(
      resolve(rootDir, TaskArtifactRoot, 'latest-task.json'),
      buildSelfIterationLatestTaskPointer(status)
    )
  }
}

export { SelfIterationTaskArtifactStore }
export type {
  SelfIterationTaskArtifactEntrypoint,
  SelfIterationTaskArtifactWriteResult,
  WriteSelfIterationTaskArtifactOptions,
}
