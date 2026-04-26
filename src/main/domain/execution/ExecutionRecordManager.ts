import type { ModelMessage } from 'ai'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionEventSeverity,
  ExecutionRecord,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
  ToolExecutionPlanItemStatus,
  ToolExecutionPlanUpdate,
  WorkflowType,
} from '@shared/types'
import type { WorkspaceRootService } from '../workspace'
import { ExecutionStateMachine } from './ExecutionStateMachine'
import { ExecutionStore } from './ExecutionStore'
import { ExecutionRoutingCoordinator } from './ExecutionRoutingCoordinator'

interface CreateExecutionArgs {
  sourceSessionId: string
  messages: ModelMessage[]
}

type PlanChangePayload = Record<string, unknown> & {
  stepCount: number
  addedStepIds: string[]
  removedStepIds: string[]
  statusChangedSteps: Array<{
    id: string
    title: string
    previousStatus: ExecutionTaskPlanStepStatus
    status: ExecutionTaskPlanStepStatus
  }>
}

let executionCounter = 0
let executionTaskCounter = 0
let executionPlanStepCounter = 0

class ExecutionRecordManager {
  private readonly log = Log.tag('ExecutionRecordManager')

  constructor(
    private readonly store: ExecutionStore,
    private readonly stateMachine: ExecutionStateMachine,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly routingCoordinator: ExecutionRoutingCoordinator,
  ) {}

