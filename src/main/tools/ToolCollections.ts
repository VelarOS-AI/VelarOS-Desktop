import { expandWorkspaceBundleInCategoryList } from '@velaros/agent-runtime'
import { browserTools } from '@velaros/browser-tools'
import { knowledgeTools, memoryRecallTools, memoryTools } from '@velaros/memory-knowledge'
import { officeTools } from '@velaros/office-tools'
import { systemTools } from '@velaros/system-tools'
import {
  workspaceEditTools,
  workspaceExecuteTools,
  workspaceInspectTools,
} from '@velaros/workspace-tools'

import type { ToolCategoryId } from '@shared/types'
import { AppError } from '@shared/error'

import { builtinTools } from './collections/builtin/Collection'
import { richOutputTools, webTools } from './collections/richOutput/Collection'
import { widgetTools } from './collections/Widget'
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
  general: {
    ...builtinTools,
    ...widgetTools,
    ...richOutputTools,
  },
  web: webTools,
  browser: browserTools,
  memory: {
    ...memoryTools,
    ...memoryRecallTools,
  },
  knowledge: knowledgeTools,
  office: officeTools,
  'system-control': systemTools,
  /** 虚拟 bundle：无直接挂载工具，由 expandWorkspaceBundleInCategoryList 映射到三个子类。 */
  workspace: {},
  'workspace-inspect': workspaceInspectTools,
  'workspace-edit': workspaceEditTools,
  'workspace-execute': workspaceExecuteTools,
} satisfies Record<ToolCategoryId, ToolCollection>

/**
 * 个别工具的类别覆盖。
 *
 * 有些工具由某个集合导出，但产品上希望归到另一个类别展示/授权，就在这里收口。
 */
const ToolCategoryOverrides: Partial<Record<string, ToolCategoryId>> = {
  // 来自 system-control 集合，但属于工作区检索能力
  global_search: 'workspace-inspect',
  get_git_commits: 'workspace-inspect',
  // 来自 system-control 集合，但是核心工作区导航，保留在 general
  manage_workspace_roots: 'general',
}

/** 根据覆盖表解析工具最终类别；没有覆盖时使用集合所属类别。 */
function resolveToolCategoryId(
  toolName: string,
  fallbackCategoryId: ToolCategoryId
): ToolCategoryId {
  return ToolCategoryOverrides[toolName] ?? fallbackCategoryId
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

  expandWorkspaceBundleInCategoryList(categories).forEach((categoryId) => {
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
