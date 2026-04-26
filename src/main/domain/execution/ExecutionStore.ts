import type {
  ExecutionEventRecord,
  ExecutionPlanView,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStepStatus,
  ExecutionRecord,
  ExecutionTaskRecord,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@shared/types'

type ExecutionStateListener = (payload: StreamStatePayload) => void
type ExecutionDebugListener = (payload: StreamExecutionGraphPayload) => void

type AppendExecutionEventInput = Omit<
  ExecutionEventRecord,
  'id' | 'executionId' | 'timestamp'
> & {
  timestamp?: number
}

let executionEventCounter = 0

class ExecutionStore {
  private readonly executions = new Map<string, ExecutionRecord>()
  private readonly executionStateListeners = new Map<string, ExecutionStateListener>()
  private readonly executionDebugListeners = new Map<string, ExecutionDebugListener>()

  save(execution: ExecutionRecord): void {
    this.executions.set(execution.id, execution)
  }

  get(executionId: string): ExecutionRecord | null {
    return this.executions.get(executionId) ?? null
  }

  require(executionId: string): ExecutionRecord {
    const execution = this.executions.get(executionId)
    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`)
    }

    return execution
  }

  setStateListener(executionId: string, listener: ExecutionStateListener): void {
    this.executionStateListeners.set(executionId, listener)
  }

  clearStateListener(executionId: string): void {
    this.executionStateListeners.delete(executionId)
  }

  setDebugListener(executionId: string, listener: ExecutionDebugListener): void {
    this.executionDebugListeners.set(executionId, listener)
  }

  clearDebugListener(executionId: string): void {
    this.executionDebugListeners.delete(executionId)
  }

  emitState(executionId: string, payload: StreamStatePayload): void {
    this.executionStateListeners.get(executionId)?.(payload)
  }

  emitDebug(executionId: string): void {
    const execution = this.executions.get(executionId)
    if (!execution) {
      return
    }

    const currentTask = execution.currentTaskId
      ? execution.tasks.find((task) => task.id === execution.currentTaskId) ?? null
      : null
    const currentExecutionAdvice = this.buildExecutionAdvice(currentTask)

    this.executionDebugListeners.get(executionId)?.({
      kind: 'execution-graph',
      executionId: execution.id,
      sourceSessionId: execution.sourceSessionId,
      status: execution.status,
      currentTaskId: execution.currentTaskId,
      currentRecommendedAction: currentTask?.recommendedAction ?? null,
      currentExecutionAdvice,
      planView: this.buildPlanView(execution, currentTask),
      roleId: execution.roleId,
      roleLabel: execution.roleLabel,
      tasks: execution.tasks,
      events: execution.events.slice(-80),
    })
  }

  appendEvent(executionId: string, input: AppendExecutionEventInput): ExecutionEventRecord {
    executionEventCounter += 1
    const event: ExecutionEventRecord = {
      id: `execution-event-${Date.now()}-${executionEventCounter}`,
      executionId,
      timestamp: input.timestamp ?? Date.now(),
      kind: input.kind,
      severity: input.severity,
      title: input.title,
      message: input.message,
      taskId: input.taskId,
      planStepId: input.planStepId,
      payload: input.payload,
    }

    this.updateExecution(executionId, (execution) => ({
      ...execution,
      events: [...execution.events, event],
    }))

    return event
  }

  updateExecution(
    executionId: string,
    updater: (execution: ExecutionRecord) => ExecutionRecord
  ): ExecutionRecord {
    const nextExecution = updater(this.require(executionId))
    this.executions.set(executionId, nextExecution)
    return nextExecution
  }

  updateTask(
    executionId: string,
    taskId: string | null,
    updater: (task: ExecutionTaskRecord) => ExecutionTaskRecord,
  ): ExecutionRecord {
    if (!taskId) {
      return this.require(executionId)
    }

    return this.updateExecution(executionId, (execution) => ({
      ...execution,
      tasks: execution.tasks.map((task) =>
        task.id === taskId ? updater(task) : task
      ),
      updatedAt: Date.now(),
    }))
  }

  findLatestBySourceSession(
    sourceSessionId: string,
    statuses: ExecutionRecord['status'][],
  ): ExecutionRecord | null {
    return [...this.executions.values()]
      .filter((record) =>
        record.sourceSessionId === sourceSessionId
        && statuses.includes(record.status)
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
  }

  private buildPlanView(
    execution: ExecutionRecord,
    currentTask: ExecutionTaskRecord | null
  ): ExecutionPlanView | null {
    const taskById = new Map(execution.tasks.map((task) => [task.id, task]))
    const planOwnerTask = this.resolvePlanOwnerTask(currentTask, taskById)
      ?? execution.tasks.find((task) => task.executionPlan.length > 0)
      ?? null

    if (!planOwnerTask?.executionPlan.length) {
      return null
    }

    const statusById = new Map(
      planOwnerTask.executionPlan.map((step) => [step.id, step.status])
    )
    const activeStepId = this.resolveActiveStepId(planOwnerTask, currentTask)
    const steps = planOwnerTask.executionPlan.map((step) => {
      const linkedTask = step.taskId ? (taskById.get(step.taskId) ?? null) : null
      const blockedBy = step.dependsOn.filter((dependencyId) => {
        const dependencyStatus = statusById.get(dependencyId)
        return dependencyStatus !== 'completed' && dependencyStatus !== 'skipped'
      })

      return {
        ...step,
        active: step.id === activeStepId || step.taskId === currentTask?.id,
        blockedBy,
        linkedTaskTitle: linkedTask?.title ?? null,
        linkedTaskStatus: linkedTask?.status ?? null,
      }
    })

    return {
      taskId: planOwnerTask.id,
      taskTitle: planOwnerTask.title,
      activeStepId,
      steps,
      summary: {
        total: steps.length,
        pending: this.countStepsByStatus(steps, 'pending'),
        delegated: this.countStepsByStatus(steps, 'delegated'),
        running: this.countStepsByStatus(steps, 'running'),
        completed: this.countStepsByStatus(steps, 'completed'),
        failed: this.countStepsByStatus(steps, 'failed'),
        skipped: this.countStepsByStatus(steps, 'skipped'),
      },
      recommendedAction: planOwnerTask.recommendedAction,
      executionAdvice: this.buildExecutionAdvice(planOwnerTask),
    }
  }

  private resolvePlanOwnerTask(
    currentTask: ExecutionTaskRecord | null,
    taskById: Map<string, ExecutionTaskRecord>
  ): ExecutionTaskRecord | null {
    let cursor = currentTask
    while (cursor) {
      const isLinkedCurrentTask = currentTask?.linkedPlanStepId && cursor.id === currentTask.id
      if (cursor.executionPlan.length > 0 && !isLinkedCurrentTask) {
        return cursor
      }

      cursor = cursor.parentTaskId ? (taskById.get(cursor.parentTaskId) ?? null) : null
    }

    return currentTask?.executionPlan.length ? currentTask : null
  }

  private resolveActiveStepId(
    planOwnerTask: ExecutionTaskRecord,
    currentTask: ExecutionTaskRecord | null
  ): string | null {
    const currentLinkedStep = currentTask?.parentTaskId === planOwnerTask.id
      ? currentTask.linkedPlanStepId
      : null

    return currentLinkedStep
      ?? planOwnerTask.recommendedAction?.planStepId
      ?? planOwnerTask.executionPlan.find((step) => step.status === 'running')?.id
      ?? planOwnerTask.executionPlan.find((step) => step.status === 'delegated')?.id
      ?? null
  }

  private countStepsByStatus(
    steps: Array<{ status: ExecutionTaskPlanStepStatus }>,
    status: ExecutionTaskPlanStepStatus
  ): number {
    return steps.filter((step) => step.status === status).length
  }

  private buildExecutionAdvice(
    task: ExecutionTaskRecord | null
  ): ExecutionTaskExecutionAdvice | null {
    if (!task?.recommendedAction) {
      return null
    }

    const recommendedAction = task.recommendedAction

    return {
      mode: recommendedAction.kind === 'self'
        ? 'auto-continue'
        : recommendedAction.kind === 'delegate'
          ? 'prompt-delegation'
          : recommendedAction.kind === 'wait'
            ? 'wait'
            : 'completed',
      planStepId: recommendedAction.planStepId,
      roleId: recommendedAction.roleId,
      title: recommendedAction.title,
      objective: recommendedAction.objective,
      reason: recommendedAction.kind === 'self'
        ? '当前节点还有可由当前角色继续推进的步骤。'
        : recommendedAction.kind === 'delegate'
          ? '当前节点下一步应派发给下游角色处理。'
          : recommendedAction.kind === 'wait'
            ? '当前节点仍在等待前置步骤完成。'
            : '当前节点的执行计划已经全部完成。',
      blockingStepIds: recommendedAction.blockingStepIds,
    }
  }
}

export { ExecutionStore }
export type { AppendExecutionEventInput }
