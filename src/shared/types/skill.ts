import type { AgentRoleId } from './system'

export type AgentSkillSourceKind = 'builtin' | 'global' | 'project' | 'plugin'

export interface AgentSkillDescriptor {
  id: string
  label: string
  sourceKind: AgentSkillSourceKind
  sourceId: string
  roleIds: AgentRoleId[]
  priority: number
}
