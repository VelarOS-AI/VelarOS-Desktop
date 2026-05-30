import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  AiManagerActionHistory,
  AiManagerDirectiveHistory,
  AiManagerHistoryRequest,
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationTaskEvaluation,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskQualityEvidence,
  SelfIterationTaskRequest,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
  SelfIterationTaskRunPreparation,
  SelfIterationToolProbeResult,
  SelfIterationUpdateRunRequest,
} from '@shared/types'

import type { ExecutionService } from '../execution/domain/ExecutionService'
import { AiManagerActionStore } from '../storage/aiManager/ActionStore'
import { AiManagerDirectiveStore } from '../storage/aiManager/DirectiveStore'

import type { SelfIterationDomainService } from './Domain'
import { evaluateSelfIterationTaskResult } from './Evaluation'
import type { SelfIterationTaskRunnerPort } from './InternalRunner'
import { collectTaskQualityEvidence } from './QualityEvidence'
import {
  buildSelfIterationRunEventTail,
  buildSelfIterationSupervisorEventStream,
} from './ServiceEventStreams'
import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'
import {
  type PrepareSelfIterationTaskRunOptions,
  SelfIterationTaskGatewayAdapter,
} from './TaskGateway'
import type { SelfIterationToolProbeService } from './ToolProbe'

/**
 * 自迭代应用服务。
 *
 * 这是 IPC 层调用的薄封装，保持 renderer 不直接依赖领域服务实现。
 */
class SelfIterationService {
  private readonly log = logRuntime.tag('SelfIterationService')

  constructor(
    private readonly selfIterationDomainService: SelfIterationDomainService,
    private readonly taskRunner: SelfIterationTaskRunnerPort,
    private readonly executionService: ExecutionService,
    private readonly toolProbeService: SelfIterationToolProbeService,
    private readonly taskArtifactStore = new SelfIterationTaskArtifactStore(),
    private readonly aiManagerDirectiveStore = new AiManagerDirectiveStore(),
    private readonly aiManagerActionStore = new AiManagerActionStore()
  ) {}

  private get taskGateway(): SelfIterationTaskGatewayAdapter {
    return new SelfIterationTaskGatewayAdapter(this)
  }

  // ─── 纯业务方法（由 SelfIterationIpc 调用） ───────────────────────────────

  public createRun(request: SelfIterationCreateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.createRun(request)
  }

  /** 生成外部 AI -> 内部自迭代 runner 的执行计划。 */
  public buildTaskGatewayPlan(request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan {
    return this.taskGateway.buildPlan(request)
  }

  /** 创建真实 self-iteration run 账本，并记录 gateway task handoff 事件。 */
  public prepareTaskRun(
    request: SelfIterationTaskRequest,
    options?: PrepareSelfIterationTaskRunOptions
  ): SelfIterationTaskRunPreparation {
    return this.taskGateway.prepareRun(request, options)
  }

  /** 创建 gateway run 并把 prepared dispatch 交给内部 AI runner 执行。 */
  public async executeTaskRun(
    request: SelfIterationTaskExecutionRequest
  ): Promise<SelfIterationTaskExecutionResult> {
    const startedAt = Date.now()
    this.log.info('self-iteration task run start', {
      taskId: request.taskId,
      sessionId: request.sessionId,
    })
    const preparation = this.prepareTaskRun(request.request, {
      taskId: request.taskId,
      sessionId: request.sessionId,
    })
    const runnerExecutionPromise = this.taskRunner.execute(preparation.dispatch, this, {
      timeoutMs: request.timeoutMs,
    })
    try {
      const runnerExecution = await runnerExecutionPromise
      const qualityEvidence = collectTaskQualityEvidence(preparation.dispatch, runnerExecution)
      const evaluation = evaluateSelfIterationTaskResult(
        preparation.dispatch,
        runnerExecution,
        qualityEvidence
      )
      this.recordRunnerQualityEvidence(
        preparation.dispatch,
        runnerExecution,
        qualityEvidence,
        evaluation
      )

      const execution = {
        preparation,
        runnerExecution,
        qualityEvidence,
        evaluation,
      }
      this.taskArtifactStore.writeAppExecutionResult(request, execution, {
        entrypoint: 'app-service',
      })

      this.log.info('self-iteration task run end', {
        taskId: preparation.taskId,
        status: runnerExecution.status,
        durationMs: Date.now() - startedAt,
      })
      return execution
    } catch (error) {
      this.log.warn('self-iteration task run end', {
        taskId: preparation.taskId,
        status: 'error',
        code: AppError.from(error).code,
        durationMs: Date.now() - startedAt,
      })
      throw error
    }
  }

  /** 获取 run、事件和恢复 brief。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    return this.selfIterationDomainService.getSnapshot(request)
  }

  /** 获取外部 AI 可轮询的 run 事件尾部。 */
  public getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail {
    return buildSelfIterationRunEventTail(request, this.getSnapshot(request))
  }

  /** 获取 Dev Console 和外部 AI 共用的 supervisor 事件流。 */
  public getSupervisorEventStream(
    request: SelfIterationSupervisorEventStreamRequest
  ): SelfIterationSupervisorEventStream {
    return buildSelfIterationSupervisorEventStream(request, {
      getSnapshot: (snapshotRequest) => this.getSnapshot(snapshotRequest),
      getRunEventTail: (eventTailRequest) => this.getRunEventTail(eventTailRequest),
    })
  }

  /** 读取 AI 管家 directive 账本，供 Dev Console 观测外部 AI 的接管意图。 */
  public getAiManagerDirectiveHistory(request: AiManagerHistoryRequest): AiManagerDirectiveHistory {
    return this.aiManagerDirectiveStore.listHistory(request.workspaceRoot, {
      limit: toOptional(request.limit),
      taskId: toOptional(request.taskId),
      actorId: toOptional(request.actorId),
    })
  }

  /** 读取 AI 管家 action 账本，供 Dev Console 观测外部 AI 调用了哪些能力。 */
  public getAiManagerActionHistory(request: AiManagerHistoryRequest): AiManagerActionHistory {
    return this.aiManagerActionStore.listHistory(request.workspaceRoot, {
      limit: toOptional(request.limit),
      taskId: toOptional(request.taskId),
      actorId: toOptional(request.actorId),
      directiveId: toOptional(request.directiveId),
    })
  }

  /** 外部 AI 以内部 Agent 的工具上下文真实试调用一个工具。 */
  public async probeTool(
    request: SelfIterationSupervisorProbeToolRequest
  ): Promise<SelfIterationToolProbeResult> {
    return this.toolProbeService.probeTool(request)
  }

  /** 外部 AI 获取内部模型视角的一轮运行时上下文。 */
  public async inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    return this.toolProbeService.inspectRuntimeContext(request)
  }

