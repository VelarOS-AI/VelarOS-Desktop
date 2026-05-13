import type {
  AgentRoleId,
  BuiltInAgentRoleId,
} from '@velaros/core/types'

export const BuiltInRoleRouteGraph: Record<BuiltInAgentRoleId, BuiltInAgentRoleId[]> = {
  chat: ['operator', 'architect', 'coder', 'browser'],
  operator: ['architect', 'coder', 'browser'],
  architect: ['operator', 'coder', 'browser'],
  coder: ['browser'],
  browser: [],
}

export function getBuiltInNextRoles(roleId: AgentRoleId): AgentRoleId[] {
  if (!(roleId in BuiltInRoleRouteGraph)) {
    return []
  }

  return [...BuiltInRoleRouteGraph[roleId as BuiltInAgentRoleId]]
}
