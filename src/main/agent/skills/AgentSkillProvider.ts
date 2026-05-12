import type { AgentRoleId, AgentSkillDescriptor, AgentSkillSourceKind } from '@shared/types'

/**
 * Agent 技能定义。
 * - 继承 AgentSkillDescriptor（id / label / roleIds / priority / sourceKind / sourceId），
 *   增加完整 markdown 内容（注入 system prompt 时使用）。
 * - sourceKind = 'builtin' 时由 BuiltInRoleSkillProvider 注册，始终启用；
 *   其他来源（如 ConfigSkillProvider）必须显式选中才会注入。
 */
interface AgentSkillDefinition extends AgentSkillDescriptor {
  markdown: string
}

/**
 * AgentSkillProvider — 技能提供方接口。
 *
 * 实现方负责按当前运行状态生成可用的技能列表；上层 AgentSkillRepository
 * 会按角色聚合并按 priority + id 稳定排序，多个 provider 同 id 时后者覆盖。
 *
 * `listSkills` 收敛为 `readonly AgentSkillDefinition[]`：
 *  - 上层会做缓存（基于 `getVersion()` invalidate），iterator 会破坏缓存语义；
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
  provider: Pick<AgentSkillProvider, 'id' | 'kind'>
  roleIds: AgentRoleId[]
  priority?: number
  markdown: string
}): AgentSkillDefinition {
  return {
    id: args.id,
    label: args.label,
    sourceKind: args.provider.kind,
    sourceId: args.provider.id,
    roleIds: args.roleIds,
    priority: args.priority ?? 100,
    markdown: args.markdown.trim(),
  }
}

export { createSkillDefinition }
export type { AgentSkillDefinition, AgentSkillProvider }
