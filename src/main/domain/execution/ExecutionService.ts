import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import { compactToolResultForDisplay } from '@shared/utils/toolResultSerialization'
import type {
  AgentConfig,
  AgentEvent,
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  ExecutionEventSeverity,
  ExecutionRecord,
  ExecutionTaskRecord,
  StreamStatePayload,
  StreamTurnContextPayload,
  ToolExecutionApi,
  ToolExecutionPlanUpdate,
  WorkflowType,
} from '@shared/types'
import type { AgentRunner } from '../../agent/AgentRunner'
import type { WorkspaceRootService } from '../workspace'
import { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { ExecutionStateMachine } from './ExecutionStateMachine'
import { SourceSessionExecutionGuard } from './SourceSessionExecutionGuard'
import { ExecutionStore } from './ExecutionStore'
import { ExecutionRecordManager } from './ExecutionRecordManager'
import { ExecutionRoutingCoordinator } from './ExecutionRoutingCoordinator'
import {
  ExecutionInteractionCoordinator,
  type PendingInputResolvers,
} from './ExecutionInteractionCoordinator'

interface RunExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  config: AgentConfig
  events: ExecutionEventBus
}

interface ManagedExecutionController {
  execution: ExecutionRecord
  abortController: AbortController
  executionApi: ToolExecutionApi
  events: ExecutionEventBus
  emitDebug: () => void
}

interface RunManagedExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  events: ExecutionEventBus
  run: (controller: ManagedExecutionController) => Promise<void>
}

class ExecutionService {
  private readonly log = Log.tag('ExecutionService')
  private readonly stateMachine = new ExecutionStateMachine()
  private readonly sourceSessionGuard = new SourceSessionExecutionGuard()
  private readonly store = new ExecutionStore({ persist: true })
  private readonly routingCoordinator = new ExecutionRoutingCoordinator()
  private readonly records: ExecutionRecordManager
  private readonly interactions: ExecutionInteractionCoordinator

  constructor(
    private readonly agentRunner: AgentRunner,
    workspaceRootService: WorkspaceRootService
  ) {
    this.records = new ExecutionRecordManager(
      this.store,
      this.stateMachine,
      workspaceRootService,
      this.routingCoordinator
    )
    this.interactions = new ExecutionInteractionCoordinator(
      this.records,
      (executionId, payload) => this.emitExecutionState(executionId, payload),
      (executionId) => this.emitExecutionDebug(executionId)
    )
  }

  async runChatExecution(params: RunExecutionParams): Promise<ExecutionRecord> {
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

  async runManagedExecution(params: RunManagedExecutionParams): Promise<ExecutionRecord> {
    const execution = this.records.createExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
    })
    const { abortController, generation, supersededExecutionId } = this.sourceSessionGuard.start(
      params.sourceSessionId,
      execution.id
    )
    const events = params.events.withAgentTap((event) => this.handleAgentEvent(execution.id, event))
    this.store.setStateListener(execution.id, (payload) => events.emitState(payload))
    this.store.setDebugListener(execution.id, (payload) => events.emitDebug(payload))
    this.emitExecutionDebug(execution.id)
    this.records.transition(execution.id, 'running')
    this.records.startTask(execution.id, execution.currentTaskId ?? execution.tasks[0]?.id ?? '')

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
      await params.run({
        execution,
        abortController,
        executionApi: this.createToolExecutionApi(execution),
        events,
        emitDebug: () => this.emitExecutionDebug(execution.id),
      })

