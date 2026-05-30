import type { ExecutionRecords, ExecutionRoutingCoordinator } from '@velaros/agent-runtime'

import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionTaskRecord,
  ToolExecutionPlanUpdate,
  WorkflowType,
} from '@shared/types'

interface ExecutionTaskCreateInput {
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

/** Groups task, plan, and delegation helpers around ExecutionRecords. */
class ExecutionTaskFacade {
  constructor(
    private readonly records: ExecutionRecords,
    private readonly routingCoordinator: ExecutionRoutingCoordinator
  ) {}

  public createTask(
    executionId: string,
    input: ExecutionTaskCreateInput
  ): ExecutionTaskRecord {
    return this.records.createTask(executionId, input)
  }

  public startTask(executionId: string, taskId: string): void {
    this.records.startTask(executionId, taskId)
  }

  public completeTask(
    executionId: string,
    taskId: string,
    result?: LooseOptional<string>
  ): void {
    this.records.completeTask(executionId, taskId, result)
  }

  public failTask(executionId: string, taskId: string, error: string): void {
    this.records.failTask(executionId, taskId, error)
  }

  public getCurrentTask(executionId: string): ExecutionTaskRecord {
    const execution = this.records.getExecution(executionId)
    const currentTaskId = execution.currentTaskId
    return execution.tasks.find((task) => task.id === currentTaskId)!
  }

  public getCurrentPlan(executionId: string) {
    return this.records.getCurrentPlan(executionId)
  }

  public updateCurrentPlan(executionId: string, input: ToolExecutionPlanUpdate) {
    return this.records.updateCurrentPlan(executionId, input)
  }

  public getCurrentRecommendedAction(
    executionId: string
  ): ExecutionTaskRecord['recommendedAction'] {
    return this.getCurrentTask(executionId).recommendedAction
  }

  public getCurrentExecutionAdvice(executionId: string) {
    return this.routingCoordinator.resolveExecutionAdvice(this.getCurrentTask(executionId))
  }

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
}

export { ExecutionTaskFacade }
export type { ExecutionTaskCreateInput }
