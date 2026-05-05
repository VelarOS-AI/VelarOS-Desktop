import type { AgentRoleId } from '@shared/types'

export const AgentSkillRoleIds = [
  'chat',
  'operator',
  'architect',
  'browser',
  'coder',
  'solo-agent',
] as const satisfies readonly AgentRoleId[]

export const DefaultAgentSkillRoleId: AgentRoleId = 'solo-agent'
export const DefaultAgentSkillPriority = 100
