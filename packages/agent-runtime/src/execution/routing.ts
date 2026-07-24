import type {
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  AgentTurnRouteIdentity,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStep,
  ExecutionTaskRecommendedAction,
  ExecutionTaskRecord,
  StreamTurnContextPayload,
  WorkflowType,
} from '@velaros/core/types'

import { ExecPlanState } from './plan-state'
import type { ResolvedTaskRoute } from './routing-types'

class ExecWorkflowRoute {
  constructor(private readonly planStateHelper = new ExecPlanState()) {}

  public resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    return this.resolveFromRouteIdentity(resolveTurnRouteIdentity(payload))
  }

  public resolveFromRouteIdentity(identity: AgentTurnRouteIdentity): ResolvedTaskRoute {
    const route = this.resolveForRole(identity.roleId, identity.workflowType)

    return {
      workflowType: identity.workflowType ?? route.workflowType,
      expectedOutput: identity.expectedOutput ?? route.expectedOutput,
      suggestedNextRoles: route.suggestedNextRoles,
      executionPlan: route.executionPlan,
    }
  }

  public resolveForRole(
    roleId: Nullable<AgentRoleId>,
    preferredWorkflow: Nullable<WorkflowType>,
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

  public resolveWorkflowTypeForRole(roleId: Nullable<AgentRoleId>): Nullable<WorkflowType> {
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

  public resolveExpectedOutputForRole(
    roleId: Nullable<AgentRoleId>,
  ): Nullable<AgentRoleExpectedOutputKind> {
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

  public resolveSuggestedNextRoles(
    roleId: Nullable<AgentRoleId>,
    workflowType: Nullable<WorkflowType>,
  ): AgentRoleId[] {
    if (roleId === 'architect' || workflowType === 'architecture-task') return ['operator', 'coder', 'browser']

    if (roleId === 'chat' || workflowType === 'chat') return ['operator', 'architect', 'coder', 'browser']

    return []
  }

  public resolveExecutionPlan(
    roleId: Nullable<AgentRoleId>,
    workflowType: Nullable<WorkflowType>,
  ): ExecutionTaskPlanStep[] {
    // 所有 workflow 默认步骤都是 scaffold 来源:一旦模型经 update_plan 写了 manual 步骤,
    // 角色 turn 的 scaffold 合并就不得覆盖它(见 plan-ledger.mergeExecutionPlan)。
    const step = (input: ExecutionTaskPlanStep): ExecutionTaskPlanStep => ({
      origin: 'scaffold',
      ...input,
    })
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

    return this.planStateHelper.refreshExecutionPlan(plan)
  }
}

/**
 * 执行路由协调器。
 *
 * 根据当前角色和 turn context，决定本任务的 workflowType、期望产出、
 * 下游建议角色以及默认执行计划。
 */
class ExecRouting {
  private readonly planStateHelper: ExecPlanState
  private readonly workflowRouteHelper: ExecWorkflowRoute

  constructor() {
    this.planStateHelper = new ExecPlanState()
    this.workflowRouteHelper = new ExecWorkflowRoute(this.planStateHelper)
  }

  public resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    return this.resolveFromRouteIdentity(resolveTurnRouteIdentity(payload))
  }

  public resolveFromRouteIdentity(identity: AgentTurnRouteIdentity): ResolvedTaskRoute {
    return this.workflowRouteHelper.resolveFromRouteIdentity(identity)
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
}

function resolveTurnRouteIdentity(
  payload: Pick<StreamTurnContextPayload, 'roleId' | 'workflowType' | 'roleExpectedOutput'>
): AgentTurnRouteIdentity {
  return {
    roleId: payload.roleId,
    workflowType: payload.workflowType,
    expectedOutput: payload.roleExpectedOutput,
  }
}

export {
  ExecRouting,
  ExecRouting as ExecutionRoutingCoordinator,
  ExecWorkflowRoute as ExecutionWorkflowRouteHelper,
  ExecWorkflowRoute,
  type ResolvedTaskRoute,
  resolveTurnRouteIdentity,
}
