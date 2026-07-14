import { AgentSkillRoleIds } from '@velaros/core/constants/skills'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'
import type { SkillFileStore } from './SkillFileStore'

/**
 * 用户技能默认排序优先级：故意低于内置 catalog 的 100（priority 升序=靠前）。
 * 用户显式安装的技能承载明确意图，索引 12 条截断时应先于泛化内置技能展示。
 * frontmatter `priority:` 可覆盖。
 */
const UserFileSkillDefaultPriority = 60

const KnownWorkspaceSpaceValues = new Set<string>(Object.values(WorkspaceSpaceKind))

/** frontmatter `spaces: [project, browser]` → 合法的工作区枚举；未知值忽略。 */
function resolveFileSkillSpaces(spaces: readonly string[]): WorkspaceSpaceKind[] {
  return spaces
    .map((space) => space.trim().toLowerCase())
    .filter((space): space is WorkspaceSpaceKind => KnownWorkspaceSpaceValues.has(space))
}

/**
 * 文件式技能供应方：storage/skills 下的 markdown 文件即已安装技能。
 * 对所有角色可见；getVersion 跟随文件指纹，repository 缓存自动失效。
 * frontmatter 支持 spaces/priority/argument-hint——与内置 catalog 平权的触发维度。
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
        priority: record.priority ?? UserFileSkillDefaultPriority,
        markdown: record.markdown,
        enabled: record.enabled,
        workspaceSpaces: resolveFileSkillSpaces(record.spaces),
        argumentHint: record.argumentHint,
        baseDir: record.baseDir,
        resourcePaths: record.resourcePaths,
        allowedTools: record.allowedTools,
      })
    )
  }

  public getVersion(): string {
    return this.store.version()
  }

  public readSkillResource(skill: AgentSkillDefinition, resourcePath: string): Nullable<string> {
    return this.store.readSkillResource(skill.id, resourcePath)
  }
}

export { FileSkillProvider }
