import type {
  AgentRoleId,
  AgentSkillDescriptor,
  AgentSkillSourceKind,
  ChatPromptFeatureId,
} from '@velaros/core/types'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

/**
 * 智能体技能定义。
 * - 继承技能描述，增加完整文档内容，用于 tool_read 按需读取。
 * - 内置来源由内置角色供应方注册，始终启用；
 *   普通 skill 命中后只注入 skill:<id> 链接，不直接注入全文。
 */
interface AgentSkillDefinition extends AgentSkillDescriptor {
  markdown: string
  /**
   * 是否无需用户选择就注入角色提示词全文。
   *
   * 仅角色身份技能应常驻；系统内置能力型 skill 只应作为可读/可选 skill page 暴露。
   */
  autoInject?: boolean
  /**
   * 哪些 Prompt Feature 开启时命中该技能。
   *
   * 用于 Office、Computer Use 这类用户显式开启的系统能力；命中后只注入 skill:<id> 链接。
   */
  autoInjectPromptFeatures?: readonly ChatPromptFeatureId[]
  /**
   * 技能可见/可触发的工作区范围。
   *
   * 空数组表示通用；指定范围时，列表、tool_read 和自动注入都只在对应工作区生效。
   */
  workspaceSpaces?: readonly WorkspaceSpaceKind[]
}

/**
 * 智能体技能提供方接口。
 *
 * 实现方负责按当前运行状态生成可用的技能列表；上层 AgentSkillRepository
 * 会按角色聚合并按 priority + id 稳定排序，多个 provider 同 id 时后者覆盖。
 *
 * `listSkills` 收敛为 `readonly AgentSkillDefinition[]`：
 *  - 上层会做缓存（基于 `getVersion()` 失效），迭代器会破坏缓存语义；
 *  - 实现方原本返回 Array 也兼容，纯遍历调用方无需改动。
 */
interface AgentSkillProvider {
  readonly id: string
  readonly kind: AgentSkillSourceKind
  readonly label: string
  listSkills(): readonly AgentSkillDefinition[]
  /**
   * 可选的版本号，repository 会用它判断是否需要重新加载技能集合。
   *
   * 返回 string 时必须随技能内容变化而变化（例如 hash 或 SystemConfig 引用），
   * 不实现则视为“总是变化”，repository 退回到每次都 reload 的旧行为。
   */
  getVersion?(): string
}

function createSkillDefinition(args: {
  id: string
  label: string
  description?: string
  provider: Pick<AgentSkillProvider, 'id' | 'kind'>
  roleIds: AgentRoleId[]
  priority?: number
  markdown: string
  autoInject?: boolean
  autoInjectPromptFeatures?: readonly ChatPromptFeatureId[]
  workspaceSpaces?: readonly WorkspaceSpaceKind[]
}): AgentSkillDefinition {
  return {
    id: args.id,
    label: args.label,
    description: args.description,
    sourceKind: args.provider.kind,
    sourceId: args.provider.id,
    roleIds: args.roleIds,
    priority: args.priority ?? 100,
    markdown: args.markdown.trim(),
    autoInject: !!args.autoInject,
    autoInjectPromptFeatures: args.autoInjectPromptFeatures
      ? [...args.autoInjectPromptFeatures]
      : [],
    workspaceSpaces: args.workspaceSpaces ? [...args.workspaceSpaces] : [],
  }
}

export { createSkillDefinition }
export type { AgentSkillDefinition, AgentSkillProvider }
