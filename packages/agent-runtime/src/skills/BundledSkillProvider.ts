import { AgentSkillRoleIds, DefaultAgentSkillPriority } from '@velaros/core/constants/skills'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'
import { isOptionalEnhancementBundledSkill } from './BundledSkillCatalog'
import type { SkillFileStore } from './SkillFileStore'
import { parseFrontmatter } from './SkillFileStore'
import { getSystemSkillCatalog } from './SystemSkillRegistry'

/**
 * 系统内置技能供应方。
 *
 * 这些技能是应用能力的一部分，不落在用户 skills 目录，因此不能被设置页删除。
 * 它们作为 skill page 暴露给所有角色；命中时只注入 skill:<id> 链接，正文由模型按需 tool_read。
 */
class BundledSkillProvider implements AgentSkillProvider {
  readonly id = 'bundled-skills'
  readonly kind: AgentSkillProvider['kind'] = 'builtin'
  readonly label = '系统内置技能'

  constructor(private readonly store?: Pick<SkillFileStore, 'isSkillEnabled' | 'version'>) {}

  public listSkills(): AgentSkillDefinition[] {
    return getSystemSkillCatalog().map((entry) => {
      const { data, body } = parseFrontmatter(entry.content)
      return createSkillDefinition({
        id: entry.id,
        label: data.name?.trim() || entry.id,
        description: data.description?.trim() ?? '',
        provider: this,
        roleIds: [...AgentSkillRoleIds],
        priority: DefaultAgentSkillPriority,
        markdown: body,
        skillKind: 'capability',
        autoInjectPromptFeatures: entry.autoInjectPromptFeatures,
        workspaceSpaces: entry.workspaceSpaces,
        enabled: isOptionalEnhancementBundledSkill(entry)
          ? (this.store?.isSkillEnabled(entry.id) ?? true)
          : true,
        userVisible: isOptionalEnhancementBundledSkill(entry),
      })
    })
  }

  public getVersion(): string {
    const catalogVersion = getSystemSkillCatalog()
      .map((entry) => `${entry.id}:${entry.version}`)
      .join('|')
    return [catalogVersion, this.store?.version() ?? ''].join('|')
  }
}

export { BundledSkillProvider }
