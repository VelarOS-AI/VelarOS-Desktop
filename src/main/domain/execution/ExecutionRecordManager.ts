import type { ModelMessage } from 'ai'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionRecord,
  ExecutionTaskPlanStep,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
  ToolExecutionPlanUpdate,
  WorkflowType,
} from '@shared/types'
import type { WorkspaceRootService } from '../workspace'
import { ExecutionStateMachine } from './ExecutionStateMachine'
import { ExecutionStore } from './ExecutionStore'
import { ExecutionRoutingCoordinator } from './ExecutionRoutingCoordinator'
import { ExecutionPlanLedgerHelper } from './ExecutionPlanLedgerHelper'
import { ExecutionRecordSeverityHelper } from './ExecutionRecordSeverityHelper'
import { ExecutionRecordSummaryHelper } from './ExecutionRecordSummaryHelper'
import { ExecutionTaskLedgerHelper } from './ExecutionTaskLedgerHelper'

interface CreateExecutionArgs {
  sourceSessionId: string
  messages: ModelMessage[]
}

let executionCounter = 0
let executionTaskCounter = 0

class ExecutionRecordManager {
  private readonly log = Log.tag('ExecutionRecordManager')
  private readonly summaryHelper = new ExecutionRecordSummaryHelper()
  private readonly severityHelper = new ExecutionRecordSeverityHelper()
  private readonly planLedgerHelper: ExecutionPlanLedgerHelper
  private readonly taskLedgerHelper: ExecutionTaskLedgerHelper

  constructor(
    private readonly store: ExecutionStore,
    private readonly stateMachine: ExecutionStateMachine,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly routingCoordinator: ExecutionRoutingCoordinator,
  ) {
    this.planLedgerHelper = new ExecutionPlanLedgerHelper(routingCoordinator)
    this.taskLedgerHelper = new ExecutionTaskLedgerHelper(
      store,
      routingCoordinator,
      this.severityHelper,
    )
  }

  createExecution(args: CreateExecutionArgs): ExecutionRecord {
    const now = Date.now()
    const rootTask: ExecutionTaskRecord = {
      id: this.generateTaskId(),
      kind: 'root',
      title: '主执行',
      instruction: this.summaryHelper.buildExecutionSummary(args.messages),
      roleId: null,
      workflowType: null,
      expectedOutput: null,
      delegatedByRoleId: null,
      delegation: null,
      suggestedNextRoles: [],
      executionPlan: [],
      recommendedAction: null,
      linkedPlanStepId: null,
      parentTaskId: null,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      result: null,
      error: null,
    }
    const execution: ExecutionRecord = {
      id: this.generateExecutionId(),
      sourceSessionId: args.sourceSessionId,
      status: 'pending',
      summary: rootTask.instruction,
      workspaceRoot: this.workspaceRootService.getActiveRootPath(args.sourceSessionId),
      createdAt: now,
      updatedAt: now,
      roleId: null,
      roleLabel: null,
      roleDescription: null,
      awaitingConfirmation: null,
      awaitingInput: null,
      error: null,
      currentTaskId: rootTask.id,
      tasks: [rootTask],
      events: [],
    }

    this.store.save(execution)
    this.store.appendEvent(execution.id, {
      kind: 'execution-created',
      severity: 'info',
      title: '执行已创建',
      message: rootTask.instruction,
      taskId: rootTask.id,
      planStepId: null,
      payload: {
        sourceSessionId: execution.sourceSessionId,
        workspaceRoot: execution.workspaceRoot,
      },
    })
    this.store.appendEvent(execution.id, {
      kind: 'task-created',
      severity: 'info',
      title: '任务已创建',
      message: rootTask.title,
      taskId: rootTask.id,
      planStepId: null,
      payload: {
        kind: rootTask.kind,
        roleId: rootTask.roleId,
        parentTaskId: rootTask.parentTaskId,
      },
    })
    this.store.emitDebug(execution.id)
    this.log.info('execution created', {
      executionId: execution.id,
      sourceSessionId: execution.sourceSessionId,
    })
    return execution
  }

  getExecution(executionId: string): ExecutionRecord {
    return this.store.require(executionId)
  }

  transition(executionId: string, nextStatus: ExecutionRecord['status']): ExecutionRecord {
    const execution = this.getExecution(executionId)
    const previousStatus = execution.status

    if (execution.status !== nextStatus) {
      this.stateMachine.assertCanTransition(execution.status, nextStatus)
    }

    const nextExecution = this.patchExecution(executionId, (current) => ({
      ...current,
      status: nextStatus,
      updatedAt: Date.now(),
    }))
    if (previousStatus !== nextStatus) {
      this.store.appendEvent(executionId, {
        kind: 'execution-status-changed',
        severity: this.severityHelper.getExecutionStatusSeverity(nextStatus),
        title: '执行状态已更新',
        message: `${previousStatus} -> ${nextStatus}`,
        taskId: nextExecution.currentTaskId,
        planStepId: null,
        payload: {
          previousStatus,
          status: nextStatus,
        },
      })
    }

    return nextExecution
  }