      const latest = this.getExecution(execution.id)
      if (abortController.signal.aborted && !this.isTerminalStatus(latest.status)) {
        this.abortExecution(execution.id, '运行被终止')
      } else if (latest.status === 'running') {
        this.completeExecution(execution.id)
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'EXECUTION_ABORTED') {
        this.abortExecution(execution.id, appError.message)
      } else {
        this.failExecution(execution.id, appError.message)
      }
      throw error
    } finally {
      this.sourceSessionGuard.finish(params.sourceSessionId, generation)
      this.store.clearStateListener(execution.id)
      this.store.clearDebugListener(execution.id)
    }

    return this.getExecution(execution.id)
  }

  failExecution(executionId: string, error: string): ExecutionRecord {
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

  abortExecution(executionId: string, reason: string): ExecutionRecord {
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

  completeExecution(executionId: string): ExecutionRecord {
    const transitionedExecution = this.records.transition(executionId, 'completed')
    if (transitionedExecution.currentTaskId) {
      this.records.completeTask(transitionedExecution.id, transitionedExecution.currentTaskId)
    }

    this.records.clearAwaitingConfirmation(executionId)
    const completedExecution = this.records.clearAwaitingInput(executionId)
    this.emitExecutionDebug(executionId)
    return completedExecution
  }

  async awaitConfirmation(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return this.interactions.awaitConfirmation(executionId, message, abortSignal)
  }

  async awaitConfirmationDecision(
    executionId: string,
    message: string,
    abortSignal?: AbortSignal
  ): Promise<{ approved: boolean; message: string | null }> {
    return this.interactions.awaitConfirmationDecision(executionId, message, abortSignal, {
      rejectTerminatesExecution: false,
    })
  }

  async awaitUserInput(
    executionId: string,
    question: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    return this.interactions.awaitUserInput(executionId, question, abortSignal)
  }

  resolveConfirmation(
    executionId: string,
    approved: boolean,
    rejectionMessage?: string | null
  ): ExecutionRecord {
    return this.interactions.resolveConfirmation(executionId, approved, rejectionMessage)
  }

  provideInput(executionId: string, answer: string): ExecutionRecord {
    return this.interactions.provideInput(executionId, answer)
  }

  provideInputForSourceSession(request: ExecutionProvideInputRequest): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(request.sessionId, ['awaiting_input'])

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待输入的执行。')
    }

    return this.provideInput(execution.id, request.answer)
  }

  resolveConfirmationForSourceSession(
    request: ExecutionResolveConfirmationRequest
  ): ExecutionRecord {
    const execution = this.findExecutionForSourceSession(request.sessionId, [
      'awaiting_confirmation',
    ])

    if (!execution) {
      throw new AppError('NOT_FOUND', '当前会话没有等待确认的执行。')
    }

    return this.resolveConfirmation(execution.id, request.approved, request.rejectionMessage)
  }

  abortSourceSession(sourceSessionId: string): void {
    const executionId = this.sourceSessionGuard.abort(sourceSessionId, '用户停止了运行。')
    if (!executionId) {
      return
    }

    this.log.info('source session execution abort requested', {
      sourceSessionId,
      executionId,
    })
  }

  getExecution(executionId: string): ExecutionRecord {
    return this.records.getExecution(executionId)
  }

  createTask(
    executionId: string,
    input: {
      kind?: 'delegated'
      title: string
      instruction: string
      roleId: ExecutionTaskRecord['roleId']
      workflowType?: WorkflowType | null
      expectedOutput?: AgentRoleExpectedOutputKind | null
      delegatedByRoleId?: AgentRoleId | null
      delegation?: AgentDelegationContract | null
      linkedPlanStepId?: string | null
      parentTaskId?: string | null
    }
  ): ExecutionTaskRecord {
    return this.records.createTask(executionId, input)
  }

  startTask(executionId: string, taskId: string): void {
    this.records.startTask(executionId, taskId)
  }

  completeTask(executionId: string, taskId: string, result?: string | null): void {
    this.records.completeTask(executionId, taskId, result)
  }

  failTask(executionId: string, taskId: string, error: string): void {
    this.records.failTask(executionId, taskId, error)
  }

  getCurrentTask(executionId: string): ExecutionTaskRecord | null {
    const execution = this.getExecution(executionId)
    return execution.tasks.find((task) => task.id === execution.currentTaskId) ?? null
  }

  getCurrentPlan(executionId: string) {
    return this.records.getCurrentPlan(executionId)
  }

  updateCurrentPlan(executionId: string, input: ToolExecutionPlanUpdate) {
    return this.records.updateCurrentPlan(executionId, input)
  }

  getCurrentRecommendedAction(executionId: string): ExecutionTaskRecord['recommendedAction'] {
    return this.getCurrentTask(executionId)?.recommendedAction ?? null
  }

  getCurrentExecutionAdvice(executionId: string) {
    const task = this.getCurrentTask(executionId)
    return task ? this.routingCoordinator.resolveExecutionAdvice(task) : null
  }

  validateDelegation(
    executionId: string,
    targetRoleId: AgentRoleId,
    currentRoleId: AgentRoleId | null,
    fallbackAllowedRoles: AgentRoleId[] = []
  ): {
    allowed: boolean
    allowedNextRoles: AgentRoleId[]
    selectedPlanStepId: string | null
    reason: string | null
  } {
    return this.routingCoordinator.validateDelegation({
      currentTask: this.getCurrentTask(executionId),
      currentRoleId,
      targetRoleId,
      fallbackAllowedRoles,
    })
  }

  private handleAgentEvent(executionId: string, event: AgentEvent): void {
    this.appendAgentLedgerEvent(executionId, event)

    if (event.type === 'turn-context') {
      this.updateRole(executionId, event.payload)
      return
    }

    if (event.type === 'runtime') {
      if (event.payload.kind === 'done') {
        const execution = this.getExecution(executionId)
        if (execution.status === 'running') {
          this.completeExecution(executionId)
        }
        return
      }

      if (event.payload.kind === 'aborted') {
        this.abortExecution(executionId, event.payload.message)
        return
      }

      if (event.payload.kind === 'error') {
        this.failExecution(executionId, event.payload.message)
      }
    }
  }

  private appendAgentLedgerEvent(executionId: string, event: AgentEvent): void {
    const execution = this.store.get(executionId)
    if (!execution) {
      return
    }

    const currentTaskId = execution.currentTaskId

    switch (event.type) {
      case 'text-delta':
      case 'reasoning-delta':
        return
      case 'turn-context':
        this.store.appendEvent(executionId, {
          kind: 'turn-context-captured',
          severity: 'info',
          title: '运行上下文已捕获',
          message: `第 ${event.payload.turn} 轮 · ${event.payload.roleLabel}`,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            turn: event.payload.turn,
            roleId: event.payload.roleId,
            roleLabel: event.payload.roleLabel,
            workflowType: event.payload.workflowType,
            provider: event.payload.roleRuntimeModel?.provider ?? null,
            model: event.payload.roleRuntimeModel?.model ?? null,
            contextWindow: event.payload.roleRuntimeModel?.contextWindow ?? null,
            allowedTools: event.payload.allowedTools,
            enabledToolCategories: event.payload.enabledToolCategories,
            promptSegmentCount: event.payload.promptSegments.length,
            skippedPromptSegmentCount: event.payload.skippedPromptSegments.length,
            messageCount: event.payload.messages.length,
          },
        })
        return
      case 'assistant-raw':
        this.store.appendEvent(executionId, {
          kind: 'assistant-output-captured',
          severity: 'info',
          title: '助手输出已捕获',
          message: `第 ${event.payload.turn} 轮`,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            turn: event.payload.turn,
            contentShape: this.describeAssistantRawContent(event.payload.content),
          },
        })
        this.emitExecutionDebug(executionId)
        return
      case 'runtime':
        this.store.appendEvent(executionId, {
          kind: 'runtime-state-captured',
          severity: this.resolveRuntimeEventSeverity(event.payload.kind),
          title: '运行状态已记录',
          message: event.payload.kind,
          taskId: currentTaskId,
          planStepId: null,
          payload: compactToolResultForDisplay(event.payload) as Record<string, unknown>,
        })
        this.emitExecutionDebug(executionId)
        return
      case 'tool-start':
        this.store.appendEvent(executionId, {
          kind: 'tool-call-started',
          severity: 'info',
          title: '工具调用已开始',
          message: event.toolName,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: compactToolResultForDisplay(event.args),
          },
        })
        this.emitExecutionDebug(executionId)
        return
      case 'tool-done':
        this.store.appendEvent(executionId, {
          kind: 'tool-call-completed',
          severity: event.error ? 'error' : 'success',
          title: event.error ? '工具调用失败' : '工具调用完成',
          message: event.error ?? event.toolCallId,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            toolCallId: event.toolCallId,
            error: event.error ?? null,
            result: compactToolResultForDisplay(event.result),
          },
        })
        this.emitExecutionDebug(executionId)
        return
    }
  }

  private resolveRuntimeEventSeverity(kind: StreamStatePayload['kind']): ExecutionEventSeverity {
    switch (kind) {
      case 'done':
        return 'success'
      case 'aborted':
      case 'max-steps':
        return 'warning'
      case 'error':
        return 'error'
      default:
        return 'info'
    }
  }

  private describeAssistantRawContent(content: unknown): Record<string, unknown> {
    if (!Array.isArray(content)) {
      return {
        type: typeof content,
      }
    }

    return {
      type: 'array',
      count: content.length,
      itemTypes: content
        .map((item) =>
          item && typeof item === 'object' && 'type' in item
            ? String((item as { type?: unknown }).type)
            : typeof item
        )
        .slice(0, 20),
    }
  }

  private createToolExecutionApi(execution: ExecutionRecord): ToolExecutionApi {
    return {
      executionId: execution.id,
      awaitConfirmation: (message, abortSignal) =>
        this.awaitConfirmation(execution.id, message, abortSignal),
      awaitConfirmationDecision: (message, abortSignal) =>
        this.awaitConfirmationDecision(execution.id, message, abortSignal),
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

  private updateRole(executionId: string, payload: StreamTurnContextPayload): void {
    this.records.updateRole(executionId, payload)
  }

  private emitExecutionState(executionId: string, payload: StreamStatePayload): void {
    this.store.emitState(executionId, payload)
  }

  private emitExecutionDebug(executionId: string): void {
    this.store.emitDebug(executionId)
  }

  private findExecutionForSourceSession(
    sourceSessionId: string,
    statuses: ExecutionRecord['status'][]
  ): ExecutionRecord | null {
    const activeExecutionId = this.sourceSessionGuard.getActiveExecutionId(sourceSessionId)
    if (activeExecutionId) {
      const activeExecution = this.store.get(activeExecutionId)
      if (activeExecution && statuses.includes(activeExecution.status)) {
        return activeExecution
      }
    }

    return this.records.findLatestBySourceSession(sourceSessionId, statuses)
  }

  private isTerminalStatus(status: ExecutionRecord['status']): boolean {
    return status === 'aborted' || status === 'completed' || status === 'failed'
  }
}

export { ExecutionService }
export type { PendingInputResolvers, RunExecutionParams }
