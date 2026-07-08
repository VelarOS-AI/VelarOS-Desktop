import { AgentSkillRoleIds, DefaultAgentSkillPriority } from '@velaros/core/constants/skills'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'
import type { SkillFileStore } from './SkillFileStore'

/**
 * 文件式技能供应方：storage/skills 下的 markdown 文件即已安装技能。
 * 对所有角色可见；getVersion 跟随文件指纹，repository 缓存自动失效。
 */
class FileSkillProvider implements AgentSkillProvider {
  readonly id = 'skill-files'
  readonly kind: AgentSkillProvider['kind'] = 'global'
  readonly label = '技能文件'

  constructor(private readonly store: SkillFileStore) {}

  public listSkills(): AgentSkillDefinition[] {
    return this.store.list().map((record) =>
      createSkillDefinition({
        id: record.id,
        label: record.name,
        description: record.description,
        provider: this,
        roleIds: [...AgentSkillRoleIds],
        priority: DefaultAgentSkillPriority,
        markdown: record.markdown,
        enabled: record.enabled,
      })
    )
  }

  public getVersion(): string {
    return this.store.version()
  }
}

export { FileSkillProvider }
