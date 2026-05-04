import type { AgentRoleId } from '@shared/types'

export const AgentSkillRoleIds = [
  'chat',
  'operator',
  'architect',
  'browser',
  'coder',
  'single-model-agent',
] as const satisfies readonly AgentRoleId[]

export const DefaultAgentSkillRoleId: AgentRoleId = 'single-model-agent'
export const DefaultAgentSkillPriority = 100
