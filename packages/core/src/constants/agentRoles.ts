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
  const nextRoles = BuiltInRoleRouteGraph[roleId as BuiltInAgentRoleId]
  return nextRoles ? [...nextRoles] : []
}
