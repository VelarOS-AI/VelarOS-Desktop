import { getBuiltInNextRoles } from '@shared/constants/agentRoles'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskRecommendedAction,
  ExecutionTaskPlanStep,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
  WorkflowType,
} from '@shared/types'

interface ResolvedTaskRoute {
  workflowType: WorkflowType | null
  expectedOutput: AgentRoleExpectedOutputKind | null
  suggestedNextRoles: AgentRoleId[]
  executionPlan: ExecutionTaskPlanStep[]
}

interface ValidateDelegationArgs {
  currentTask: ExecutionTaskRecord | null
  currentRoleId: AgentRoleId | null
  targetRoleId: AgentRoleId
  fallbackAllowedRoles?: AgentRoleId[]
}

interface DelegationValidationResult {
  allowed: boolean
  allowedNextRoles: AgentRoleId[]
  selectedPlanStepId: string | null
  reason: string | null
}

class ExecutionRoutingCoordinator {
  resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    const route = this.resolveForRole(payload.roleId, payload.workflowType)

    return {
      workflowType: payload.workflowType ?? route.workflowType,
      expectedOutput: payload.roleExpectedOutput ?? route.expectedOutput,
      suggestedNextRoles: route.suggestedNextRoles,
      executionPlan: route.executionPlan,
    }
  }

  resolveFromDelegation(
    roleId: AgentRoleId | null,
    delegation: AgentDelegationContract | null | undefined,
  ): ResolvedTaskRoute {
    if (delegation) {
      const workflowType = this.resolveWorkflowTypeForRole(delegation.targetRoleId)
      return {
        workflowType,
        expectedOutput: delegation.expectedOutput,
        suggestedNextRoles: delegation.canDelegateFurther
          ? this.resolveSuggestedNextRoles(delegation.targetRoleId, workflowType)
          : [],
        executionPlan: this.resolveExecutionPlan(delegation.targetRoleId, workflowType),
      }
    }

    return this.resolveForRole(roleId, null)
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
    const statusById = new Map(plan.map((step) => [step.id, step.status]))

    return plan.map((step) => ({
      ...step,
      actionable:
        (step.status === 'pending' || step.status === 'running')
        && step.dependsOn.every((dependencyId) => {
          const dependencyStatus = statusById.get(dependencyId)
          return dependencyStatus === 'completed' || dependencyStatus === 'skipped'
        }),
    }))
  }

  findFirstActionableSelfStep(
    plan: ExecutionTaskPlanStep[],
    roleId: AgentRoleId | null,
  ): ExecutionTaskPlanStep | null {
    if (!roleId) {
      return null
    }

    return this.refreshExecutionPlan(plan).find((step) =>
      step.mode === 'self'
      && step.roleId === roleId
      && step.actionable
      && step.status === 'pending'
    ) ?? null
  }

  resolveRecommendedAction(task: ExecutionTaskRecord): ExecutionTaskRecommendedAction | null {
    const plan = this.refreshExecutionPlan(task.executionPlan)
    if (!plan.length) {
      return null
    }

    const actionableDelegatedStep = this.selectPreferredActionableDelegatedStep(plan)
    if (actionableDelegatedStep) {
      return {
        kind: 'delegate',
        planStepId: actionableDelegatedStep.id,
        roleId: actionableDelegatedStep.roleId,
        title: actionableDelegatedStep.title,
        objective: actionableDelegatedStep.objective,
        blockingStepIds: [],
      }
    }

    const actionableSelfStep = plan.find((step) =>
      step.mode === 'self'
      && step.actionable
      && (step.status === 'pending' || step.status === 'running')
    )
    if (actionableSelfStep) {
      return {
        kind: 'self',
        planStepId: actionableSelfStep.id,
        roleId: actionableSelfStep.roleId,
        title: actionableSelfStep.title,
        objective: actionableSelfStep.objective,
        blockingStepIds: [],
      }
    }

    const pendingStep = plan.find((step) =>
      step.status === 'pending' || step.status === 'delegated' || step.status === 'running'
    )
    if (pendingStep) {
      return {
        kind: 'wait',
        planStepId: pendingStep.id,
        roleId: pendingStep.roleId,
        title: pendingStep.title,
        objective: pendingStep.objective,
        blockingStepIds: pendingStep.dependsOn,
      }
    }

    const completedOrSkipped = plan.every((step) =>
      step.status === 'completed' || step.status === 'skipped'
    )
    if (completedOrSkipped) {
      return {
        kind: 'done',
        planStepId: null,
        roleId: task.roleId,
        title: '当前节点已完成',
        objective: '该任务节点的计划步骤已经全部结束。',
        blockingStepIds: [],
      }
    }

    return null
  }

  resolveExecutionAdvice(task: ExecutionTaskRecord): ExecutionTaskExecutionAdvice | null {
    const recommendedAction = this.resolveRecommendedAction(task)
    if (!recommendedAction) {
      return null
    }

    switch (recommendedAction.kind) {
      case 'self':
        return {
          mode: 'auto-continue',
          planStepId: recommendedAction.planStepId,
          roleId: recommendedAction.roleId,
          title: recommendedAction.title,
          objective: recommendedAction.objective,
          reason: '当前节点还有可由当前角色继续推进的步骤。',
          blockingStepIds: [],
        }
      case 'delegate':
        return {
          mode: 'prompt-delegation',
          planStepId: recommendedAction.planStepId,
          roleId: recommendedAction.roleId,
          title: recommendedAction.title,
          objective: recommendedAction.objective,
          reason: '当前节点下一步应派发给下游角色处理。',
          blockingStepIds: [],
        }
      case 'wait':
        return {
          mode: 'wait',
          planStepId: recommendedAction.planStepId,
          roleId: recommendedAction.roleId,
          title: recommendedAction.title,
          objective: recommendedAction.objective,
          reason: '当前节点仍在等待前置步骤完成。',
          blockingStepIds: recommendedAction.blockingStepIds,
        }
      case 'done':
        return {
          mode: 'completed',
          planStepId: recommendedAction.planStepId,
          roleId: recommendedAction.roleId,
          title: recommendedAction.title,
          objective: recommendedAction.objective,
          reason: '当前节点的执行计划已经全部完成。',
          blockingStepIds: [],
        }
    }
  }

  private resolveForRole(
    roleId: AgentRoleId | null,
    preferredWorkflow: WorkflowType | null,
  ): ResolvedTaskRoute {
    const workflowType = preferredWorkflow ?? this.resolveWorkflowTypeForRole(roleId)
    const executionPlan = this.resolveExecutionPlan(roleId, workflowType)

    return {
      workflowType,
      expectedOutput: this.resolveExpectedOutputForRole(roleId),
      suggestedNextRoles: this.resolveSuggestedNextRoles(roleId, workflowType),
      executionPlan,
    }
  }

  private resolveWorkflowTypeForRole(roleId: AgentRoleId | null): WorkflowType | null {
    switch (roleId) {
      case 'chat':
        return 'chat'
      case 'architect':
        return 'architecture-task'
      case 'coder':
        return 'coding-task'
      case 'operator':
      case 'browser':
        return 'system-task'
      default:
        return null
    }
  }

  private resolveExpectedOutputForRole(
    roleId: AgentRoleId | null,
  ): AgentRoleExpectedOutputKind | null {
    switch (roleId) {
      case 'chat':
        return 'conversation'
      case 'architect':
        return 'plan'
      case 'coder':
        return 'implementation'
      case 'operator':
      case 'browser':
        return 'task-result'
      default:
        return null
    }
  }

  private resolveSuggestedNextRoles(
    roleId: AgentRoleId | null,
    workflowType: WorkflowType | null,
  ): AgentRoleId[] {
    if (roleId === 'architect' || workflowType === 'architecture-task') {
      return ['operator', 'coder', 'browser']
    }

    if (roleId === 'chat' || workflowType === 'chat') {
      return ['operator', 'architect', 'coder', 'browser']
    }

    return []
  }

  private resolveExecutionPlan(
    roleId: AgentRoleId | null,
    workflowType: WorkflowType | null,
  ): ExecutionTaskPlanStep[] {
    const step = (input: ExecutionTaskPlanStep): ExecutionTaskPlanStep => input
    const plan: ExecutionTaskPlanStep[] = (() => {
    switch (workflowType) {
      case 'architecture-task':
        return [
          step({
            id: 'architect-plan',
            title: '架构拆解',
            roleId: 'architect',
            objective: '拆解复杂任务，定义子任务边界和期望产出。',
            kind: 'synthesize',
            mode: 'self',
            required: true,
            dependsOn: [],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
          step({
            id: 'operator-prepare',
            title: '上下文准备',
            roleId: 'operator',
            objective: '补齐桌面信息、工作区信息或运行前置条件。',
            kind: 'prepare',
            mode: 'delegated',
            required: false,
            dependsOn: ['architect-plan'],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
          step({
            id: 'coder-implement',
            title: '实现与验证',
            roleId: 'coder',
            objective: '完成代码实现、检查与验证。',
            kind: 'implement',
            mode: 'delegated',
            required: true,
            dependsOn: ['architect-plan'],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
          step({
            id: 'architect-summarize',
            title: '结果组装',
            roleId: 'architect',
            objective: '汇总子任务结果并形成统一答复。',
            kind: 'synthesize',
            mode: 'self',
            required: true,
            dependsOn: ['coder-implement'],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
        ]
      case 'coding-task':
        return [
          step({
            id: 'coder-implement',
            title: '实现与验证',
            roleId: 'coder',
            objective: '检查代码、完成修改并运行必要验证。',
            kind: 'implement',
            mode: 'self',
            required: true,
            dependsOn: [],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
        ]
      case 'system-task':
        return [
          step({
            id: roleId === 'browser' ? 'browser-inspect' : 'operator-execute',
            title: roleId === 'browser' ? '检查浏览器页面' : '执行系统任务',
            roleId: roleId === 'browser' ? 'browser' : 'operator',
            objective: roleId === 'browser'
              ? '打开或检查目标页面，整理页面状态、截图或阻塞点。'
              : '完成系统环境检查、路径/应用处理或工作区管理。',
            kind: 'prepare',
            mode: 'self',
            required: true,
            dependsOn: [],
            actionable: false,
            status: 'pending',
            taskId: null,
            updatedAt: null,
          }),
        ]
      case 'chat':
      default:
        return roleId
          ? [
            step({
              id: `${roleId}-respond`,
              title: '直接响应',
              roleId,
              objective: '基于当前上下文直接生成答复。',
              kind: 'respond',
              mode: 'self',
              required: true,
              dependsOn: [],
              actionable: false,
              status: 'pending',
              taskId: null,
              updatedAt: null,
            }),
          ]
          : []
    }
    })()

    return this.refreshExecutionPlan(plan)
  }

  private selectPlanStepId(
    currentTask: ExecutionTaskRecord | null,
    targetRoleId: AgentRoleId,
  ): string | null {
    const pendingStep = this.refreshExecutionPlan(currentTask?.executionPlan ?? []).find((step) =>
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

    const actionableRoles = this.refreshExecutionPlan(currentTask.executionPlan)
      .filter((step) => step.mode === 'delegated' && step.actionable && step.status === 'pending')
      .map((step) => step.roleId)

    return actionableRoles.length
      ? actionableRoles
      : currentTask.suggestedNextRoles
  }

  private selectPreferredActionableDelegatedStep(
    plan: ExecutionTaskPlanStep[],
  ): ExecutionTaskPlanStep | null {
    const actionableSteps = plan.filter((step) =>
      step.mode === 'delegated'
      && step.actionable
      && step.status === 'pending'
    )

    if (!actionableSteps.length) {
      return null
    }

    return actionableSteps
      .sort((left, right) => {
        if (left.required !== right.required) {
          return left.required ? -1 : 1
        }

        return plan.findIndex((step) => step.id === left.id)
          - plan.findIndex((step) => step.id === right.id)
      })[0] ?? null
  }
}

export {
  ExecutionRoutingCoordinator,
  type DelegationValidationResult,
  type ResolvedTaskRoute,
}
