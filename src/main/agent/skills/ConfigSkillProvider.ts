import type { ConfigService } from '../../config/Service'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'

class ConfigSkillProvider implements AgentSkillProvider {
  readonly id = 'system-config-skills'
  readonly kind: AgentSkillProvider['kind'] = 'global'
  readonly label = 'Configured skills'

  constructor(private readonly configService: Pick<ConfigService, 'systemConfig'>) {}

  public listSkills(): AgentSkillDefinition[] {
    return this.configService.systemConfig.skills.entries
      .filter((skill) => skill.enabled && !skill.markdown.isBlank)
      .map((skill) =>
        createSkillDefinition({
          id: skill.id,
          label: skill.label,
          provider: this,
          roleIds: skill.roleIds,
          priority: skill.priority,
          markdown: skill.markdown,
        })
      )
  }
}

export { ConfigSkillProvider }
