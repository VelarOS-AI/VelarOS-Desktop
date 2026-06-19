import type { AgentRoleId } from './system'

export type AgentSkillSourceKind = 'builtin' | 'global' | 'project' | 'plugin'

export interface AgentSkillConfig {
  id: string
  label: string
  description: string
  enabled: boolean
  roleIds: AgentRoleId[]
  priority: number
  markdown: string
  updatedAt: number
}

export interface SystemSkillsConfig {
  entries: AgentSkillConfig[]
}

export interface AgentSkillDescriptor {
  id: string
  label: string
  description?: string
  sourceKind: AgentSkillSourceKind
  sourceId: string
  roleIds: AgentRoleId[]
  priority: number
}
