import { browserTools } from '@velaros/browser-tools'
import { computerTools } from '@velaros/computer-tools'
import { getToolMetadataCategoryId } from '@velaros/core/constants/toolMetadataCatalog'
import { expandToolSpaceCategoryList } from '@velaros/core/constants/toolSpacePolicy'
import { AppError } from '@velaros/core/error'
import type { ToolCategoryId } from '@velaros/core/types'
import { knowledgeTools, memoryTools } from '@velaros/memory'
import { officeTools } from '@velaros/office-tools'
import { systemProjectTools, systemTools } from '@velaros/system-tools'

import { builtinTools } from './collections/builtin/Collection'
import { scheduledTaskManagementTools } from './collections/builtin/ScheduledTask.tool'
import { richOutputTools, webTools } from './collections/richOutput/Collection'
import { widgetTools } from './collections/Widget.tool'
import {
  codeIntelligenceWorkspaceTools,
  workspaceEditTools,
  workspaceExecuteTools,
  workspaceInspectTools,
} from './collections/workspace/Collection'
import { structureToolDescriptionsForCategory } from './ToolDescription'
import type { ToolContext, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolCollection = Record<string, AnyVelaTool>

/**
 * 桌面控制（computer-control）是插件式能力：必须由用户显式开启 `computer-use` 插件后才
 * 运行态可用，与 office 一致。否则 agent 能用 tool_replace 自行换入并执行 OS 级操作
 * （移动鼠标/键盘输入/截屏）。这里给每个 computer 工具挂上 isAvailable 门控——feature 未开
 * 时整类不进运行态目录，发现层显示为需用户动作、tool_replace 拒绝自助启用。
 */
function gateCollectionByPromptFeature(
  collection: ToolCollection,
  feature: Parameters<ToolContext['codingSession']['hasPromptFeatureAccess']>[0]
): ToolCollection {
  return Object.fromEntries(
    Object.entries(collection).map(([name, tool]) => [
      name,
      { ...tool, isAvailable: (ctx: ToolContext) => ctx.codingSession.hasPromptFeatureAccess(feature) },
    ])
  )
}

/**
 * 内置工具归属的唯一事实来源。
 *
 * 角色 allow-list、类别查询、工具面板统计都会从这个 map 派生，新增工具时应优先
 * 放到这里对应类别，而不是在其他模块手写重复映射。
 */
const ToolCollectionsByCategory = {
  general: {
    ...builtinTools,
    ...widgetTools,
    ...richOutputTools,
  },
  web: webTools,
  browser: browserTools,
  memory: memoryTools,
  knowledge: knowledgeTools,
  office: officeTools,
  'system-control': { ...systemTools, ...systemProjectTools },
  'computer-control': gateCollectionByPromptFeature(computerTools, 'computer-use'),
  scheduling: structureToolDescriptionsForCategory(scheduledTaskManagementTools, 'scheduling'),
  /** 虚拟 bundle：无直接挂载工具，由 expandToolSpaceCategoryList 映射到三个子类。 */
  workspace: {},
  'workspace-inspect': workspaceInspectTools,
  'workspace-edit': workspaceEditTools,
  'workspace-execute': workspaceExecuteTools,
  'code-intelligence': codeIntelligenceWorkspaceTools,
} satisfies Record<ToolCategoryId, ToolCollection>

/** 根据核心 metadata 解析工具最终类别；没有覆盖时使用集合所属类别。 */
function resolveToolCategoryId(
  toolName: string,
  fallbackCategoryId: ToolCategoryId
): ToolCategoryId {
  return getToolMetadataCategoryId(toolName) ?? fallbackCategoryId
}

/** 先为每个类别建 Set，后续扫描工具集合时避免重名工具重复进入列表。 */
const ToolCategoryNameSets = Object.fromEntries(
  Object.keys(ToolCollectionsByCategory).map((categoryId) => [categoryId, new Set<string>()])
) as Record<ToolCategoryId, Set<string>>

// 扫描所有集合，按最终类别把工具名收集起来。
Object.entries(ToolCollectionsByCategory).forEach(([categoryId, tools]) => {
  Object.keys(tools).forEach((toolName) => {
    ToolCategoryNameSets[resolveToolCategoryId(toolName, categoryId as ToolCategoryId)].add(
      toolName
    )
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

/** provider 注册内置工具时使用的扁平集合列表。 */
const AllToolCollections = Object.entries(ToolCollectionsByCategory).map(([categoryId, tools]) => ({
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
    ToolCategoryToolNames[categoryId].forEach((toolName) => {
      toolNames.add(toolName)
    })
  })

  return [...toolNames]
}

export {
  AllToolCollections,
  getToolCategoryId,
  getToolNamesForCategories,
  resolveToolCategoryId,
  ToolCategoryToolNames,
  ToolCollectionsByCategory,
}
