import { getSpaceDescriptor } from '../spaces/spaceDescriptors'
import type { ToolCategoryId } from '../types/tool'

import { WorkspaceSpaceKind } from './workspaceSpaces'

type ToolSpaceCategoryScope =
  | 'shared'
  | 'system'
  | 'project'
  | 'browser'
  | 'virtual'
type ToolSpaceCategoryTier = 'resident' | 'space-base' | 'space-extension' | 'on-demand'
type ToolSpaceCategoryDenyReason =
  | 'space-mismatch'
  | 'space-denied'
  | 'missing-project-workspace'
  | 'virtual-category'

interface ToolSpaceCategoryRule {
  categoryId: ToolCategoryId
  scope: ToolSpaceCategoryScope
  tier: ToolSpaceCategoryTier
  defaultIn?: readonly WorkspaceSpaceKind[]
  deniedIn?: readonly WorkspaceSpaceKind[]
  expandsTo?: readonly ToolCategoryId[]
  requiresProjectRoot?: boolean
  parentCategoryId?: ToolCategoryId
}

interface ToolSpaceRuntimeState {
  activeSpace: WorkspaceSpaceKind
  hasProjectWorkspace: boolean
}

interface ToolSpaceCategoryDecision {
  allowed: boolean
  reason: Nullable<ToolSpaceCategoryDenyReason>
}

interface GetDefaultToolCategoriesForSpaceOptions {
  includeShared?: boolean
}

const WorkspaceBundleMemberIds: ToolCategoryId[] = [
  'workspace-inspect',
  'workspace-edit',
  'workspace-execute',
]
const WorkspaceBundleMemberIdSet = new Set<ToolCategoryId>(WorkspaceBundleMemberIds)

const ToolSpaceConcreteCategoryOrder: ToolCategoryId[] = [
  'general',
  'web',
  'browser',
  'memory',
  'knowledge',
  'office',
  'system-control',
  'computer-control',
  'scheduling',
  ...WorkspaceBundleMemberIds,
  'code-intelligence',
]

const ToolSpaceCategoryRules = {
  general: {
    categoryId: 'general',
    scope: 'shared',
    tier: 'resident',
  },
  web: {
    categoryId: 'web',
    scope: 'shared',
    tier: 'on-demand',
    // web 搜索显式请求时仍是 shared 能力；system space 启动时默认常驻，
    // 避免当前事实类任务先走一轮 tool-space 换入。
    defaultIn: [WorkspaceSpaceKind.System],
    deniedIn: [WorkspaceSpaceKind.Browser],
  },
  browser: {
    categoryId: 'browser',
    scope: 'browser',
    tier: 'space-base',
  },
  memory: {
    categoryId: 'memory',
    scope: 'shared',
    tier: 'on-demand',
  },
  knowledge: {
    categoryId: 'knowledge',
    scope: 'shared',
    tier: 'on-demand',
  },
  office: {
    categoryId: 'office',
    // Office 是日常工作区的显式扩展能力：项目和浏览器空间既不展示入口，
    // 运行时也不能通过旧草稿、恢复状态或 tool-space 切换重新启用。
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  },
  'system-control': {
    categoryId: 'system-control',
    scope: 'system',
    tier: 'space-base',
  },
  'computer-control': {
    // OS 级桌面控制归属 system space，但它是显式开启的扩展能力，
    // 不是空间基础工具；进入 system space 时不能自动启用。
    categoryId: 'computer-control',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  },
  scheduling: {
    // 定时任务管理只属于系统工作区，其他工作区完全隔离（不发卡、不可 tool_replace 换入）。
    // 作为 system 空间的可选扩展：进入系统空间不自动启用，需 agent 显式按 capability 一类激活。
    categoryId: 'scheduling',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  },
  workspace: {
    categoryId: 'workspace',
    scope: 'virtual',
    tier: 'space-base',
    expandsTo: WorkspaceBundleMemberIds,
    requiresProjectRoot: true,
  },
  'workspace-inspect': {
    categoryId: 'workspace-inspect',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'workspace',
  },
  'workspace-edit': {
    categoryId: 'workspace-edit',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'workspace',
  },
  'workspace-execute': {
    categoryId: 'workspace-execute',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'workspace',
  },
  'code-intelligence': {
    categoryId: 'code-intelligence',
    scope: 'project',
    tier: 'space-extension',
    requiresProjectRoot: true,
    parentCategoryId: 'workspace',
  },
} as const satisfies Record<ToolCategoryId, ToolSpaceCategoryRule>

function getToolSpaceCategoryRule(categoryId: ToolCategoryId): ToolSpaceCategoryRule {
  return ToolSpaceCategoryRules[categoryId]
}

function categoryScopeToWorkspaceSpace(
  scope: ToolSpaceCategoryScope
): Nullable<WorkspaceSpaceKind> {
  switch (scope) {
    case 'system':
      return WorkspaceSpaceKind.System
    case 'project':
      return WorkspaceSpaceKind.Project
    case 'browser':
      return WorkspaceSpaceKind.Browser
    default:
      return null
  }
}

function uniqueToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  return [...new Set(categories)]
}

function expandToolSpaceCategoryList(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const categoryId of categories) {
    const rule = getToolSpaceCategoryRule(categoryId)
    const expandedCategories = rule.expandsTo ?? [categoryId]
    for (const expandedCategoryId of expandedCategories) {
      if (!seen.has(expandedCategoryId)) {
        seen.add(expandedCategoryId)
        result.push(expandedCategoryId)
      }
    }
  }

  return result
}

function isWorkspaceBundleMemberCategory(categoryId: ToolCategoryId): boolean {
  return WorkspaceBundleMemberIdSet.has(categoryId)
}

