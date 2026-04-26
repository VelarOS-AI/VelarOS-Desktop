import type { AgentRoleId, AgentSkillDescriptor, AgentSkillSourceKind } from '@shared/types'

interface AgentSkillDefinition extends AgentSkillDescriptor {
  markdown: string
}

interface AgentSkillProvider {
  readonly id: string
  readonly kind: AgentSkillSourceKind
  readonly label: string
  listSkills(): Iterable<AgentSkillDefinition>
}

function createSkillDefinition(args: {
  id: string
  label: string
  provider: Pick<AgentSkillProvider, 'id' | 'kind'>
  roleIds: AgentRoleId[]
  priority?: number
  markdown: string
}): AgentSkillDefinition {
  return {
    id: args.id,
    label: args.label,
    sourceKind: args.provider.kind,
    sourceId: args.provider.id,
    roleIds: args.roleIds,
    priority: args.priority ?? 100,
    markdown: args.markdown.trim(),
  }
}

export { createSkillDefinition }
export type { AgentSkillDefinition, AgentSkillProvider }
