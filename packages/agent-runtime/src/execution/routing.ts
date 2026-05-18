import { getBuiltInNextRoles } from '@velaros/core/constants/agentRoles'
import type {
  AgentDelegationContract,
  AgentRoleId,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStep,
  ExecutionTaskRecommendedAction,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
} from '@velaros/core/types'

import { ExecPlanState } from './plan-state'
import type {
  DelegationValidationResult,
  ResolvedTaskRoute,
  ValidateDelegationArgs,
} from './routing-types'
import { ExecWorkflowRoute } from './workflow-route'

/**
 * 执行路由协调器。
 *
 * 根据当前角色和 turn context/委派契约，决定本任务的 workflowType、期望产出、
 * 下游可委派角色以及默认执行计划。`validateDelegation` 会拒绝当前节点不允许的角色跳转，
 * 防止 agent 把任务任意派发给非授权角色。
 */
class ExecRouting {
  private readonly planStateHelper: ExecPlanState
  private readonly workflowRouteHelper: ExecWorkflowRoute

  constructor() {
    this.planStateHelper = new ExecPlanState()
    this.workflowRouteHelper = new ExecWorkflowRoute(this.planStateHelper)
  }

  public resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    return this.workflowRouteHelper.resolveFromTurnContext(payload)
  }

  public resolveFromDelegation(
    roleId: Nullable<AgentRoleId>,
    delegation: LooseOptional<AgentDelegationContract>,
  ): ResolvedTaskRoute {
    return this.workflowRouteHelper.resolveFromDelegation(roleId, delegation)
  }

  public validateDelegation(args: ValidateDelegationArgs): DelegationValidationResult {
    const allowedNextRoles = this.resolveAllowedNextRoles(args.currentTask, args.currentRoleId)
    const fallbackAllowedRoles = args.fallbackAllowedRoles ?? []
    const effectiveAllowedRoles = !allowedNextRoles.isEmpty
      ? allowedNextRoles
      : fallbackAllowedRoles

    if (!effectiveAllowedRoles.includes(args.targetRoleId)) {
      const ownerRoleLabel = args.currentRoleId ?? '当前节点'
      return {
        allowed: false,
        allowedNextRoles: effectiveAllowedRoles,
        selectedPlanStepId: null,
        reason: `${ownerRoleLabel} 当前不能委派给 ${args.targetRoleId}。`,
      }
    }

    const selectedPlanStepId = this.selectPlanStepId(args.currentTask, args.targetRoleId)
    return {
      allowed: true,
      allowedNextRoles: effectiveAllowedRoles,
      selectedPlanStepId,
      reason: null,
    }
  }

  public resolveAllowedNextRoles(
    currentTask: Nullable<ExecutionTaskRecord>,
    currentRoleId: Nullable<AgentRoleId>,
  ): AgentRoleId[] {
    if (currentTask?.delegation && !currentTask.delegation.canDelegateFurther) {
      return []
    }

    const taskSuggestedRoles = this.resolveActionableDelegationRoles(currentTask)
    const roleAllowedRoles = currentRoleId ? getBuiltInNextRoles(currentRoleId) : []

    if (!roleAllowedRoles.length) {
      return [...taskSuggestedRoles]
    }

    if (taskSuggestedRoles.isEmpty) {
      return [...roleAllowedRoles]
    }

    return roleAllowedRoles.filter((roleId) => taskSuggestedRoles.includes(roleId))
  }

  public refreshExecutionPlan(plan: ExecutionTaskPlanStep[]): ExecutionTaskPlanStep[] {
    return this.planStateHelper.refreshExecutionPlan(plan)
  }

  public findFirstActionableSelfStep(
    plan: ExecutionTaskPlanStep[],
    roleId: Nullable<AgentRoleId>,
  ): Nullable<ExecutionTaskPlanStep> {
    return this.planStateHelper.findFirstActionableSelfStep(plan, roleId)
  }

  public resolveRecommendedAction(task: ExecutionTaskRecord): Nullable<ExecutionTaskRecommendedAction> {
    return this.planStateHelper.resolveRecommendedAction(task)
  }

  public resolveExecutionAdvice(task: ExecutionTaskRecord): Nullable<ExecutionTaskExecutionAdvice> {
    return this.planStateHelper.resolveExecutionAdvice(task)
  }

  private selectPlanStepId(
    currentTask: Nullable<ExecutionTaskRecord>,
    targetRoleId: AgentRoleId,
  ): Nullable<string> {
    const pendingStep = this.planStateHelper.refreshExecutionPlan(currentTask?.executionPlan ?? []).find((step) =>
      step.mode === 'delegated'
      && step.roleId === targetRoleId
      && step.status === 'pending'
      && step.actionable
    )

    return (isPresent(pendingStep?.id) ? pendingStep?.id : null)
  }

  private resolveActionableDelegationRoles(
    currentTask: Nullable<ExecutionTaskRecord>,
  ): AgentRoleId[] {
    if (!currentTask || currentTask.executionPlan.isEmpty) {
      return currentTask?.suggestedNextRoles ?? []
    }

    const actionableRoles = this.planStateHelper.refreshExecutionPlan(currentTask.executionPlan)
      .filter((step) => step.mode === 'delegated' && step.actionable && step.status === 'pending')
      .map((step) => step.roleId)

    return !actionableRoles.isEmpty
      ? actionableRoles
      : currentTask.suggestedNextRoles
  }
}

export {
  type DelegationValidationResult,
  ExecRouting,
  type ResolvedTaskRoute,
}
export { ExecRouting as ExecutionRoutingCoordinator }
