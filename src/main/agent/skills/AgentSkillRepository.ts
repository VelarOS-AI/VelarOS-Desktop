import type { AgentRoleId, AgentSkillDescriptor } from '@shared/types'

import type { AgentSkillDefinition, AgentSkillProvider } from './AgentSkillProvider'

/**
 * AgentSkillRepository — 聚合内置与用户配置的 Agent 技能，按角色生成可注入的 Markdown 段。
 *
 * 技能合并规则：
 *  - 多个 provider 注册同 id 的技能时，后注册者覆盖先注册者（reload 顺序按 providers 数组）。
 *  - builtin 技能始终启用；非 builtin 技能（如 ConfigSkillProvider）必须出现在 selectedSkillIds 才会注入。
 *  - 输出按 priority 升序 + id 字母序排序，保证 prompt 结构稳定，利于缓存。
 *
 * 每次 listSkillsForRole / getSkillMarkdownForRole 都会 reload，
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

  public listSkillsForRole(roleId: AgentRoleId, selectedSkillIds: string[] = []): AgentSkillDescriptor[] {
    this.reloadIfNeeded()
    return this.getDefinitionsForRole(roleId, selectedSkillIds).map((skill) =>
      this.toDescriptor(skill)
    )
  }

  public getSkillMarkdownForRole(roleId: AgentRoleId, selectedSkillIds: string[] = []): string {
    this.reloadIfNeeded()
    return this.getDefinitionsForRole(roleId, selectedSkillIds)
      .map((skill) => skill.markdown.trim())
      .filter(Boolean)
      .join('\n\n')
  }

  /**
   * 只在任一 provider 的 getVersion 发生变化时 reload。
   *
   * 这是 hot path 优化：之前每次 listSkillsForRole/getSkillMarkdownForRole 都
   * 会无条件 reload，对 ConfigSkillProvider 之类需要 JSON 序列化的 provider
   * 是不必要的开销。Provider 没实现 getVersion 时保留旧的“总是 reload”行为。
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
      if (current[i] == null || current[i] !== this.lastProviderVersions[i]) {
        this.reload()
        return
      }
    }
  }

  private snapshotProviderVersions(): Array<Nullable<string>> {
    return this.providers.map((provider) => (<T,>(value: T) => (isPresent(value) ? value : null))(provider.getVersion?.()))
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
