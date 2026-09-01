import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'

import { expandToolSpaceCategoryList } from '@shared/capabilities/DesktopToolSpacePolicy'
import { ComputerUseTools } from '@plugins/computeruse/main/tools/ComputerUse.tool'

import {
  agentControlTools,
  contextControlTools,
  interactionTools,
  planningTools,
} from './collections/builtin/Collection'
import { feedbackTools } from './collections/builtin/ProblemFeedback.tool'
import { richOutputTools } from './collections/richOutput/Collection'
import { widgetTools } from './collections/Widget.tool'
import type { VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolCollection = Record<string, AnyVelaTool>

/**
 * 内置工具归属的唯一事实来源。
 *
 * 角色 allow-list、类别查询、工具面板统计都会从这个 map 派生，新增工具时应优先
 * 放到这里对应类别，而不是在其他模块手写重复映射。
 */
const ToolCollectionsByCategory = {
  /** 工具面换入、子 Agent 派发、后台作业收束。 */
  'agent-control': agentControlTools,
  /** 上下文召回/蒸馏与长期约束。 */
  context: contextControlTools,
  /** 目标、计划与方案评审。 */
  planning: planningTools,
  /** 用户交互与结构化产出。 */
  interaction: {
    ...interactionTools,
    ...feedbackTools,
    ...widgetTools,
    ...richOutputTools,
  },
  // 联网搜索工具由 Web Search Mod 的 manifest + bindings 注册；宿主只保留类别身份。
  web: {},
  // 浏览器七页工具全部由 bundled-official 的 browser mod 注册；这里只登记类别身份，
  // 停用 mod 就整体消失（`isKnownToolCategoryId` 要认得这些 id 才让 mod 声明落地）。
  browser: {},
  'browser-core': {},
  'browser-session': {},
  'browser-observe': {},
  'browser-network': {},
  'browser-events': {},
  'browser-files': {},
  'browser-advanced': {},
  // 长期记忆与项目知识工具由 Memory Mod 贡献；宿主只保留类别身份与空间策略。
  memory: {},
  knowledge: {},
  // Office 工具由 Office Mod 贡献；宿主只保留类别身份与空间策略。
  office: {},
  system: {},
  'system-files': {},
  'system-execution': {},
  'system-processes': {},
  'system-desktop': {},
  // Computer Use 工具由插件 provider 动态注册；这里仅保留类别身份。
  'computer-control': {},
  // 定时任务工具由可选 scheduled-tasks Mod 贡献；宿主只保留类别身份。
  scheduling: {},
  /** 虚拟 bundle：由 Space recipe 展开为 Project 的文件、代码理解、变更和执行职责。 */
  project: {},
  'project-files': {},
  'project-changes': {},
  'project-execution': {},
  'development-code': {},
} satisfies Partial<Record<ToolCategoryId, ToolCollection>>

/**
 * 这个字符串是不是已注册的工具类别。
 *
 * mod 清单里的 `contributes.tools[].categoryId` 是自由字符串（协议层只保证 trim 过），
 * 落进注册表前必须收窄——写错一个字母就该报诊断，而不是静默变成一个没人认识的类别、
 * 于是所有按类别把门的判定（空间隔离 / 会话授权 / 设置页分组）全部失灵。
 */
function isKnownToolCategoryId(value: string): value is ToolCategoryId {
  return Object.hasOwn(ToolCollectionsByCategory, value)
}

/** 先为每个类别建 Set，后续扫描工具集合时避免重名工具重复进入列表。 */
const ToolCategoryNameSets = Object.fromEntries(
  Object.keys(ToolCollectionsByCategory).map((categoryId) => [categoryId, new Set<string>()])
) as Record<ToolCategoryId, Set<string>>

// 插件工具不进入 BuiltinProvider，但角色授权与类别策略必须读取同一份工具对象的名字。
for (const toolName of Object.keys(ComputerUseTools)) {
  ToolCategoryNameSets['computer-control'].add(toolName)
}

// 扫描所有集合，按最终类别把工具名收集起来。
Object.entries(ToolCollectionsByCategory).forEach(([categoryId, tools]) => {
  Object.keys(tools).forEach((toolName) => {
    ToolCategoryNameSets[categoryId as ToolCategoryId].add(toolName)
  })
})
/** category -> 排序后的 toolName 列表，保证 UI/日志输出稳定。 */
const ToolCategoryToolNames = Object.fromEntries(
  Object.entries(ToolCategoryNameSets).map(([categoryId, toolNames]) => [
    categoryId,
    [...toolNames].sort(),
  ])
) as Record<ToolCategoryId, string[]>

/** toolName -> category 的反向索引，运行时可快速定位某个工具所属类别。 */
const ToolCategoryByName = new Map<string, ToolCategoryId>()
Object.entries(ToolCategoryToolNames).forEach(([categoryId, toolNames]) => {
  toolNames.forEach((toolName) => {
    ToolCategoryByName.set(toolName, categoryId as ToolCategoryId)
  })
})

let modToolNames = new Set<string>()

/** 用 Mod Loader 的原子 Surface 更新类别目录；不保留被停用 mod 的旧工具名。 */
function setAgentModToolCatalog(surface: AgentModSurfaceSnapshot): void {
  for (const toolName of modToolNames) ToolCategoryByName.delete(toolName)
  for (const categoryId of Object.keys(ToolCategoryToolNames)) {
    ToolCategoryToolNames[categoryId] = ToolCategoryToolNames[categoryId].filter(
      (toolName) => !modToolNames.has(toolName)
    )
  }

  modToolNames = new Set(Object.keys(surface.tools))
  for (const [toolName, categoryId] of Object.entries(surface.toolCategoryByName)) {
    const names = ToolCategoryToolNames[categoryId] ?? []
    if (!names.includes(toolName)) names.push(toolName)
    names.sort()
    ToolCategoryToolNames[categoryId] = names
    ToolCategoryByName.set(toolName, categoryId)
  }
}

/** provider 注册内置工具时使用的扁平集合列表。 */
const AllToolCollections: Array<{ categoryId: ToolCategoryId; tools: ToolCollection }> =
  Object.entries(ToolCollectionsByCategory).map(([categoryId, tools]) => ({
    categoryId: categoryId as ToolCategoryId,
    tools,
  }))

/** 获取工具类别；如果映射缺失直接抛错，提醒开发者更新 ToolCollectionsByCategory。 */
function getToolCategoryId(toolName: string): ToolCategoryId {
  const categoryId = ToolCategoryByName.get(toolName)
  if (!categoryId) {
    throw new AppError('VALIDATION', `Missing tool category mapping for "${toolName}"`, undefined, {
      toolName,
    })
  }

  return categoryId
}

/** 汇总多个类别下的工具名，用于角色授权和子 Agent 工具裁剪。 */
function getToolNamesForCategories(categories: ToolCategoryId[]): string[] {
  const toolNames = new Set<string>()

  expandToolSpaceCategoryList(categories).forEach((categoryId) => {
    for (const toolName of ToolCategoryToolNames[categoryId] ?? []) {
      toolNames.add(toolName)
    }
  })

  return [...toolNames]
}

export {
  AllToolCollections,
  getToolCategoryId,
  getToolNamesForCategories,
  isKnownToolCategoryId,
  setAgentModToolCatalog,
  ToolCategoryToolNames,
}
