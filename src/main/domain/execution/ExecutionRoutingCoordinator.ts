import { getBuiltInNextRoles } from '@shared/constants/agentRoles'
import type {
  AgentDelegationContract,
  AgentRoleId,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStep,
  ExecutionTaskRecommendedAction,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
} from '@shared/types'
import { ExecutionPlanStateHelper } from './ExecutionPlanStateHelper'
import type {
  DelegationValidationResult,
  ResolvedTaskRoute,
  ValidateDelegationArgs,
} from './ExecutionRoutingTypes'
import { ExecutionWorkflowRouteHelper } from './ExecutionWorkflowRouteHelper'

class ExecutionRoutingCoordinator {
  private readonly planStateHelper: ExecutionPlanStateHelper
  private readonly workflowRouteHelper: ExecutionWorkflowRouteHelper

  constructor() {
    this.planStateHelper = new ExecutionPlanStateHelper()
    this.workflowRouteHelper = new ExecutionWorkflowRouteHelper(this.planStateHelper)
  }

  resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    return this.workflowRouteHelper.resolveFromTurnContext(payload)
  }

  resolveFromDelegation(
    roleId: AgentRoleId | null,
    delegation: AgentDelegationContract | null | undefined,
  ): ResolvedTaskRoute {
    return this.workflowRouteHelper.resolveFromDelegation(roleId, delegation)
  }

  validateDelegation(args: ValidateDelegationArgs): DelegationValidationResult {
    const allowedNextRoles = this.resolveAllowedNextRoles(args.currentTask, args.currentRoleId)
    const fallbackAllowedRoles = args.fallbackAllowedRoles ?? []
    const effectiveAllowedRoles = allowedNextRoles.length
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

  resolveAllowedNextRoles(
    currentTask: ExecutionTaskRecord | null,
    currentRoleId: AgentRoleId | null,
  ): AgentRoleId[] {
    if (currentTask?.delegation && !currentTask.delegation.canDelegateFurther) {
      return []
    }

    const taskSuggestedRoles = this.resolveActionableDelegationRoles(currentTask)
    const roleAllowedRoles = currentRoleId ? getBuiltInNextRoles(currentRoleId) : []

    if (!roleAllowedRoles.length) {
      return [...taskSuggestedRoles]
    }

    if (!taskSuggestedRoles.length) {
      return [...roleAllowedRoles]
    }

    return roleAllowedRoles.filter((roleId) => taskSuggestedRoles.includes(roleId))
  }

  refreshExecutionPlan(plan: ExecutionTaskPlanStep[]): ExecutionTaskPlanStep[] {
    return this.planStateHelper.refreshExecutionPlan(plan)
  }

  findFirstActionableSelfStep(
    plan: ExecutionTaskPlanStep[],
    roleId: AgentRoleId | null,
  ): ExecutionTaskPlanStep | null {
    return this.planStateHelper.findFirstActionableSelfStep(plan, roleId)
  }

  resolveRecommendedAction(task: ExecutionTaskRecord): ExecutionTaskRecommendedAction | null {
    return this.planStateHelper.resolveRecommendedAction(task)
  }

  resolveExecutionAdvice(task: ExecutionTaskRecord): ExecutionTaskExecutionAdvice | null {
    return this.planStateHelper.resolveExecutionAdvice(task)
  }

  private selectPlanStepId(
    currentTask: ExecutionTaskRecord | null,
    targetRoleId: AgentRoleId,
  ): string | null {
    const pendingStep = this.planStateHelper.refreshExecutionPlan(currentTask?.executionPlan ?? []).find((step) =>
      step.mode === 'delegated'
      && step.roleId === targetRoleId
      && step.status === 'pending'
      && step.actionable
    )

    return pendingStep?.id ?? null
  }

  private resolveActionableDelegationRoles(
    currentTask: ExecutionTaskRecord | null,
  ): AgentRoleId[] {
    if (!currentTask?.executionPlan.length) {
      return currentTask?.suggestedNextRoles ?? []
    }

    const actionableRoles = this.planStateHelper.refreshExecutionPlan(currentTask.executionPlan)
      .filter((step) => step.mode === 'delegated' && step.actionable && step.status === 'pending')
      .map((step) => step.roleId)

    return actionableRoles.length
      ? actionableRoles
      : currentTask.suggestedNextRoles
  }
}

export {
  ExecutionRoutingCoordinator,
  type DelegationValidationResult,
  type ResolvedTaskRoute,
}
