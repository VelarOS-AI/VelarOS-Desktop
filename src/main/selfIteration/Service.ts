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
  SelfIterationPromoteTargetRequest,
  SelfIterationPromotionResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRunRecord,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSnapshot,
  SelfIterationSnapshotRequest,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorEventSummary,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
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
import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'
import {
  type PrepareSelfIterationTaskRunOptions,
  SelfIterationTaskGatewayAdapter,
} from './TaskGateway'
import type { SelfIterationToolProbeService } from './ToolProbe'

const SupervisorControlActions: readonly SelfIterationSupervisorControlAction[] = [
  'abort-run',
  'append-message',
  'inspect-runtime-context',
  'probe-tool',
  'provide-approval',
  'record-supervisor-turn',
  'record-supervisor-evaluation',
  'request-promotion',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
  'takeover-turn',
]

function isSupervisorControlAction(value: unknown): value is SelfIterationSupervisorControlAction {
  return (
    isString(value) &&
    SupervisorControlActions.includes(value as SelfIterationSupervisorControlAction)
  )
}

function extractSupervisorEventSummaries(
  events: readonly SelfIterationEventRecord[]
): SelfIterationSupervisorEventSummary[] {
  return events.flatMap((event) => {
    const payload = isPlainObject(event.payload) ? event.payload : {}
    const action = payload.action
    if (!isSupervisorControlAction(action)) return []

    return [
      {
        eventId: toNullable(event.id),
        runId: toNullable(event.runId),
        action,
        title: event.title,
        summary: toNullable(event.summary),
        requestedBy: isString(payload.requestedBy) ? payload.requestedBy : null,
        delivery: isString(payload.delivery) ? payload.delivery : null,
        createdAt: Number.isFinite(event.createdAt) ? event.createdAt : null,
        payload,
      },
    ]
  })
}

/**
 * 自迭代应用服务。
 *
 * 这是 IPC 层调用的薄封装，保持 renderer 不直接依赖领域服务实现。
 */
class SelfIterationService {
  private readonly log = logRuntime.tag('SelfIterationService')