  /** 外部 AI 开始一个可审计的接管回合。 */
  public async takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    return this.toolProbeService.takeoverTurn(request)
  }

  private recordRunnerQualityEvidence(
    dispatch: SelfIterationTaskRunnerDispatch,
    runnerExecution: SelfIterationTaskRunnerExecution,
    qualityEvidence: SelfIterationTaskQualityEvidence,
    evaluation: SelfIterationTaskEvaluation
  ): void {
    if (!dispatch.runId || runnerExecution.status !== 'completed') {
      return
    }

    const qualityPassed = evaluation.outcome === 'passed'
    const qualityFailed = evaluation.outcome === 'needs-repair'
    const title = qualityPassed
      ? 'Quality evidence passed'
      : qualityFailed
        ? 'Quality evidence failed'
        : 'Quality evidence pending'

    this.selfIterationDomainService.appendEvent({
      runId: dispatch.runId,
      kind: 'verification',
      title,
      summary: qualityEvidence.freshnessReason,
      payload: {
        taskId: dispatch.taskId,
        runnerExecution,
        qualityEvidence,
        evaluation,
      },
    })

    this.selfIterationDomainService.updateRun({
      runId: dispatch.runId,
      status: qualityPassed ? 'completed' : 'paused',
      phase: qualityPassed ? 'review' : qualityFailed ? 'repair' : 'verify',
      currentStep: qualityPassed
        ? `Quality gate passed: ${qualityEvidence.qualityRunId ?? 'latest quality run'}.`
        : qualityFailed
          ? `Quality gate failed: ${qualityEvidence.qualityRunId ?? 'latest quality run'}.`
          : 'Internal AI runner completed; waiting for fresh quality evidence.',
      continuationBrief: [
        `Task: ${dispatch.taskId}`,
        `Runner: ${runnerExecution.status}`,
        `Quality evidence: ${qualityEvidence.status}`,
        `Quality status: ${qualityEvidence.qualityStatus ?? 'unknown'}`,
        `Evaluation: ${evaluation.outcome} / ${evaluation.primaryCategory}`,
        qualityEvidence.runJsonPath ? `Run JSON: ${qualityEvidence.runJsonPath}` : '',
        qualityEvidence.summaryPath ? `Summary: ${qualityEvidence.summaryPath}` : '',
        !evaluation.nextActions.isEmpty
          ? `Next actions:\n${evaluation.nextActions.map((action) => `- ${action}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    })
  }

  /** 外部 AI 控制面安全中止 run。 */
  public abortRun(request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult {
    return this.selfIterationDomainService.abortRun(request)
  }

  /** 外部 supervisor 向正在等待输入的内部执行补充文本。 */
  public provideExecutionInput(request: ExecutionProvideInputRequest): ExecutionRecord {
    return this.executionService.provideInputForSourceSession(request)
  }

  /** 外部 supervisor 批准或拒绝正在等待确认的内部执行。 */
  public resolveExecutionConfirmation(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    return this.executionService.resolveConfirmationForSourceSession(request)
  }

  /** 追加账本事件。 */
  public appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    return this.selfIterationDomainService.appendEvent(request)
  }

  /** 更新 run 状态/阶段/当前步骤。 */
  public updateRun(request: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.updateRun(request)
  }

  /** 确保 session 主线分支和 worktree 已初始化。 */
  public initSessionBranch(workspaceRoot: string, sessionId: string): Promise<void> {
    return this.selfIterationDomainService.initSessionBranch(workspaceRoot, sessionId)
  }

  /** 查询 session worktree 状态。 */
  public getWorktreeStatus(
    workspaceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    return this.selfIterationDomainService.getWorktreeStatus(workspaceRoot, sessionId)
  }

  /** 删除 session worktree 及对应本地分支。 */
  public deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    return this.selfIterationDomainService.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  /** 释放自我迭代服务占用的资源。 */
  public dispose(): void {}
}

export { SelfIterationService }
