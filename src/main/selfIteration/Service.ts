import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationCreateRunRequest,
  SelfIterationEventRecord,
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetInspectRequest,
  SelfIterationTargetProcessState,
  SelfIterationTargetRequest,
  SelfIterationTargetRuntimeSnapshot,
  SelfIterationTargetStartRequest,
  SelfIterationTargetStopRequest,
  SelfIterationTaskEvaluation,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskQualityEvidence,
  SelfIterationTaskRequest,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
  SelfIterationTaskRunPreparation,
  SelfIterationUpdateRunRequest,
} from '@shared/types'


import type { SelfIterationDomainService } from './Domain'
import { evaluateSelfIterationTaskResult } from './Evaluation'
import type { SelfIterationTaskRunnerPort } from './InternalRunner'
import { collectTaskQualityEvidence } from './QualityEvidence'
import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'
import {
  type PrepareSelfIterationTaskRunOptions,
  SelfIterationTaskGatewayAdapter,
} from './TaskGateway'

/**
 * 自迭代应用服务。
 *
 * 这是 IPC 层调用的薄封装，保持 renderer 不直接依赖领域服务实现。
 */
class SelfIterationService {
  constructor(
    private readonly selfIterationDomainService: SelfIterationDomainService,
    private readonly taskRunner?: SelfIterationTaskRunnerPort,
    private readonly taskArtifactStore = new SelfIterationTaskArtifactStore()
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
    const preparation = this.prepareTaskRun(request.request, {
      taskId: request.taskId,
      sessionId: request.sessionId,
    })
    const runnerExecutionPromise =
      this.taskRunner?.execute(preparation.dispatch, this, {
        timeoutMs: request.timeoutMs,
      }) ??
      Promise.resolve({
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerExecution' as const,
        generatedAt: new Date().toISOString(),
        taskId: preparation.taskId,
        runId: preparation.run.id,
        sessionId: preparation.run.sessionId,
        status:
          preparation.dispatch.status === 'not-required'
            ? ('not-required' as const)
            : ('blocked' as const),
        dispatchStatus: preparation.dispatch.status,
        executionId: null,
        startedAt: null,
        completedAt: new Date().toISOString(),
        textPreview: null,
        eventCounts: {},
        error:
          preparation.dispatch.status === 'not-required'
            ? null
            : 'Internal AI runner is not configured in this process.',
        nextActions:
          preparation.dispatch.status === 'not-required'
            ? preparation.nextActions
            : [
                'Start VelarOS with the headless self-iteration runner adapter enabled.',
                'Retry the task execution from Dev Console or the app IPC gateway.',
              ],
      })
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

    return execution
  }

  /** 获取 run、事件和恢复 brief。 */
  public getSnapshot(request: SelfIterationSnapshotRequest): SelfIterationSnapshot {
    return this.selfIterationDomainService.getSnapshot(request)
  }

  /** 获取外部 AI 可轮询的 run 事件尾部。 */
  public getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail {
    const snapshot = this.getSnapshot(request)
    const afterEventCreatedAt = request.afterEventCreatedAt
    const events =
      typeof afterEventCreatedAt === 'number'
        ? snapshot.events.filter((event) => event.createdAt > afterEventCreatedAt)
        : snapshot.events
    const latestEventCreatedAt = snapshot.events.reduce<Nullable<number>>(
      (latest, event) =>
        isNull(latest) || event.createdAt > latest ? event.createdAt : latest,
      null
    )

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationRunEventTail',
      generatedAt: new Date().toISOString(),
      request,
      activeRun: snapshot.activeRun,
      recentRuns: snapshot.recentRuns,
      events,
      eventCount: events.length,
      latestEventCreatedAt,
      resumeBrief: snapshot.resumeBrief,
      nextPollRequest: {
        ...request,
        afterEventCreatedAt:
          latestEventCreatedAt ?? afterEventCreatedAt,
      },
    }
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

  /** 追加账本事件。 */
  public appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord {
    return this.selfIterationDomainService.appendEvent(request)
  }

  /** 更新 run 状态/阶段/当前步骤。 */
  public updateRun(request: SelfIterationUpdateRunRequest): SelfIterationRunRecord {
    return this.selfIterationDomainService.updateRun(request)
  }

  /** 启动隔离或 source 模式运行目标。 */
  public startTarget(request: SelfIterationTargetStartRequest): Promise<SelfIterationTargetProcessState> {
    return this.selfIterationDomainService.startTarget(request)
  }

  /** 停止运行目标。 */
  public stopTarget(request: SelfIterationTargetStopRequest): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.stopTarget(request)
  }

  /** 查询运行目标状态。 */
  public getTargetState(request: SelfIterationTargetRequest): SelfIterationTargetProcessState {
    return this.selfIterationDomainService.getTargetState(request)
  }

  /** 获取运行目标诊断。 */
  public diagnoseTarget(request: SelfIterationTargetRequest): SelfIterationTargetDiagnostic {
    return this.selfIterationDomainService.diagnoseTarget(request)
  }

  /** 采集目标页面 DOM/console/screenshot 快照。 */
  public inspectTarget(
    request: SelfIterationTargetInspectRequest
  ): Promise<SelfIterationTargetRuntimeSnapshot> {
    return this.selfIterationDomainService.inspectTarget(request)
  }

  /** 向目标页面的自迭代 chat bridge 发送消息。 */
  public chatWithTarget(request: SelfIterationTargetChatRequest): Promise<SelfIterationTargetChatResult> {
    return this.selfIterationDomainService.chatWithTarget(request)
  }

  /** 推广目标 worktree 分支。 */
  public promoteTarget(request: SelfIterationPromoteTargetRequest): Promise<SelfIterationPromotionResult> {
    return this.selfIterationDomainService.promoteTarget(request)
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

  /** 当前运行目标隔离 worktree 是否仍有未合入的 git 变更（相对 HEAD 或 run 分支领先）。 */
  public getTargetWorktreeHasPendingChanges(
    request: SelfIterationTargetRequest
  ): Promise<boolean> {
    return this.selfIterationDomainService.getTargetWorktreeHasPendingChanges(request)
  }

  /** 删除 session worktree 及对应本地分支。 */
  public deleteSessionWorktree(workspaceRoot: string, sessionId: string, force: boolean): Promise<void> {
    return this.selfIterationDomainService.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  /** 应用退出时释放运行目标。 */
  public dispose(): void {
    this.selfIterationDomainService.dispose()
  }
}

export { SelfIterationService }
