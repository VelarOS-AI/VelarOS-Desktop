import type {
  ExecutionPlanView,
  ExecutionRecord,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'

/**
 * 调试图 payload 构造器。
 *
 * 把 ExecutionRecord 转成调试面板需要的扁平化结构：
 * - planView 选用“拥有 executionPlan 的最具体祖先任务”作为视图，
 *   保证子任务运行时仍能看到父任务的整体计划。
 * - activeStepId 优先采用绑定子任务的 step、然后是 recommendedAction，最后才退化到 running/delegated。
 * - events 只取最近 80 条，避免长执行的 debug payload 过大。
 */
class ExecDebugPayload {
  public build(execution: ExecutionRecord): StreamExecutionGraphPayload {
    const currentTask = execution.currentTaskId
      ? ((<T,>(value: T) => (isPresent(value) ? value : null))(execution.tasks.find((task) => task.id === execution.currentTaskId)))
      : null
    const currentExecutionAdvice = this.buildExecutionAdvice(currentTask)

    return {
      kind: 'execution-graph',
      executionId: execution.id,
      sourceSessionId: execution.sourceSessionId,
      status: execution.status,
      currentTaskId: execution.currentTaskId,
      currentRecommendedAction: (isPresent(currentTask?.recommendedAction) ? currentTask?.recommendedAction : null),
      currentExecutionAdvice,
      planView: this.buildPlanView(execution, currentTask),
      roleId: execution.roleId,
      roleLabel: execution.roleLabel,
      tasks: execution.tasks,
      events: execution.events.slice(-80),
    }
  }

  private buildPlanView(
    execution: ExecutionRecord,
    currentTask: Nullable<ExecutionTaskRecord>
  ): Nullable<ExecutionPlanView> {
    const taskById = new Map(execution.tasks.map((task) => [task.id, task]))
    const planOwnerTask =
      (<T,>(value: T) => (isPresent(value) ? value : null))(this.resolvePlanOwnerTask(currentTask, taskById) ??
      execution.tasks.find((task) => !task.executionPlan.isEmpty))

    if (!planOwnerTask || planOwnerTask.executionPlan.isEmpty) {
      return null
    }

    const statusById = new Map(planOwnerTask.executionPlan.map((step) => [step.id, step.status]))
    const activeStepId = this.resolveActiveStepId(planOwnerTask, currentTask)
    const steps = planOwnerTask.executionPlan.map((step) => {
      const linkedTask = step.taskId ? ((<T,>(value: T) => (isPresent(value) ? value : null))(taskById.get(step.taskId))) : null
      const blockedBy = step.dependsOn.filter((dependencyId) => {
        const dependencyStatus = statusById.get(dependencyId)
        return dependencyStatus !== 'completed' && dependencyStatus !== 'skipped'
      })

      return {
        ...step,
        active: step.id === activeStepId || step.taskId === currentTask?.id,
        blockedBy,
        linkedTaskTitle: (isPresent(linkedTask?.title) ? linkedTask?.title : null),
        linkedTaskStatus: (isPresent(linkedTask?.status) ? linkedTask?.status : null),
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
    currentTask: Nullable<ExecutionTaskRecord>,
    taskById: Map<string, ExecutionTaskRecord>
  ): Nullable<ExecutionTaskRecord> {
    let cursor = currentTask
    while (cursor) {
      const isLinkedCurrentTask = currentTask?.linkedPlanStepId && cursor.id === currentTask.id
      if (!cursor.executionPlan.isEmpty && !isLinkedCurrentTask) {
        return cursor
      }

      cursor = cursor.parentTaskId ? ((<T,>(value: T) => (isPresent(value) ? value : null))(taskById.get(cursor.parentTaskId))) : null
    }

    return currentTask && !currentTask.executionPlan.isEmpty ? currentTask : null
  }

  private resolveActiveStepId(
    planOwnerTask: ExecutionTaskRecord,
    currentTask: Nullable<ExecutionTaskRecord>
  ): Nullable<string> {
    const currentLinkedStep =
      currentTask?.parentTaskId === planOwnerTask.id ? currentTask.linkedPlanStepId : null

    return (
      (<T,>(value: T) => (isPresent(value) ? value : null))(currentLinkedStep ??
      planOwnerTask.recommendedAction?.planStepId ??
      planOwnerTask.executionPlan.find((step) => step.status === 'running')?.id ??
      planOwnerTask.executionPlan.find((step) => step.status === 'delegated')?.id)
    )
  }

  private countStepsByStatus(
    steps: Array<{ status: ExecutionTaskPlanStepStatus }>,
    status: ExecutionTaskPlanStepStatus
  ): number {
    return steps.filter((step) => step.status === status).length
  }

  private buildExecutionAdvice(
    task: Nullable<ExecutionTaskRecord>
  ): Nullable<ExecutionTaskExecutionAdvice> {
    if (!task?.recommendedAction) {
      return null
    }

    const recommendedAction = task.recommendedAction

    return {
      mode:
        recommendedAction.kind === 'self'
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
      reason:
        recommendedAction.kind === 'self'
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

export { ExecDebugPayload }
export { ExecDebugPayload as ExecutionDebugPayloadBuilder }
