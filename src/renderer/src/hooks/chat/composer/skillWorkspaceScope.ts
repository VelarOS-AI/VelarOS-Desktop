import type { SkillSummary } from '@velaros-ai/agent/protocol'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import type { WorkspaceSpaceKind } from '../../../../../shared/capabilities/DesktopCapabilityScopes'

interface UserSelectableSkillOptions {
  availableSkillOptions: ChatInputSkillOption[]
  enabledSkillIds: string[]
}

function isSkillAllowedInWorkspace(
  skill: SkillSummary,
  workspaceSpace: WorkspaceSpaceKind
): boolean {
  return skill.capabilityScopes.includes(workspaceSpace)
}

function isUserSelectableSkill(skill: SkillSummary, workspaceSpace: WorkspaceSpaceKind): boolean {
  return skill.systemKind !== 'system-bound' && isSkillAllowedInWorkspace(skill, workspaceSpace)
}

function buildUserSelectableSkillOptions(
  skills: readonly SkillSummary[],
  workspaceSpace: WorkspaceSpaceKind
): UserSelectableSkillOptions {
  const userSelectableSkills = skills.filter((skill) =>
    isUserSelectableSkill(skill, workspaceSpace)
  )
  return {
    enabledSkillIds: userSelectableSkills.map((skill) => skill.id),
    availableSkillOptions: userSelectableSkills.map((skill) => ({
      id: skill.id,
      label: skill.name,
      description: skill.description,
      builtIn: skill.sourceKind === 'builtin',
    })),
  }
}

export { buildUserSelectableSkillOptions }
