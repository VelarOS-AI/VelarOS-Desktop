import type { AgentRoleId } from '@velaros/core/types'

import { type AgentRolePolicy } from './RolePolicy'
import type { AgentRoleDefinition, ResolveAgentRoleOptions, WorkflowType } from './RoleTypes'

interface RoutedAgentRoleResult {
  /** 选中的角色定义。 */
  role: AgentRoleDefinition
  /** 选择/回退原因，写入调试信息。 */
  routeNote: string
  /** 角色主 workflow。 */
  workflowType: WorkflowType
}

/** 角色路由器：根据锁定角色和工作区策略选择基础角色。 */
class AgentRoleRouter {
  constructor(private readonly policy: AgentRolePolicy) {}

  /** 解析基础角色。当前策略偏保守：优先锁定角色，其次 chat/operator 回退。 */
  public resolveBaseRole(
    roleMap: Map<AgentRoleId, AgentRoleDefinition>,
    options: ResolveAgentRoleOptions
  ): RoutedAgentRoleResult {
    // chat 是默认入口；如果不存在则使用 operator 兜底。
    const initialRole = roleMap.get('chat') ?? roleMap.get('operator')!
    const lockedRole = options.lockedRoleId ? ((<T,>(value: T) => (isPresent(value) ? value : null))(roleMap.get(options.lockedRoleId))) : null

    if (lockedRole && this.policy.matchesWorkspacePolicy(lockedRole, options.hasWorkspaceRoot)) {
      // Team worker/子 Agent 可锁定角色，只要工作区策略允许就直接采用。
      return {
        role: lockedRole,
        workflowType: this.resolveWorkflowForRole(lockedRole),
        routeNote: `固定角色：${lockedRole.label}`,
      }
    }

    if (this.policy.matchesWorkspacePolicy(initialRole, options.hasWorkspaceRoot)) {
      // 未锁定角色时使用默认入口角色。
      return {
        role: initialRole,
        workflowType: this.resolveWorkflowForRole(initialRole),
        routeNote: `初始角色：${initialRole.label}`,
      }
    }

    // 默认角色不满足工作区策略时，寻找可用的保守回退角色。
    const fallbackRole =
      roleMap.get('chat') ??
      roleMap.get('operator') ??
      [...roleMap.values()].find((role) =>
        this.policy.matchesWorkspacePolicy(role, options.hasWorkspaceRoot)
      ) ??
      initialRole
    return {
      role: fallbackRole,
      workflowType: this.resolveWorkflowForRole(fallbackRole),
      routeNote: `初始角色不可用，回退到：${fallbackRole.label}`,
    }
  }

  /** 角色 workflowTypes 的第一个值是主 workflow；没有时回退到 chat。 */
  private resolveWorkflowForRole(
    role: AgentRoleDefinition,
    preferredWorkflow?: WorkflowType
  ): WorkflowType {
    const primaryWorkflow = role.workflowTypes[0]
    if (primaryWorkflow) {
      return primaryWorkflow
    }

    return preferredWorkflow ?? 'chat'
  }
}

export { AgentRoleRouter }
export type { RoutedAgentRoleResult }