  constructor(
    private readonly selfIterationDomainService: SelfIterationDomainService,
    private readonly taskRunner?: SelfIterationTaskRunnerPort,
    private readonly executionService?: ExecutionService,
    private readonly toolProbeService?: SelfIterationToolProbeService,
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
    const snapshot = this.getSnapshot(request)
    const afterEventCreatedAt = request.afterEventCreatedAt
    const events = isNumber(afterEventCreatedAt)
      ? snapshot.events.filter((event) => event.createdAt > afterEventCreatedAt)
      : snapshot.events
    const latestEventCreatedAt = snapshot.events.reduce<Nullable<number>>(
      (latest, event) => (isNull(latest) || event.createdAt > latest ? event.createdAt : latest),
      null
    )
    const nextPollRequest: SelfIterationRunEventTailRequest = {
      ...request,
      afterEventCreatedAt: toOptional(latestEventCreatedAt ?? afterEventCreatedAt),
    }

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
      nextPollRequest,
    }
  }

  /** 获取 Dev Console 和外部 AI 共用的 supervisor 事件流。 */
  public getSupervisorEventStream(
    request: SelfIterationSupervisorEventStreamRequest
  ): SelfIterationSupervisorEventStream {
    const probeSessionId = request.sessionId ?? `supervisor:${request.taskId}`
    const probeRequest: SelfIterationSnapshotRequest = {
      sessionId: probeSessionId,
      workspaceRoot: request.workspaceRoot,
      runId: toOptional(request.runId),
      scope: 'workspace',
      eventLimit: toOptional(request.eventLimit),
      runLimit: toOptional(request.runLimit),
    }

    const probeSnapshot = this.getSnapshot(probeRequest)
    const sessionId = request.sessionId ?? probeSnapshot.activeRun?.sessionId ?? probeSessionId
    const runId = request.runId ?? probeSnapshot.activeRun?.id
    const streamRequest: SelfIterationSupervisorEventStreamRequest = {
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      sessionId,
      runId: toOptional(runId),
      afterEventCreatedAt: toOptional(request.afterEventCreatedAt),
      eventLimit: toOptional(request.eventLimit),
      runLimit: toOptional(request.runLimit),
    }

    const eventTailRequest: SelfIterationRunEventTailRequest = {
      sessionId,
      workspaceRoot: request.workspaceRoot,
      runId: toOptional(runId),
      scope: 'workspace',
      afterEventCreatedAt: toOptional(request.afterEventCreatedAt),
      eventLimit: toOptional(request.eventLimit),
      runLimit: toOptional(request.runLimit),
    }

    const eventTail = this.getRunEventTail(eventTailRequest)
    const controls = extractSupervisorEventSummaries(eventTail.events)
    const nextPollRequest: SelfIterationSupervisorEventStreamRequest = {
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      sessionId,
      runId: toOptional(runId),
      eventLimit: toOptional(request.eventLimit),
      runLimit: toOptional(request.runLimit),
      afterEventCreatedAt: toOptional(eventTail.latestEventCreatedAt),
    }

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorEventStream',
      generatedAt: new Date().toISOString(),
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: toNullable(runId),
      sessionId,
      request: streamRequest,
      eventTail,
      controls,
      controlCount: controls.length,
      latestEventCreatedAt: eventTail.latestEventCreatedAt,
      nextPollRequest,
    }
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
    if (!this.toolProbeService) {
      throw new AppError('NOT_FOUND', 'Internal tool probe service is not configured.')
    }

    return this.toolProbeService.probeTool(request)
  }

  /** 外部 AI 获取内部模型视角的一轮运行时上下文。 */
  public async inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    if (!this.toolProbeService) {
      throw new AppError('NOT_FOUND', 'Internal runtime context probe service is not configured.')
    }

    return this.toolProbeService.inspectRuntimeContext(request)
  }

  /** 外部 AI 开始一个可审计的接管回合。 */
  public async takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    if (!this.toolProbeService) {
      throw new AppError('NOT_FOUND', 'Internal takeover turn service is not configured.')
    }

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
    if (!this.executionService) {
      throw new AppError('NOT_FOUND', 'Internal execution service is not configured.')
    }

    return this.executionService.provideInputForSourceSession(request)
  }

  /** 外部 supervisor 批准或拒绝正在等待确认的内部执行。 */
  public resolveExecutionConfirmation(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    if (!this.executionService) {
      throw new AppError('NOT_FOUND', 'Internal execution service is not configured.')
    }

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

  /** 启动隔离或 source 模式运行目标。 */
  public startTarget(
    request: SelfIterationTargetStartRequest
  ): Promise<SelfIterationTargetProcessState> {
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
  public chatWithTarget(
    request: SelfIterationTargetChatRequest
  ): Promise<SelfIterationTargetChatResult> {
    return this.selfIterationDomainService.chatWithTarget(request)
  }

  /** 推广目标 worktree 分支。 */
  public promoteTarget(
    request: SelfIterationPromoteTargetRequest
  ): Promise<SelfIterationPromotionResult> {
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
  public getTargetWorktreeHasPendingChanges(request: SelfIterationTargetRequest): Promise<boolean> {
    return this.selfIterationDomainService.getTargetWorktreeHasPendingChanges(request)
  }

  /** 删除 session worktree 及对应本地分支。 */
  public deleteSessionWorktree(
    workspaceRoot: string,
    sessionId: string,
    force: boolean
  ): Promise<void> {
    return this.selfIterationDomainService.deleteSessionWorktree(workspaceRoot, sessionId, force)
  }

  /** 应用退出时释放运行目标。 */
  public dispose(): void {
    this.selfIterationDomainService.dispose()
  }
}

export { SelfIterationService }
