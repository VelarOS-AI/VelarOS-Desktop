import type { ConfigService } from '../../config/Service'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'

/** 从 SystemConfig.skills 读取用户配置技能，供 AgentSkillRepository 与内置技能合并。 */
class ConfigSkillProvider implements AgentSkillProvider {
  readonly id = 'system-config-skills'
  readonly kind: AgentSkillProvider['kind'] = 'global'
  readonly label = '用户配置技能'

  constructor(private readonly configService: Pick<ConfigService, 'systemConfig'>) {}

  public listSkills(): AgentSkillDefinition[] {
    return this.configService.systemConfig.skills.entries
      .filter((skill) => skill.enabled && !skill.markdown.isBlank)
      .map((skill) =>
        createSkillDefinition({
          id: skill.id,
          label: skill.label,
          description: skill.description,
          provider: this,
          roleIds: skill.roleIds,
          priority: skill.priority,
          markdown: skill.markdown,
        })
      )
  }
}

export { ConfigSkillProvider }
