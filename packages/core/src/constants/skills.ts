import type { AgentRoleId } from '@velaros/core/types'

export const AgentSkillRoleIds = [
  'chat',
  'operator',
  'architect',
  'browser',
  'coder',
  'primary-agent',
] as const satisfies readonly AgentRoleId[]

export const DefaultAgentSkillPriority = 100
