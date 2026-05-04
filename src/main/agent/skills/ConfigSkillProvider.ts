import {
  createSkillDefinition,
  type AgentSkillDefinition,
  type AgentSkillProvider,
} from './AgentSkillProvider'
import type { ConfigService } from '../../services/config/ConfigService'

class ConfigSkillProvider implements AgentSkillProvider {
  readonly id = 'system-config-skills'
  readonly kind: AgentSkillProvider['kind'] = 'global'
  readonly label = 'Configured skills'

  constructor(private readonly configService: Pick<ConfigService, 'getSystemConfig'>) {}

  listSkills(): AgentSkillDefinition[] {
    return this.configService
      .getSystemConfig()
      .skills.entries.filter((skill) => skill.enabled && !skill.markdown.isBlank)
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
