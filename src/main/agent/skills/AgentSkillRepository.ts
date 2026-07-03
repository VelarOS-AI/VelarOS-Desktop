import type { AgentRoleId, AgentSkillDescriptor } from '@velaros/core/types'

import type { AgentSkillDefinition, AgentSkillProvider } from './AgentSkillProvider'

/**
 * 智能体技能仓库：聚合内置与文件式技能，按角色生成可注入的文档段。
 *
 * 技能合并规则：
 *  - 多个供应方注册同一技能时，后注册者覆盖先注册者，重载顺序按供应方数组。
 *  - 可见性（Claude Code 同款）：descriptor 对角色始终可见、全文可随时 tool_read 按需读取；
 *    但**全文注入系统提示**仍需内置身份或出现在已选技能集合里（/ 手动选中）。
 *  - 输出按优先级升序加标识字母序排序，保证提示结构稳定，利于缓存。
 *
 * 每次按角色列出技能或读取技能文档时都会重载，
 * 这是 trade-off：用户在运行时调整技能配置可以即时生效，代价是 hot path 上有少量重复构建。
 */
class AgentSkillRepository {
  private readonly skillsById = new Map<string, AgentSkillDefinition>()
  private readonly roleSkillIds = new Map<AgentRoleId, Set<string>>()
  /**
   * 上次 reload 时各 provider 的版本快照。Provider 不提供 getVersion() 视为
   * “永远变化”，repository 会退回每次都 reload 的旧行为。
   */
  private lastProviderVersions: Nullable<Array<LooseOptional<string>>> = null

  constructor(private readonly providers: AgentSkillProvider[]) {
    this.reload()
  }

  public reload(): void {
    this.skillsById.clear()
    this.roleSkillIds.clear()

    for (const provider of this.providers) {
      for (const skill of provider.listSkills()) {
        this.register(skill)
      }
    }

    this.lastProviderVersions = this.snapshotProviderVersions()
  }

  /** 角色可见的技能 descriptor（不含全文）；不按选中过滤，模型据此按需 tool_read。 */
  public listSkillsForRole(
    roleId: AgentRoleId,
    _selectedSkillIds: string[] = []
  ): AgentSkillDescriptor[] {
    this.reloadIfNeeded()
    return this.getDefinitionsForRole(roleId).map((skill) => this.toDescriptor(skill))
  }

  /** 注入系统提示的全文：内置技能始终注入，其余需被 / 选中。 */
  public getSkillMarkdownForRole(roleId: AgentRoleId, selectedSkillIds: string[] = []): string {
    this.reloadIfNeeded()
    const selected = new Set(selectedSkillIds.map((id) => id.trim()).filter(Boolean))
    return this.getDefinitionsForRole(roleId)
      .filter((skill) => skill.sourceKind === 'builtin' || selected.has(skill.id))
      .map((skill) => skill.markdown.trim())
      .filter(Boolean)
      .join('\n\n')
  }

  /** 按需读取单个技能全文（tool_read skill:<id>）；角色可见即可读，不要求选中。 */
  public readSkillForRole(
    roleId: AgentRoleId,
    skillId: string,
    _selectedSkillIds: string[] = []
  ): Nullable<AgentSkillDefinition> {
    this.reloadIfNeeded()
    const normalizedId = skillId.trim()
    if (!normalizedId) return null

    const skill = this.getDefinitionsForRole(roleId).find(
      (candidate) => candidate.id === normalizedId
    )
    return skill ? { ...skill } : null
  }

  /**
   * 只在任一供应方版本发生变化时重载。
   *
   * 这是热路径优化：之前每次读取技能都会无条件重载，
   * 对需要序列化配置的供应方是不必要的开销。供应方没实现版本接口时保留旧的“总是重载”行为。
   */
  private reloadIfNeeded(): void {
    if (!this.lastProviderVersions) {
      this.reload()
      return
    }
    const current = this.snapshotProviderVersions()
    if (current.length !== this.lastProviderVersions.length) {
      this.reload()
      return
    }
    for (let i = 0; i < current.length; i += 1) {
      // 任一 provider 没实现 getVersion 时（null），强制 reload；
      // 这样新增 provider 的接入方默认是“即时生效”的保守语义。
      if (!isPresent(current[i]) || current[i] !== this.lastProviderVersions[i]) {
        this.reload()
        return
      }
    }
  }

  private snapshotProviderVersions(): Array<Nullable<string>> {
    return this.providers.map((provider) => toNullable(provider.getVersion?.()))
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

  private getDefinitionsForRole(roleId: AgentRoleId): AgentSkillDefinition[] {
    return [...(this.roleSkillIds.get(roleId) ?? [])]
      .map((skillId) => this.skillsById.get(skillId))
      .filter((skill): skill is AgentSkillDefinition => !!skill)
      .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id))
  }

  private toDescriptor(skill: AgentSkillDefinition): AgentSkillDescriptor {
    const { markdown: _markdown, ...descriptor } = skill
    return descriptor
  }
}

export { AgentSkillRepository }
