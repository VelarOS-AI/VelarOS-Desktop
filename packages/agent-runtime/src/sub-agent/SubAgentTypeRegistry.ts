// 域：子 Agent 类型运行配置解析（内置类型查 SubAgentTypeDescriptor 单表 + 自定义 agent
// base+覆盖项叠加）。B4 收敛：旧「三重分类学」（SubAgentTypeId→workerType 映射表 →
// roleId / routeCategory 两个 switch 中转 + workerPhase switch + 只读/写租约/提示词散表）
// 已整体收进 @velaros/core/constants/subAgent 的描述符单表，本文件只剩查表与自定义叠加。
import type {
  CustomSubAgentDefinition,
  SubAgentTypeDescriptor,
  SubAgentTypeId,
} from '@velaros/core/constants/subAgent'
import { getSubAgentTypeDescriptor } from '@velaros/core/constants/subAgent'

/** 派发链消费的类型运行配置：内置类型 = 描述符逐字段视图；自定义 agent 附加覆盖身份。 */
interface ResolvedSubAgentTypeConfig extends Omit<SubAgentTypeDescriptor, 'id'> {
  /** 类型身份键（描述符 id 在派发链上的既有字段名）。 */
  subagentType: SubAgentTypeId
  /** 文件式自定义 agent id；内置类型派发时缺席。 */
  customAgentId?: string
  /** 自定义 agent 展示名；内置类型派发时缺席。 */
  customAgentName?: string
}

/** 内置类型运行配置 = 描述符单表查询（描述符 → 派发链视图的唯一转换器）。 */
function resolveSubAgentTypeConfig(subagentType: SubAgentTypeId): ResolvedSubAgentTypeConfig {
  const { id, ...faces } = getSubAgentTypeDescriptor(subagentType)
  return { subagentType: id, ...faces }
}

/**
 * 从文件式自定义 agent 定义解析运行配置：路由/角色/阶段/写租约全部沿用 base 内置类型，
 * 自定义只覆盖工具分类、只读默认值，并把正文提示词追加在 base promptAppend 之后
 * （base 的安全边界文案先行，自定义提示词不能顶掉它）。
 */
function resolveCustomSubAgentTypeConfig(
  definition: CustomSubAgentDefinition
): ResolvedSubAgentTypeConfig {
  const base = resolveSubAgentTypeConfig(definition.base)
  const promptAppend = [base.promptAppend, definition.promptMarkdown.trim() || null]
    .filter(Boolean)
    .join('\n\n')
  return {
    ...base,
    toolCategories: definition.toolCategories ?? base.toolCategories,
    readonlyDefault: definition.readonly ?? base.readonlyDefault,
    promptAppend: promptAppend || null,
    customAgentId: definition.id,
    customAgentName: definition.name,
  }
}

export { resolveCustomSubAgentTypeConfig, resolveSubAgentTypeConfig }
export type { ResolvedSubAgentTypeConfig }
