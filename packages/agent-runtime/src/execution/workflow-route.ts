import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionTaskPlanStep,
  StreamTurnContextPayload,
  WorkflowType,
} from '@velaros/core/types'

import { ExecPlanState } from './plan-state'
import type { ResolvedTaskRoute } from './routing-types'

/**
 * Workflow 路由辅助器。
 *
 * 把“角色 → workflow 类型 → 期望产出 → 默认执行计划 → 下游可委派角色”这条规则链集中维护。
 * 计划模板是硬编码的常量（architecture / coding / system / chat 四类），便于审阅；
 * 真正运行时计划可被 turn context、手动 update_plan 或委派合约覆盖。
 */
class ExecWorkflowRoute {
  constructor(private readonly planStateHelper = new ExecPlanState()) {}

  public resolveFromTurnContext(payload: StreamTurnContextPayload): ResolvedTaskRoute {
    const route = this.resolveForRole(payload.roleId, payload.workflowType)

    return {
      workflowType: payload.workflowType ?? route.workflowType,
      expectedOutput: payload.roleExpectedOutput ?? route.expectedOutput,
      suggestedNextRoles: route.suggestedNextRoles,
      executionPlan: route.executionPlan,
    }
  }

  public resolveFromDelegation(
    roleId: Nullable<AgentRoleId>,
    delegation: LooseOptional<AgentDelegationContract>,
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
    if (roleId === 'architect' || workflowType === 'architecture-task') {
      return ['operator', 'coder', 'browser']
    }

    if (roleId === 'chat' || workflowType === 'chat') {
      return ['operator', 'architect', 'coder', 'browser']
    }

    return []
  }

  public resolveExecutionPlan(
    roleId: Nullable<AgentRoleId>,
    workflowType: Nullable<WorkflowType>,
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

    return this.planStateHelper.refreshExecutionPlan(plan)
  }
}

export { ExecWorkflowRoute }
export { ExecWorkflowRoute as ExecutionWorkflowRouteHelper }
