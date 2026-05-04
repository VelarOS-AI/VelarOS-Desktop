import type { AgentRoleId, AgentSkillDescriptor } from '@shared/types'
import type { AgentSkillDefinition, AgentSkillProvider } from './AgentSkillProvider'

class AgentSkillRepository {
  private readonly skillsById = new Map<string, AgentSkillDefinition>()
  private readonly roleSkillIds = new Map<AgentRoleId, Set<string>>()

  constructor(private readonly providers: AgentSkillProvider[]) {
    this.reload()
  }

  reload(): void {
    this.skillsById.clear()
    this.roleSkillIds.clear()

    for (const provider of this.providers) {
      for (const skill of provider.listSkills()) {
        this.register(skill)
      }
    }
  }

  listSkillsForRole(roleId: AgentRoleId, selectedSkillIds: string[] = []): AgentSkillDescriptor[] {
    this.reload()
    return this.getDefinitionsForRole(roleId, selectedSkillIds).map((skill) =>
      this.toDescriptor(skill)
    )
  }

  getSkillMarkdownForRole(roleId: AgentRoleId, selectedSkillIds: string[] = []): string {
    this.reload()
    return this.getDefinitionsForRole(roleId, selectedSkillIds)
      .map((skill) => skill.markdown.trim())
      .filter(Boolean)
      .join('\n\n')
  }

  private register(skill: AgentSkillDefinition): void {
    const normalizedSkill = {
      ...skill,
      markdown: skill.markdown.trim(),
    }
    const existing = this.skillsById.get(normalizedSkill.id)

    if (existing) {
      for (const roleId of existing.roleIds) {
        this.roleSkillIds.get(roleId)?.delete(existing.id)
      }
    }

    this.skillsById.set(normalizedSkill.id, normalizedSkill)
    for (const roleId of normalizedSkill.roleIds) {
      const skillIds = this.roleSkillIds.get(roleId) ?? new Set<string>()
      skillIds.add(normalizedSkill.id)
      this.roleSkillIds.set(roleId, skillIds)
    }
  }

  private getDefinitionsForRole(
    roleId: AgentRoleId,
    selectedSkillIds: string[]
  ): AgentSkillDefinition[] {
    const selected = new Set(selectedSkillIds.map((id) => id.trim()).filter(Boolean))

    return [...(this.roleSkillIds.get(roleId) ?? [])]
      .map((skillId) => this.skillsById.get(skillId))
      .filter((skill): skill is AgentSkillDefinition => !!skill)
      .filter((skill) => skill.sourceKind === 'builtin' || selected.has(skill.id))
      .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id))
  }

  private toDescriptor(skill: AgentSkillDefinition): AgentSkillDescriptor {
    const { markdown: _markdown, ...descriptor } = skill
    return descriptor
  }
}

export { AgentSkillRepository }
