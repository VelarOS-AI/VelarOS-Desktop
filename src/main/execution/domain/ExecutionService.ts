import type { ModelMessage } from 'ai'

import {
  ExecutionAgentEventLedger,
  ExecutionInteractions,
  ExecutionRecords,
  ExecutionRoutingCoordinator,
  ExecutionStateMachine,
  ExecutionStore,
  type PendingInputResolvers,
  SourceSessionGuard,
} from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
import type {
  AgentConfig,
  AgentDelegationContract,
  AgentEvent,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  ExecutionTaskRecord,
  StreamStatePayload,
  StreamTurnContextPayload,
  ToolConfirmationDecisionOptions,
  ToolExecutionApi,
  ToolExecutionPlanUpdate,
  WorkflowType,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { AgentRunner } from '../../agent/AgentRunner'
import { storagePathService } from '../../storage/core/PathService'
import type { WorkspaceAgentSignalsCoordinator, WorkspaceRootService } from '../../workspace/domain'
import { type ExecutionEventBus } from '../Events'

interface RunExecutionParams {
  /** renderer/source 会话 id，同一会话只允许一个活跃执行。 */
  sourceSessionId: string
  /** 本次执行输入给模型的消息历史。 */
  messages: ModelMessage[]
  /** 模型、工具、权限、session 等 Agent 运行配置。 */
  config: AgentConfig
  /** 负责把 agent/state/debug 事件送回调用方。 */
  events: ExecutionEventBus
}

interface ManagedExecutionController {
  /** 已创建并写入 store 的执行记录。 */
  execution: ExecutionRecord
  /** 当前执行的取消控制器，会透传给 Agent 和工具。 */
  abortController: AbortController
  /** 工具可调用的执行 API，用于创建任务、等待确认、更新计划等。 */
  executionApi: ToolExecutionApi
  /** 已加上 agent tap 的事件总线。 */
  events: ExecutionEventBus
  /** 手动刷新 debug payload，供计划/任务变化后立即同步 UI。 */
  emitDebug: () => void
}

interface RunManagedExecutionParams {
  /** renderer/source 会话 id。 */
  sourceSessionId: string
  /** 原始模型消息。 */
  messages: ModelMessage[]
  /** 调用方提供的事件总线。 */
  events: ExecutionEventBus
  /** 真正执行业务的回调，由 solo/team 注入。 */
  run: (controller: ManagedExecutionController) => Promise<void>
}

/**
 * 执行领域服务。
 *
 * 这是 Agent 运行状态的中心：
 * - ExecutionRecords 负责创建/更新执行和任务记录。
 * - SourceSessionGuard 保证同一 chat session 不并发跑多个执行。
 * - ExecutionInteractions 管理“等待用户输入/确认”的 Promise。
 * - ExecutionAgentEventLedger 把 agent 事件写入调试时间线。
 */
class ExecutionService {
  private readonly log = Log.tag('ExecutionService')
  private readonly latestTurnContextByExecutionId = new Map<string, StreamTurnContextPayload>()
  /** 限制执行状态只能按合法方向变化。 */
  private readonly stateMachine = new ExecutionStateMachine()
  /** session 级互斥和 abort 管理。 */
  private readonly sourceSessionGuard = new SourceSessionGuard()
  /** 执行记录存储，开启 persist 后会写入本地文件。 */
  private readonly store = new ExecutionStore({
    persist: true,
    persistencePath: storagePathService.getExecutionRecordsPath(),
  })
  /** 根据当前任务和角色计算下一步路由/委派建议。 */
  private readonly routingCoordinator = new ExecutionRoutingCoordinator()
  /** 对 ExecutionStore 的高层封装，集中处理 record/task/plan 更新。 */
  private readonly records: ExecutionRecords
  /** 用户输入和确认弹窗的等待/唤醒协调器。 */
  private readonly interactions: ExecutionInteractions
  /** agent 事件账本，驱动调试面板的时间线/执行图。 */
  private readonly agentEventLedger: ExecutionAgentEventLedger

  constructor(
    /** 默认 chat execution 仍可直接使用 AgentRunner。 */
    private readonly agentRunner: AgentRunner,
    workspaceRootService: WorkspaceRootService,
    private readonly workspaceAgentSignals?: WorkspaceAgentSignalsCoordinator
  ) {
    // records 是最底层状态写入口，其他协作者通过它读写执行记录。
    this.records = new ExecutionRecords(
      this.store,
      this.stateMachine,
      workspaceRootService,
      this.routingCoordinator
    )
    // interactions 在等待用户操作时会设置 execution.awaiting*，并在 resolve 时刷新 debug。
    this.interactions = new ExecutionInteractions(
      this.records,
      (executionId, payload) => this.emitExecutionState(executionId, payload),
      (executionId) => this.emitExecutionDebug(executionId)
    )
    this.agentEventLedger = new ExecutionAgentEventLedger(this.store, (executionId) =>
      this.emitExecutionDebug(executionId)
    )
  }

  /** 旧的单 Agent 执行入口；现在 solo/team 通常走 runManagedExecution。 */
  public async runChatExecution(params: RunExecutionParams): Promise<ExecutionRecord> {
    return this.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events }) => {
        await this.agentRunner.stream(
          params.messages,
          {
            ...params.config,
            sessionId: execution.sourceSessionId,
            abortController,
            execution: executionApi,
          },
          events
        )
      },
    })
  }

  /**
   * 执行生命周期模板。
   *
   * 调用方只需要传入 run 回调；这里统一完成创建记录、建立 session 互斥、
   * 绑定 stream listener、状态收尾、异常转换和清理 listener。
   */
  public async runManagedExecution(params: RunManagedExecutionParams): Promise<ExecutionRecord> {
    const startedAt = Date.now()
    // TODO[主链路-20]: 托管执行模板第一步创建 execution record；后续 state/debug/工具等待都围绕这个 executionId 展开。
    const execution = this.records.createExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
    })
    // TODO[主链路-21]: 同一 chat session 只保留一个活跃执行；新一轮消息会中断旧执行并复用同一 sourceSessionId。
    const { abortController, generation, supersededExecutionId } = this.sourceSessionGuard.start(
      params.sourceSessionId,
      execution.id
    )
    // withAgentTap 会在所有 agent 事件转发前先写入 ledger。
    const events = params.events.withAgentTap((event) => this.handleAgentEvent(execution.id, event))
    // Store listener 是 executionId 级别的，只在本次执行期间绑定。
    this.store.setStateListener(execution.id, (payload) => events.emitState(payload))
    this.store.setDebugListener(execution.id, (payload) => events.emitDebug(payload))
    this.emitExecutionDebug(execution.id)
    this.records.transition(execution.id, 'running')
    // 每个 execution 默认至少有一个 root task，启动后标记为 running。
    // 找不到任何 task 说明 execution 创建逻辑有 bug，直接抛 INTERNAL；不能
    // 用空字符串兜底，否则 startTask 会静默更新一个不存在的 taskId，导致
    // 状态机和 UI 永远收不到 running 事件。
    const rootTaskId = execution.currentTaskId ?? execution.tasks[0]?.id
    if (!rootTaskId) {
      throw new AppError('INTERNAL', 'execution created without a root task', undefined, {
        executionId: execution.id,
      })
    }
    this.records.startTask(execution.id, rootTaskId)
    events.emitState(ChatRuntimeEvents.phase('creating-task'))
    this.log.info('execution task created', {
      executionId: execution.id,
      sourceSessionId: params.sourceSessionId,
      taskId: rootTaskId,
    })
    const releaseWorkspaceSignalSession = this.workspaceAgentSignals?.beginExecutionSession(
      params.sourceSessionId
    )
    this.log.info('managed execution start', {
      executionId: execution.id,
      sourceSessionId: params.sourceSessionId,
    })

    if (supersededExecutionId) {
      this.emitExecutionState(
        supersededExecutionId,
        ChatRuntimeEvents.aborted(
          '运行被新的请求取代。',
          supersededExecutionId,
          'EXECUTION_ABORTED'
        )
      )
      this.log.info('source session execution superseded', {
        sourceSessionId: params.sourceSessionId,
        previousExecutionId: supersededExecutionId,
        nextExecutionId: execution.id,
      })
    }

    try {
      // TODO[主链路-22]: 这里回调到 SoloExecutionService 注入的 run，携带 abortController、executionApi 和带 ledger tap 的事件总线。
      await params.run({
        execution,
        abortController,
        executionApi: this.createToolExecutionApi(execution),
        events,
        emitDebug: () => this.emitExecutionDebug(execution.id),
      })

      // run 回调正常返回后，根据当前状态决定 completed 还是 aborted。
      const latest = this.getExecution(execution.id)
      if (abortController.signal.aborted && !this.isTerminalStatus(latest.status)) {
        this.abortExecution(execution.id, '运行被终止')
      } else if (latest.status === 'running') {
        this.completeExecution(execution.id)
      }
    } catch (error) {
      // AppError code 决定是用户/系统中断还是执行失败。
      const appError = AppError.from(error)
      if (appError.code === 'EXECUTION_ABORTED') {
        this.abortExecution(execution.id, appError.message)
      } else {
        this.failExecution(execution.id, appError.message)
      }
      throw error
    } finally {
      const latest = this.getExecution(execution.id)
      this.log.info('managed execution end', {
        executionId: execution.id,
        status: latest.status,
        durationMs: Date.now() - startedAt,
      })
      // generation 防止旧执行 finally 把新执行的 session guard 清掉。
      this.sourceSessionGuard.finish(params.sourceSessionId, generation)
      this.store.clearStateListener(execution.id)
      this.store.clearDebugListener(execution.id)
      releaseWorkspaceSignalSession?.()
    }

    return this.getExecution(execution.id)
  }

  /** 标记执行失败，并同步失败原因到当前任务和等待中的交互。 */
  public failExecution(executionId: string, error: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'failed')
    if (transitionedExecution.currentTaskId) {
      this.records.failTask(transitionedExecution.id, transitionedExecution.currentTaskId, error)
    }
    this.interactions.failPending(executionId, error)
    this.records.clearAwaitingConfirmation(executionId)
    this.records.clearAwaitingInput(executionId)
    const failedExecution = this.records.setExecutionError(executionId, error)
    this.emitExecutionDebug(executionId)
    return failedExecution
  }

  /** 标记执行中断，并给 renderer 发送 aborted runtime 事件。 */
  public abortExecution(executionId: string, reason: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'aborted')
    if (transitionedExecution.currentTaskId) {
      this.records.abortTask(transitionedExecution.id, transitionedExecution.currentTaskId, reason)
    }

    this.interactions.failPending(executionId, reason)
    this.records.clearAwaitingConfirmation(executionId)
    this.records.clearAwaitingInput(executionId)
    const abortedExecution = this.records.setExecutionError(executionId, reason)
    this.emitExecutionDebug(executionId)
    this.emitExecutionState(executionId, ChatRuntimeEvents.aborted(reason, executionId))
    return abortedExecution
  }

  /** 标记执行完成，并完成当前任务、清理等待状态。 */
  public completeExecution(executionId: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'completed')
    if (transitionedExecution.currentTaskId) {
      this.records.completeTask(transitionedExecution.id, transitionedExecution.currentTaskId)
    }

    this.records.clearAwaitingConfirmation(executionId)
    const completedExecution = this.records.clearAwaitingInput(executionId)
    this.emitExecutionDebug(executionId)
    return completedExecution
  }

  /** 工具调用需要“用户确认后继续”时进入这里。 */
  public async awaitConfirmation(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ): Promise<void> {
    return this.interactions.awaitConfirmation(executionId, message, abortSignal, options)
  }

  /** 和 awaitConfirmation 类似，但返回 approve/reject 结果，不一定终止执行。 */
  public async awaitConfirmationDecision(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ): Promise<{ approved: boolean; message: Nullable<string> }> {
    return this.interactions.awaitConfirmationDecision(executionId, message, abortSignal, {
      ...options,
      rejectTerminatesExecution: false,
    })
  }

  /** 工具或执行流程需要用户输入文本时进入这里。 */
  public async awaitUserInput(
    executionId: string,
    question: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    return this.interactions.awaitUserInput(executionId, question, abortSignal)
  }

  /** renderer 对指定 execution 的确认响应。 */
  public resolveConfirmation(
    executionId: string,
    approved: boolean,
    rejectionMessage?: LooseOptional<string>
  ): ExecutionRecord {
    return this.interactions.resolveConfirmation(executionId, approved, rejectionMessage)
  }

  /** renderer 对指定 execution 的文本输入响应。 */
  public provideInput(executionId: string, answer: string): ExecutionRecord {
    return this.interactions.provideInput(executionId, answer)
  }

  /** renderer 只知道 sessionId 时，通过当前/最近执行找到等待输入的 execution。 */
  public provideInputForSourceSession(request: ExecutionProvideInputRequest): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(request.sessionId, ['awaiting_input'])

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待输入的执行。')
    }

    return this.provideInput(execution.id, request.answer)
  }

  /** renderer 只知道 sessionId 时，通过当前/最近执行找到等待确认的 execution。 */
  public resolveConfirmationForSourceSession(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(request.sessionId, [
      'awaiting_confirmation',
    ])

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待确认的执行。')
    }
    const expectedCardIds = new Set(
      (execution.awaitingConfirmation?.userActionCards ?? []).map((card) => card.id)
    )
    const resultCardIds = request.userActionCardResults?.map((result) => result.cardId.trim()) ?? []
    if (!resultCardIds.isEmpty && resultCardIds.some((cardId) => !expectedCardIds.has(cardId))) {
      throw new AppError('VALIDATION', '确认卡片已过期，请忽略这组旧卡片。')
    }

    return this.resolveConfirmation(execution.id, request.approved, request.rejectionMessage)
  }

  /** 用户点击停止时按 source session 中断当前活跃执行。 */
  public abortSourceSession(sourceSessionId: string): void {
    const executionId = this.sourceSessionGuard.abort(sourceSessionId, '用户停止了运行。')
    if (!executionId) {
      return
    }

    this.log.info('source session execution abort requested', {
      sourceSessionId,
      executionId,
    })
  }

  /** 读取指定执行记录。 */
  public getExecution(executionId: string): ExecutionRecord {
    return this.records.getExecution(executionId)
  }

  /** 创建委派/子任务记录，通常由工具或 team worker 调用。 */
  public createTask(
    executionId: string,
    input: {
      kind?: 'delegated'
      title: string
      instruction: string
      roleId: ExecutionTaskRecord['roleId']
      workflowType?: LooseOptional<WorkflowType>
      expectedOutput?: LooseOptional<AgentRoleExpectedOutputKind>
      delegatedByRoleId?: LooseOptional<AgentRoleId>
      delegation?: LooseOptional<AgentDelegationContract>
      linkedPlanStepId?: LooseOptional<string>
      parentTaskId?: LooseOptional<string>
    }
  ): ExecutionTaskRecord {
    return this.records.createTask(executionId, input)
  }

  /** 标记任务开始。 */
  public startTask(executionId: string, taskId: string): void {
    this.records.startTask(executionId, taskId)
  }

  /** 标记任务完成，可附带结果摘要。 */
  public completeTask(executionId: string, taskId: string, result?: LooseOptional<string>): void {
    this.records.completeTask(executionId, taskId, result)
  }

  /** 标记任务失败。 */
  public failTask(executionId: string, taskId: string, error: string): void {
    this.records.failTask(executionId, taskId, error)
  }

  /** 取当前正在执行的任务。 */
  public getCurrentTask(executionId: string): Nullable<ExecutionTaskRecord> {
    const execution = this.getExecution(executionId)
    return toNullable(execution.tasks.find((task) => task.id === execution.currentTaskId))
  }

  /** 取当前计划图。 */
  public getCurrentPlan(executionId: string) {
    return this.records.getCurrentPlan(executionId)
  }

  /** 更新当前计划图，供 plan/team 工具同步 UI。 */
  public updateCurrentPlan(executionId: string, input: ToolExecutionPlanUpdate) {
    return this.records.updateCurrentPlan(executionId, input)
  }

  /** 当前任务推荐的下一步动作，主要用于工具/角色路由。 */
  public getCurrentRecommendedAction(
    executionId: string
  ): ExecutionTaskRecord['recommendedAction'] {
    return toNullable(this.getCurrentTask(executionId)?.recommendedAction)
  }

  /** 根据当前任务解析执行建议。 */
  public getCurrentExecutionAdvice(executionId: string) {
    const task = this.getCurrentTask(executionId)
    return task ? this.routingCoordinator.resolveExecutionAdvice(task) : null
  }

  /** 校验当前角色是否允许委派到目标角色。 */
  public validateDelegation(
    executionId: string,
    targetRoleId: AgentRoleId,
    currentRoleId: Nullable<AgentRoleId>,
    fallbackAllowedRoles: AgentRoleId[] = []
  ): {
    allowed: boolean
    allowedNextRoles: AgentRoleId[]
    selectedPlanStepId: Nullable<string>
    reason: Nullable<string>
  } {
    return this.routingCoordinator.validateDelegation({
      currentTask: this.getCurrentTask(executionId),
      currentRoleId,
      targetRoleId,
      fallbackAllowedRoles,
    })
  }

  /** 供外部 supervisor 调试：读取某个 source session 最近一次真实送入模型的 turn context。 */
  public getLatestTurnContextForSourceSession(
    sourceSessionId: string
  ): Nullable<{ execution: ExecutionRecord; turnContext: StreamTurnContextPayload }> {
    const execution = this.records.findLatestBySourceSession(sourceSessionId, [
      'running',
      'awaiting_confirmation',
      'awaiting_input',
      'completed',
      'failed',
      'aborted',
    ])
    if (!execution) {
      return null
    }

    const turnContext = this.latestTurnContextByExecutionId.get(execution.id)
    return turnContext ? { execution, turnContext } : null
  }

  /** agent 事件进入执行域后的副作用：写账本、更新角色、完成/失败/中断执行。 */
  private handleAgentEvent(executionId: string, event: AgentEvent): void {
    this.agentEventLedger.appendAgentEvent(executionId, event)

    if (event.type === 'turn-context') {
      // 每轮模型调用都会产生 turn context，用它更新当前角色和调试信息。
      this.latestTurnContextByExecutionId.set(executionId, event.payload)
      this.updateRole(executionId, event.payload)
      return
    }

    if (event.type === 'runtime') {
      if (event.payload.kind === 'done') {
        // Agent loop 自己发 done 时，如果 execution 仍在 running，就收尾为 completed。
        const execution = this.getExecution(executionId)
        if (execution.status === 'running') {
          this.completeExecution(executionId)
        }
        return
      }

      if (event.payload.kind === 'aborted') {
        // 下游明确中断时保持 aborted 语义，不当作失败。
        this.abortExecution(executionId, event.payload.message)
        return
      }

      if (event.payload.kind === 'error') {
        // runtime error 会把 execution 和当前 task 都标记失败。
        this.failExecution(executionId, event.payload.message)
      }
    }
  }

  /** 暴露给工具的执行 API；所有方法都闭包绑定当前 executionId。 */
  private createToolExecutionApi(execution: ExecutionRecord): ToolExecutionApi {
    return {
      executionId: execution.id,
      awaitConfirmation: (message, abortSignal, options) =>
        this.awaitConfirmation(execution.id, message, abortSignal, options),
      awaitConfirmationDecision: (message, abortSignal, options) =>
        this.awaitConfirmationDecision(execution.id, message, abortSignal, options),
      awaitUserInput: (question, abortSignal) =>
        this.awaitUserInput(execution.id, question, abortSignal),
      createTask: (input) => this.createTask(execution.id, input),
      startTask: (taskId) => this.startTask(execution.id, taskId),
      completeTask: (taskId, result) => this.completeTask(execution.id, taskId, result),
      failTask: (taskId, error) => this.failTask(execution.id, taskId, error),
      getCurrentTaskId: () => this.getExecution(execution.id).currentTaskId,
      getCurrentTask: () => this.getCurrentTask(execution.id),
      getCurrentPlan: () => this.getCurrentPlan(execution.id),
      updateCurrentPlan: (input) => this.updateCurrentPlan(execution.id, input),
      getCurrentRecommendedAction: () => this.getCurrentRecommendedAction(execution.id),
      getCurrentExecutionAdvice: () => this.getCurrentExecutionAdvice(execution.id),
      validateDelegation: (targetRoleId, currentRoleId, fallbackAllowedRoles) =>
        this.validateDelegation(execution.id, targetRoleId, currentRoleId, fallbackAllowedRoles),
    }
  }

  /** 根据 turn context 更新当前角色/任务上下文。 */
  private updateRole(executionId: string, payload: StreamTurnContextPayload): void {
    this.records.updateRole(executionId, payload)
  }

  /** 向当前 execution 的 state listener 发状态事件。 */
  private emitExecutionState(executionId: string, payload: StreamStatePayload): void {
    this.store.emitState(executionId, payload)
  }

  /** 重新构建并发送 debug payload。 */
  private emitExecutionDebug(executionId: string): void {
    this.store.emitDebug(executionId)
  }

  /** 通过 sessionId 查找等待输入/确认的执行，优先当前活跃执行。 */
  private findExecutionForSourceSession(
    sourceSessionId: string,
    statuses: Array<ExecutionRecord['status']>
  ): Nullable<ExecutionRecord> {
    const activeExecutionId = this.sourceSessionGuard.getActiveExecutionId(sourceSessionId)
    if (activeExecutionId) {
      const activeExecution = this.store.get(activeExecutionId)
      if (activeExecution && statuses.includes(activeExecution.status)) {
        return activeExecution
      }
      return null
    }

    return this.records.findLatestBySourceSession(sourceSessionId, statuses)
  }

  /** completed/failed/aborted 都是终态，终态不再被自动覆盖。 */
  private isTerminalStatus(status: ExecutionRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }

  /**
   * 应用退出前 flush 节流写入。
   *
   * ExecutionStore 已切到 250ms 节流写盘；如果不在退出前 flush，最后一批
   * appendEvent / updateTask 调用产生的变更可能还停留在定时器队列里就被丢弃。
   */
  public async disposeAsync(): Promise<void> {
    await this.store.disposeAsync()
  }
}

export { ExecutionService }
export type { PendingInputResolvers, RunExecutionParams }