function collapseToolSpaceCategoryList(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const categoryId of categories) {
    const collapsedCategoryId = isWorkspaceBundleMemberCategory(categoryId)
      ? 'workspace'
      : categoryId
    if (!seen.has(collapsedCategoryId)) {
      seen.add(collapsedCategoryId)
      result.push(collapsedCategoryId)
    }
  }

  return result
}

function canUseToolCategoryInSpace(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): ToolSpaceCategoryDecision {
  const rule = getToolSpaceCategoryRule(categoryId)

  if (rule.deniedIn?.includes(state.activeSpace)) return { allowed: false, reason: 'space-denied' }

  if (rule.requiresProjectRoot && !state.hasProjectWorkspace)
    return { allowed: false, reason: 'missing-project-workspace' }

  if (rule.scope === 'virtual') return { allowed: false, reason: 'virtual-category' }

  const owningSpace = categoryScopeToWorkspaceSpace(rule.scope)
  if (owningSpace && owningSpace !== state.activeSpace)
    return { allowed: false, reason: 'space-mismatch' }

  return { allowed: true, reason: null }
}

/**
 * 该分类是否因「并列工作区隔离」而对当前空间隐藏。
 *
 * 三套并列工作区（项目/浏览器/系统）各自的工具禁止在其他工作区暴露。判定：
 * 1. 分类归属某个具体空间（project/system/browser）且不是当前激活空间 → 隔离；
 * 2. 需要项目 root 的虚拟聚合页（如 `workspace` 总开关）在非项目空间 → 隔离。
 *
 * 与 `canUseToolCategoryInSpace` 的区别：这里只回答「是否跨工作区隐藏」，不掺杂
 * deniedIn / missing-root / virtual 的可用性细节——发现层据此「整类不发卡」，是
 * 用户确认的「完全隔离、不做 bootstrap 引导」语义的单一真值。
 */
function isToolCategoryHiddenByWorkspaceIsolation(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): boolean {
  const rule = getToolSpaceCategoryRule(categoryId)
  const owningSpace = categoryScopeToWorkspaceSpace(rule.scope)
  if (owningSpace && owningSpace !== state.activeSpace) return true
  // 空间可组装（宪章 §2）：需要项目根的分类只在绑定根的空间可见，读 descriptor.binding。
  if (rule.requiresProjectRoot && getSpaceDescriptor(state.activeSpace).binding !== 'root')
    return true

  return false
}

function filterToolCategoriesForSpace(
  categories: readonly ToolCategoryId[],
  state: ToolSpaceRuntimeState
): ToolCategoryId[] {
  return expandToolSpaceCategoryList(categories).filter(
    (categoryId) => canUseToolCategoryInSpace(categoryId, state).allowed
  )
}

function getToolSpaceCategoriesByScope(scope: ToolSpaceCategoryScope): ToolCategoryId[] {
  return ToolSpaceConcreteCategoryOrder.filter(
    (categoryId) => getToolSpaceCategoryRule(categoryId).scope === scope
  )
}

function isCategoryDefaultForSpace(
  rule: ToolSpaceCategoryRule,
  space: WorkspaceSpaceKind,
  includeShared: boolean
): boolean {
  if (rule.deniedIn?.includes(space)) return false
  if (rule.defaultIn?.includes(space)) return true
  if (includeShared && rule.scope === 'shared' && rule.tier === 'resident') return true
  return categoryScopeToWorkspaceSpace(rule.scope) === space && rule.tier === 'space-base'
}

function getDefaultToolCategoriesForSpace(
  space: WorkspaceSpaceKind,
  options: GetDefaultToolCategoriesForSpaceOptions = {}
): ToolCategoryId[] {
  const includeShared = options.includeShared ?? true
  const categories = ToolSpaceConcreteCategoryOrder.filter((categoryId) => {
    const rule = getToolSpaceCategoryRule(categoryId)
    return isCategoryDefaultForSpace(rule, space, includeShared)
  })

  return uniqueToolCategories(categories)
}

function getToolCategoriesDisabledBySpaceSwitch(space: WorkspaceSpaceKind): ToolCategoryId[] {
  return ToolSpaceConcreteCategoryOrder.filter(
    (categoryId) =>
      !canUseToolCategoryInSpace(categoryId, {
        activeSpace: space,
        hasProjectWorkspace: getSpaceDescriptor(space).binding === 'root',
      }).allowed
  )
}

function isToolCategoryOwnedBySpace(
  categoryId: ToolCategoryId,
  space: WorkspaceSpaceKind
): boolean {
  return categoryScopeToWorkspaceSpace(getToolSpaceCategoryRule(categoryId).scope) === space
}

function toolCategoryRequiresProjectRoot(categoryId: ToolCategoryId): boolean {
  return !!getToolSpaceCategoryRule(categoryId).requiresProjectRoot
}

export {
  canUseToolCategoryInSpace,
  collapseToolSpaceCategoryList,
  expandToolSpaceCategoryList,
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
  getToolCategoriesDisabledBySpaceSwitch,
  getToolSpaceCategoriesByScope,
  getToolSpaceCategoryRule,
  isToolCategoryHiddenByWorkspaceIsolation,
  isToolCategoryOwnedBySpace,
  isWorkspaceBundleMemberCategory,
  toolCategoryRequiresProjectRoot,
  ToolSpaceCategoryRules,
  WorkspaceBundleMemberIds,
}
export type {
  GetDefaultToolCategoriesForSpaceOptions,
  ToolSpaceCategoryDecision,
  ToolSpaceCategoryDenyReason,
  ToolSpaceCategoryRule,
  ToolSpaceCategoryScope,
  ToolSpaceCategoryTier,
  ToolSpaceRuntimeState,
}