  setAwaitingConfirmation(executionId: string, message: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      awaitingConfirmation: {
        message,
        askedAt: Date.now(),
      },
      updatedAt: Date.now(),
    }))
  }

  clearAwaitingConfirmation(executionId: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      awaitingConfirmation: null,
      updatedAt: Date.now(),
    }))
  }

  setAwaitingInput(executionId: string, question: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      awaitingInput: {
        question,
        askedAt: Date.now(),
      },
      updatedAt: Date.now(),
    }))
  }

  clearAwaitingInput(executionId: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      awaitingInput: null,
      updatedAt: Date.now(),
    }))
  }

  setExecutionError(executionId: string, error: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      error,
      updatedAt: Date.now(),
    }))
  }

  clearExecutionError(executionId: string): ExecutionRecord {
    return this.patchExecution(executionId, (current) => ({
      ...current,
      error: null,
      updatedAt: Date.now(),
    }))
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
    },
  ): ExecutionTaskRecord {
    const execution = this.getExecution(executionId)
    const now = Date.now()
    const resolvedWorkflow = this.routingCoordinator.resolveFromDelegation(
      input.roleId,
      input.delegation,
    )
    const task: ExecutionTaskRecord = {
      id: this.generateTaskId(),
      kind: input.kind ?? 'delegated',
      title: input.title,
      instruction: input.instruction,
      roleId: input.roleId,
      workflowType: input.workflowType ?? resolvedWorkflow.workflowType,
      expectedOutput: input.expectedOutput ?? resolvedWorkflow.expectedOutput,
      delegatedByRoleId: input.delegatedByRoleId ?? null,
      delegation: input.delegation ?? null,
      suggestedNextRoles: resolvedWorkflow.suggestedNextRoles,
      executionPlan: resolvedWorkflow.executionPlan,
      recommendedAction: null,
      linkedPlanStepId: input.linkedPlanStepId ?? null,
      parentTaskId: input.parentTaskId ?? execution.currentTaskId,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      result: null,
      error: null,
    }
    const hydratedTask = this.taskLedgerHelper.hydrateTaskWorkflow(task)
    this.patchExecution(executionId, (current) => ({
      ...current,
      tasks: [...current.tasks, hydratedTask],
      updatedAt: now,
    }))
    this.store.appendEvent(executionId, {
      kind: 'task-created',
      severity: 'info',
      title: '任务已创建',
      message: hydratedTask.title,
      taskId: hydratedTask.id,
      planStepId: hydratedTask.linkedPlanStepId,
      payload: {
        kind: hydratedTask.kind,
        roleId: hydratedTask.roleId,
        workflowType: hydratedTask.workflowType,
        parentTaskId: hydratedTask.parentTaskId,
      },
    })
    if (hydratedTask.parentTaskId) {
      this.taskLedgerHelper.completeOwnSelfStep(executionId, hydratedTask.parentTaskId)
    }
    if (hydratedTask.parentTaskId && hydratedTask.linkedPlanStepId) {
      this.taskLedgerHelper.updatePlanStep(executionId, hydratedTask.parentTaskId, hydratedTask.linkedPlanStepId, {
        status: 'delegated',
        taskId: hydratedTask.id,
      })
    }
    this.store.emitDebug(executionId)
    return hydratedTask
  }

  startTask(executionId: string, taskId: string): void {
    const previousTaskId = this.getExecution(executionId).currentTaskId
    this.patchExecution(executionId, (execution) => ({
      ...execution,
      currentTaskId: taskId,
      updatedAt: Date.now(),
    }))
    if (previousTaskId !== taskId) {
      this.store.appendEvent(executionId, {
        kind: 'task-focus-changed',
        severity: 'info',
        title: '当前任务已切换',
        message: taskId,
        taskId,
        planStepId: null,
        payload: {
          previousTaskId,
          taskId,
        },
      })
    }
    this.taskLedgerHelper.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'running',
      startedAt: task.startedAt ?? Date.now(),
      updatedAt: Date.now(),
      error: null,
    }))
    const task = this.taskLedgerHelper.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.taskLedgerHelper.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'running',
        taskId,
      })
    } else {
      this.taskLedgerHelper.startOwnSelfStepIfNeeded(executionId, taskId)
    }
  }

  completeTask(executionId: string, taskId: string, result?: string | null): void {
    this.taskLedgerHelper.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'completed',
      result: result ?? task.result,
      completedAt: Date.now(),
      updatedAt: Date.now(),
      error: null,
    }))
    const task = this.taskLedgerHelper.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.taskLedgerHelper.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'completed',
        taskId,
      })
    } else {
      this.taskLedgerHelper.completeOwnSelfStep(executionId, taskId)
    }
    this.taskLedgerHelper.restoreParentTaskFocus(executionId, taskId, this.patchExecution.bind(this))
  }

  failTask(executionId: string, taskId: string, error: string): void {
    this.taskLedgerHelper.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'failed',
      error,
      completedAt: Date.now(),
      updatedAt: Date.now(),
    }))
    const task = this.taskLedgerHelper.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.taskLedgerHelper.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'failed',
        taskId,
      })
    } else {
      this.taskLedgerHelper.failOwnSelfStep(executionId, taskId)
    }
    this.taskLedgerHelper.restoreParentTaskFocus(executionId, taskId, this.patchExecution.bind(this))
  }

  abortTask(executionId: string, taskId: string, reason: string): void {
    this.taskLedgerHelper.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'aborted',
      error: reason,
      completedAt: Date.now(),
      updatedAt: Date.now(),
    }))
    const task = this.taskLedgerHelper.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.taskLedgerHelper.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'failed',
        taskId,
      })
    } else {
      this.taskLedgerHelper.failOwnSelfStep(executionId, taskId)
    }
    this.taskLedgerHelper.restoreParentTaskFocus(executionId, taskId, this.patchExecution.bind(this))
  }

  setTaskStatus(
    executionId: string,
    taskId: string | null,
    status: ExecutionTaskRecord['status'],
  ): void {
    this.taskLedgerHelper.updateTask(executionId, taskId, (task) => ({
      ...task,
      status,
      startedAt: status === 'running' ? (task.startedAt ?? Date.now()) : task.startedAt,
      updatedAt: Date.now(),
    }))
  }

  updateRole(executionId: string, payload: StreamTurnContextPayload): void {
    const resolvedWorkflow = this.routingCoordinator.resolveFromTurnContext(payload)
    const execution = this.patchExecution(executionId, (current) => ({
      ...current,
      roleId: payload.roleId,
      roleLabel: payload.roleLabel,
      roleDescription: payload.roleDescription,
      updatedAt: Date.now(),
    }))
    this.taskLedgerHelper.updateTask(execution.id, execution.currentTaskId, (task) => ({
      ...task,
      roleId: payload.roleId,
      workflowType: resolvedWorkflow.workflowType,
      expectedOutput: resolvedWorkflow.expectedOutput,
      suggestedNextRoles: resolvedWorkflow.suggestedNextRoles,
      executionPlan: this.planLedgerHelper.mergeExecutionPlan(
        task.executionPlan,
        resolvedWorkflow.executionPlan,
      ),
      updatedAt: Date.now(),
    }))
    execution.currentTaskId
      && this.taskLedgerHelper.startOwnSelfStepIfNeeded(executionId, execution.currentTaskId)
    this.store.emitDebug(executionId)
  }

  getCurrentPlan(executionId: string): ExecutionTaskPlanStep[] {
    const execution = this.getExecution(executionId)
    const task = execution.tasks.find((item) => item.id === execution.currentTaskId)
    return task?.executionPlan ?? []
  }

  updateCurrentPlan(
    executionId: string,
    input: ToolExecutionPlanUpdate,
  ): ExecutionTaskPlanStep[] {
    const execution = this.getExecution(executionId)
    const task = execution.tasks.find((item) => item.id === execution.currentTaskId)

    if (!task) {
      return []
    }

    const now = Date.now()
    const roleId = task.roleId ?? execution.roleId ?? 'chat'
    const kind = this.planLedgerHelper.resolveManualPlanStepKind(task)
    const previousPlan = task.executionPlan
    const nextPlan = this.planLedgerHelper.buildManualExecutionPlan(task.executionPlan, input, {
      now,
      roleId,
      kind,
    })

    this.taskLedgerHelper.updateTask(executionId, task.id, (currentTask) => ({
      ...currentTask,
      executionPlan: nextPlan,
      updatedAt: now,
    }), false)
    const planChange = this.planLedgerHelper.buildPlanChangePayload(previousPlan, nextPlan)
    this.store.appendEvent(executionId, {
      kind: 'plan-updated',
      severity: planChange.removedStepIds.length ? 'warning' : 'info',
      title: '执行计划已更新',
      message: input.explanation ?? `当前计划包含 ${nextPlan.length} 个步骤。`,
      taskId: task.id,
      planStepId: null,
      payload: planChange,
    })
    this.log.debug('execution plan updated', {
      executionId,
      taskId: task.id,
      explanation: input.explanation ?? null,
      stepCount: nextPlan.length,
    })
    this.store.emitDebug(executionId)

    return this.getCurrentPlan(executionId)
  }

  findLatestBySourceSession(
    sourceSessionId: string,
    statuses: ExecutionRecord['status'][],
  ): ExecutionRecord | null {
    return this.store.findLatestBySourceSession(sourceSessionId, statuses)
  }

  private generateExecutionId(): string {
    executionCounter += 1
    return `execution-${Date.now()}-${executionCounter}`
  }

  private generateTaskId(): string {
    executionTaskCounter += 1
    return `execution-task-${Date.now()}-${executionTaskCounter}`
  }

  private patchExecution(
    executionId: string,
    updater: (execution: ExecutionRecord) => ExecutionRecord,
  ): ExecutionRecord {
    return this.store.updateExecution(executionId, updater)
  }
}

export { ExecutionRecordManager }