  createExecution(args: CreateExecutionArgs): ExecutionRecord {
    const now = Date.now()
    const rootTask: ExecutionTaskRecord = {
      id: this.generateTaskId(),
      kind: 'root',
      title: '主执行',
      instruction: this.buildExecutionSummary(args.messages),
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
        severity: this.getExecutionStatusSeverity(nextStatus),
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
    const hydratedTask = this.hydrateTaskWorkflow(task)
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
      this.completeOwnSelfStep(executionId, hydratedTask.parentTaskId)
    }
    if (hydratedTask.parentTaskId && hydratedTask.linkedPlanStepId) {
      this.updatePlanStep(executionId, hydratedTask.parentTaskId, hydratedTask.linkedPlanStepId, {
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
    this.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'running',
      startedAt: task.startedAt ?? Date.now(),
      updatedAt: Date.now(),
      error: null,
    }))
    const task = this.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'running',
        taskId,
      })
    } else {
      this.startOwnSelfStepIfNeeded(executionId, taskId)
    }
  }

  completeTask(executionId: string, taskId: string, result?: string | null): void {
    this.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'completed',
      result: result ?? task.result,
      completedAt: Date.now(),
      updatedAt: Date.now(),
      error: null,
    }))
    const task = this.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'completed',
        taskId,
      })
    } else {
      this.completeOwnSelfStep(executionId, taskId)
    }
    this.restoreParentTaskFocus(executionId, taskId)
  }

  failTask(executionId: string, taskId: string, error: string): void {
    this.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'failed',
      error,
      completedAt: Date.now(),
      updatedAt: Date.now(),
    }))
    const task = this.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'failed',
        taskId,
      })
    } else {
      this.failOwnSelfStep(executionId, taskId)
    }
    this.restoreParentTaskFocus(executionId, taskId)
  }

  abortTask(executionId: string, taskId: string, reason: string): void {
    this.updateTask(executionId, taskId, (task) => ({
      ...task,
      status: 'aborted',
      error: reason,
      completedAt: Date.now(),
      updatedAt: Date.now(),
    }))
    const task = this.findTask(executionId, taskId)
    if (task?.parentTaskId && task.linkedPlanStepId) {
      this.updatePlanStep(executionId, task.parentTaskId, task.linkedPlanStepId, {
        status: 'failed',
        taskId,
      })
    } else {
      this.failOwnSelfStep(executionId, taskId)
    }
    this.restoreParentTaskFocus(executionId, taskId)
  }

  setTaskStatus(
    executionId: string,
    taskId: string | null,
    status: ExecutionTaskRecord['status'],
  ): void {
    this.updateTask(executionId, taskId, (task) => ({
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
    this.updateTask(execution.id, execution.currentTaskId, (task) => ({
      ...task,
      roleId: payload.roleId,
      workflowType: resolvedWorkflow.workflowType,
      expectedOutput: resolvedWorkflow.expectedOutput,
      suggestedNextRoles: resolvedWorkflow.suggestedNextRoles,
      executionPlan: this.mergeExecutionPlan(task.executionPlan, resolvedWorkflow.executionPlan),
      updatedAt: Date.now(),
    }))
    execution.currentTaskId && this.startOwnSelfStepIfNeeded(executionId, execution.currentTaskId)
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
    const kind = this.resolveManualPlanStepKind(task)
    const previousPlan = task.executionPlan
    const nextPlan = this.buildManualExecutionPlan(task.executionPlan, input, {
      now,
      roleId,
      kind,
    })

    this.updateTask(executionId, task.id, (currentTask) => ({
      ...currentTask,
      executionPlan: nextPlan,
      updatedAt: now,
    }), false)
    const planChange = this.buildPlanChangePayload(previousPlan, nextPlan)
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

  private buildExecutionSummary(messages: ModelMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') {
        continue
      }

      if (typeof message.content === 'string') {
        return message.content.trim().truncate(80) || '执行任务'
      }

      if (!Array.isArray(message.content)) {
        continue
      }

      const text = message.content
        .filter((part): part is { type: 'text'; text: string } =>
          typeof part === 'object'
          && part !== null
          && 'type' in part
          && part.type === 'text'
          && 'text' in part
          && typeof part.text === 'string',
        )
        .map((part) => part.text.trim())
        .filter(Boolean)
        .join('\n')
        .trim()

      if (!text.isBlank) {
        return text.truncate(80)
      }
    }

    return '执行任务'
  }

  private updatePlanStep(
    executionId: string,
    taskId: string,
    planStepId: string,
    patch: {
      status: ExecutionTaskPlanStep['status']
      taskId: string | null
    },
    promoteSelfStep = true,
  ): void {
    const previousStep = this.findTask(executionId, taskId)
      ?.executionPlan.find((step) => step.id === planStepId) ?? null
    this.updateTask(executionId, taskId, (task) => ({
      ...task,
      executionPlan: this.routingCoordinator.refreshExecutionPlan(
        task.executionPlan.map((step) =>
          step.id === planStepId
            ? {
              ...step,
              status: patch.status,
              taskId: patch.taskId,
              updatedAt: Date.now(),
            }
            : step
        )
      ),
      updatedAt: Date.now(),
    }), false)
    const nextStep = this.findTask(executionId, taskId)
      ?.executionPlan.find((step) => step.id === planStepId) ?? null
    if (
      nextStep
      && (
        previousStep?.status !== nextStep.status
        || previousStep?.taskId !== nextStep.taskId
      )
    ) {
      this.store.appendEvent(executionId, {
        kind: 'plan-step-updated',
        severity: this.getPlanStepStatusSeverity(nextStep.status),
        title: '计划步骤已更新',
        message: `${nextStep.title}: ${previousStep?.status ?? 'unknown'} -> ${nextStep.status}`,
        taskId,
        planStepId,
        payload: {
          title: nextStep.title,
          previousStatus: previousStep?.status ?? null,
          status: nextStep.status,
          previousLinkedTaskId: previousStep?.taskId ?? null,
          linkedTaskId: nextStep.taskId,
        },
      })
    }
    promoteSelfStep && this.startOwnSelfStepIfNeeded(executionId, taskId)
    this.store.emitDebug(executionId)
  }

  private mergeExecutionPlan(
    currentPlan: ExecutionTaskPlanStep[],
    nextPlan: ExecutionTaskPlanStep[],
  ): ExecutionTaskPlanStep[] {
    if (!currentPlan.length) {
      return nextPlan
    }

    if (!nextPlan.length) {
      return currentPlan
    }

    const currentById = new Map(currentPlan.map((step) => [step.id, step]))
    return this.routingCoordinator.refreshExecutionPlan(nextPlan.map((step) => {
      const existing = currentById.get(step.id)
      return existing
        ? {
          ...step,
          status: existing.status,
          taskId: existing.taskId,
          updatedAt: existing.updatedAt,
        }
        : step
    }))
  }

  private buildManualExecutionPlan(
    currentPlan: ExecutionTaskPlanStep[],
    input: ToolExecutionPlanUpdate,
    defaults: {
      now: number
      roleId: AgentRoleId
      kind: ExecutionTaskPlanStep['kind']
    },
  ): ExecutionTaskPlanStep[] {
    const currentById = new Map(currentPlan.map((step) => [step.id, step]))
    const currentByTitle = new Map(
      currentPlan.map((step) => [this.normalizePlanTitle(step.title), step])
    )
    const usedIds = new Set<string>()

    return input.plan.map((item) => {
      const title = item.step.trim()
      const existingStep = item.id
        ? currentById.get(item.id.trim()) ?? currentByTitle.get(this.normalizePlanTitle(title))
        : currentByTitle.get(this.normalizePlanTitle(title))
      const id = this.resolveManualPlanStepId(item.id, title, existingStep, usedIds)

      return {
        id,
        title,
        roleId: item.roleId ?? existingStep?.roleId ?? defaults.roleId,
        objective: item.objective?.trim() || existingStep?.objective || title,
        kind: item.kind ?? existingStep?.kind ?? defaults.kind,
        mode: item.mode ?? existingStep?.mode ?? 'self',
        required: item.required ?? existingStep?.required ?? true,
        dependsOn: item.dependsOn ?? existingStep?.dependsOn ?? [],
        actionable: existingStep?.actionable ?? false,
        status: this.toExecutionPlanStepStatus(item.status),
        taskId: null,
        updatedAt: defaults.now,
      }
    })
  }

  private resolveManualPlanStepId(
    explicitId: string | undefined,
    title: string,
    existingStep: ExecutionTaskPlanStep | undefined,
    usedIds: Set<string>,
  ): string {
    const candidates = [
      explicitId,
      existingStep?.id,
      this.slugifyPlanStepTitle(title),
    ]

    for (const candidate of candidates) {
      const normalized = candidate?.trim()
      if (normalized && !usedIds.has(normalized)) {
        usedIds.add(normalized)
        return normalized
      }
    }

    executionPlanStepCounter += 1
    const generatedId = `manual-plan-${Date.now()}-${executionPlanStepCounter}`
    usedIds.add(generatedId)
    return generatedId
  }

  private slugifyPlanStepTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
  }

  private normalizePlanTitle(title: string): string {
    return title.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  private buildPlanChangePayload(
    previousPlan: ExecutionTaskPlanStep[],
    nextPlan: ExecutionTaskPlanStep[],
  ): PlanChangePayload {
    const previousById = new Map(previousPlan.map((step) => [step.id, step]))
    const nextById = new Map(nextPlan.map((step) => [step.id, step]))
    const addedStepIds = nextPlan
      .filter((step) => !previousById.has(step.id))
      .map((step) => step.id)
    const removedStepIds = previousPlan
      .filter((step) => !nextById.has(step.id))
      .map((step) => step.id)
    const statusChangedSteps = nextPlan
      .map((step) => {
        const previousStep = previousById.get(step.id)
        return previousStep && previousStep.status !== step.status
          ? {
            id: step.id,
            title: step.title,
            previousStatus: previousStep.status,
            status: step.status,
          }
          : null
      })
      .filter((step): step is PlanChangePayload['statusChangedSteps'][number] => !!step)

    return {
      stepCount: nextPlan.length,
      addedStepIds,
      removedStepIds,
      statusChangedSteps,
    }
  }

  private toExecutionPlanStepStatus(
    status: ToolExecutionPlanItemStatus,
  ): ExecutionTaskPlanStep['status'] {
    return status === 'in_progress' ? 'running' : status
  }

  private resolveManualPlanStepKind(
    task: ExecutionTaskRecord,
  ): ExecutionTaskPlanStep['kind'] {
    switch (task.workflowType) {
      case 'architecture-task':
        return 'synthesize'
      case 'coding-task':
        return 'implement'
      case 'system-task':
        return 'prepare'
      case 'chat':
      default:
        return 'respond'
    }
  }

  private findTask(executionId: string, taskId: string): ExecutionTaskRecord | null {
    return this.getExecution(executionId).tasks.find((task) => task.id === taskId) ?? null
  }

  private startOwnSelfStepIfNeeded(executionId: string, taskId: string): void {
    const task = this.findTask(executionId, taskId)
    if (!task || task.linkedPlanStepId || !task.roleId) {
      return
    }

    const step = this.routingCoordinator.findFirstActionableSelfStep(task.executionPlan, task.roleId)
    if (!step || step.status !== 'pending') {
      return
    }

    this.updatePlanStep(executionId, taskId, step.id, {
      status: 'running',
      taskId: null,
    }, false)
  }

  private completeOwnSelfStep(executionId: string, taskId: string): void {
    const task = this.findTask(executionId, taskId)
    if (!task || task.linkedPlanStepId || !task.roleId) {
      return
    }

    const step = task.executionPlan.find((item) =>
      item.mode === 'self'
      && item.roleId === task.roleId
      && (item.status === 'running' || (item.status === 'pending' && item.actionable))
    )
    if (!step) {
      return
    }

    this.updatePlanStep(executionId, taskId, step.id, {
      status: 'completed',
      taskId: null,
    })
  }

  private failOwnSelfStep(executionId: string, taskId: string): void {
    const task = this.findTask(executionId, taskId)
    if (!task || task.linkedPlanStepId || !task.roleId) {
      return
    }

    const step = task.executionPlan.find((item) =>
      item.mode === 'self'
      && item.roleId === task.roleId
      && (item.status === 'running' || (item.status === 'pending' && item.actionable))
    )
    if (!step) {
      return
    }

    this.updatePlanStep(executionId, taskId, step.id, {
      status: 'failed',
      taskId: null,
    }, false)
  }

  private restoreParentTaskFocus(executionId: string, taskId: string): void {
    const task = this.findTask(executionId, taskId)
    if (!task?.parentTaskId) {
      return
    }

    const execution = this.getExecution(executionId)
    if (execution.currentTaskId !== taskId) {
      return
    }

    this.patchExecution(executionId, (current) => ({
      ...current,
      currentTaskId: task.parentTaskId,
      updatedAt: Date.now(),
    }))
    this.store.appendEvent(executionId, {
      kind: 'task-focus-changed',
      severity: 'info',
      title: '当前任务已切换',
      message: task.parentTaskId,
      taskId: task.parentTaskId,
      planStepId: null,
      payload: {
        previousTaskId: taskId,
        taskId: task.parentTaskId,
      },
    })
    this.store.emitDebug(executionId)
  }

  private generateExecutionId(): string {
    executionCounter += 1
    return `execution-${Date.now()}-${executionCounter}`
  }

  private generateTaskId(): string {
    executionTaskCounter += 1
    return `execution-task-${Date.now()}-${executionTaskCounter}`
  }

  private updateTask(
    executionId: string,
    taskId: string | null,
    updater: (task: ExecutionTaskRecord) => ExecutionTaskRecord,
    emitDebug = true,
  ): ExecutionTaskRecord | null {
    const previousTask = taskId ? this.findTask(executionId, taskId) : null
    const nextExecution = this.store.updateTask(executionId, taskId, (task) =>
      this.hydrateTaskWorkflow(updater(task))
    )
    const nextTask = taskId
      ? nextExecution.tasks.find((task) => task.id === taskId) ?? null
      : null

    if (previousTask && nextTask && previousTask.status !== nextTask.status) {
      this.store.appendEvent(executionId, {
        kind: 'task-status-changed',
        severity: this.getTaskStatusSeverity(nextTask.status),
        title: '任务状态已更新',
        message: `${nextTask.title}: ${previousTask.status} -> ${nextTask.status}`,
        taskId: nextTask.id,
        planStepId: nextTask.linkedPlanStepId,
        payload: {
          title: nextTask.title,
          previousStatus: previousTask.status,
          status: nextTask.status,
          roleId: nextTask.roleId,
          parentTaskId: nextTask.parentTaskId,
        },
      })
    }

    if (emitDebug) {
      this.store.emitDebug(executionId)
    }

    return nextTask
  }

  private patchExecution(
    executionId: string,
    updater: (execution: ExecutionRecord) => ExecutionRecord,
  ): ExecutionRecord {
    return this.store.updateExecution(executionId, updater)
  }

  private hydrateTaskWorkflow(task: ExecutionTaskRecord): ExecutionTaskRecord {
    const executionPlan = this.routingCoordinator.refreshExecutionPlan(task.executionPlan)
    const nextTask = {
      ...task,
      executionPlan,
    }

    return {
      ...nextTask,
      recommendedAction: this.routingCoordinator.resolveRecommendedAction(nextTask),
    }
  }

  private getExecutionStatusSeverity(status: ExecutionRecord['status']): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'aborted':
      case 'awaiting_confirmation':
      case 'awaiting_input':
        return 'warning'
      case 'pending':
      case 'running':
        return 'info'
    }
  }

  private getTaskStatusSeverity(status: ExecutionTaskRecord['status']): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'aborted':
      case 'awaiting_confirmation':
      case 'awaiting_input':
        return 'warning'
      case 'pending':
      case 'running':
        return 'info'
    }
  }

  private getPlanStepStatusSeverity(status: ExecutionTaskPlanStepStatus): ExecutionEventSeverity {
    switch (status) {
      case 'completed':
        return 'success'
      case 'failed':
        return 'error'
      case 'skipped':
        return 'warning'
      case 'pending':
      case 'delegated':
      case 'running':
        return 'info'
    }
  }
}

export { ExecutionRecordManager }
