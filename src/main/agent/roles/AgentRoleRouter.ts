import type { AgentRoleId } from '@shared/types'
import type {
  AgentRoleDefinition,
  ResolveAgentRoleOptions,
  WorkflowType,
} from './AgentRoleTypes'
import { AgentRolePolicy } from './AgentRolePolicy'

interface RoutedAgentRoleResult {
  role: AgentRoleDefinition
  routeNote: string
  workflowType: WorkflowType
}

class AgentRoleRouter {
  constructor(private readonly policy: AgentRolePolicy) {}

  resolveBaseRole(
    roleMap: Map<AgentRoleId, AgentRoleDefinition>,
    options: ResolveAgentRoleOptions,
  ): RoutedAgentRoleResult {
    const initialRole = roleMap.get('chat')
      ?? roleMap.get('operator')!
    const lockedRole = options.lockedRoleId
      ? roleMap.get(options.lockedRoleId) ?? null
      : null

    if (
      lockedRole
      && this.policy.matchesWorkspacePolicy(lockedRole, options.hasWorkspaceRoot)
    ) {
      return {
        role: lockedRole,
        workflowType: this.resolveWorkflowForRole(lockedRole),
        routeNote: `固定角色：${lockedRole.label}`,
      }
    }

    if (this.policy.matchesWorkspacePolicy(initialRole, options.hasWorkspaceRoot)) {
      return {
        role: initialRole,
        workflowType: this.resolveWorkflowForRole(initialRole),
        routeNote: `初始角色：${initialRole.label}`,
      }
    }

    const fallbackRole = roleMap.get('chat')
      ?? roleMap.get('operator')
      ?? [...roleMap.values()].find((role) =>
        this.policy.matchesWorkspacePolicy(role, options.hasWorkspaceRoot)
      )
      ?? initialRole
    return {
      role: fallbackRole,
      workflowType: this.resolveWorkflowForRole(fallbackRole),
      routeNote: `初始角色不可用，回退到：${fallbackRole.label}`,
    }
  }

  private resolveWorkflowForRole(
    role: AgentRoleDefinition,
    preferredWorkflow?: WorkflowType,
  ): WorkflowType {
    const primaryWorkflow = role.workflowTypes[0]
    if (primaryWorkflow) {
      return primaryWorkflow
    }

    return preferredWorkflow ?? 'chat'
  }
}

export { AgentRoleRouter }
