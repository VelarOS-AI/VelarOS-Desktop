import type { ToolCategoryId } from '@velaros-ai/core/types'

import { getSpaceDescriptor, type SpaceToolScope } from './DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

type ToolSpaceCategoryScope = 'shared' | 'system' | 'project' | 'browser' | 'game' | 'virtual'
type ToolSpaceCategoryTier = 'resident' | 'space-base' | 'space-extension' | 'on-demand'
type ToolSpaceCategoryDenyReason =
  'space-mismatch' | 'space-denied' | 'missing-project-workspace' | 'virtual-category'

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
  'game',
  'memory',
  'knowledge',
  'office',
  'system-control',
  'computer-control',
  'scheduling',
  ...WorkspaceBundleMemberIds,
  'code-intelligence',
]

/**
 * Desktop 产品组装策略。
 *
 * Kernel 只接触不透明的能力和类别标识；各独立能力在此声明允许暴露的 Desktop 表面。
 */
const ToolSpaceCategoryRules: Record<ToolCategoryId, ToolSpaceCategoryRule> = {
  general: {
    categoryId: 'general',
    scope: 'shared',
    tier: 'resident',
  },
  web: {
    categoryId: 'web',
    scope: 'shared',
    tier: 'on-demand',
    defaultIn: [Scope.System],
    deniedIn: [Scope.Browser],
  },
  browser: {
    categoryId: 'browser',
    scope: 'browser',
    tier: 'space-base',
  },
  game: {
    categoryId: 'game',
    scope: 'game',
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
    categoryId: 'computer-control',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system-control',
  },
  scheduling: {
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
}

/**
 * 类别档为**空集**的空间工具档。
 *
 * `engine` 空间的执行体是外部 agent（自带工具、自管上下文），Velar 侧一个类别都不注入——
 * 包括 `shared` 常驻档。判定入口一票否决而不是给每条规则补 `deniedIn`：后者要求每个新增类别
 * 都记得排除 engine，忘一次就是「Velar 工具零注入」这条判决的静默破口。
 *
 * 与 {@link ToolSpaceCategoryScope} 的关系：那个联合里**刻意没有** `engine` 成员——没有任何
 * 类别归 engine 所有，所以「空集」不需要一张空表来表达，只需要这道门。
 */
const VelarToolFreeSpaceToolScopes: ReadonlySet<SpaceToolScope> = new Set<SpaceToolScope>([
  'engine',
])

function isVelarToolFreeSpace(space: WorkspaceSpaceKind): boolean {
  return VelarToolFreeSpaceToolScopes.has(getSpaceDescriptor(space).toolScope)
}

function getToolSpaceCategoryRule(categoryId: ToolCategoryId): ToolSpaceCategoryRule {
  return ToolSpaceCategoryRules[categoryId]
}

function categoryScopeToWorkspaceSpace(
  scope: ToolSpaceCategoryScope
): Nullable<WorkspaceSpaceKind> {
  switch (scope) {
    case 'system':
      return Scope.System
    case 'project':
      return Scope.Project
    case 'browser':
      return Scope.Browser
    case 'game':
      return Scope.Game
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
      if (seen.has(expandedCategoryId)) continue
      seen.add(expandedCategoryId)
      result.push(expandedCategoryId)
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
    if (seen.has(collapsedCategoryId)) continue
    seen.add(collapsedCategoryId)
    result.push(collapsedCategoryId)
  }

  return result
}

function canUseToolCategoryInSpace(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): ToolSpaceCategoryDecision {
  if (isVelarToolFreeSpace(state.activeSpace)) return { allowed: false, reason: 'space-denied' }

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
 * 暴露面隔离：这个类别在当前运行态下**根本不该出现在工具清单里**。
 *
 * 与 {@link canUseToolCategoryInSpace} 的分工：那个答"能不能用"（带拒绝原因，给诊断用），
 * 这个答"看不看得见"（给 ToolRegistry 剥工具面用）。两者对同一条前提必须给同一个答案——
 * 曾经不是：`requiresProjectRoot` 这一条在"能不能用"侧读运行态 `hasProjectWorkspace`，在
 * "看不看得见"侧却读 descriptor 的 `binding` 声明。于是**绑根空间但根没真的绑上**时（headless
 * 建的无根 project 会话），ws_* 整族照常暴露：执行根回落到会话 scratch 目录、授权层按
 * executionRoot 覆盖放行，模型以为在改项目文件，实际在改一个隐藏临时目录——**「假装干完了」
 * 比报错坏得多**。判据统一读运行态后，无根即整族隐身；重新绑根的逃生门（`workspace_*` 属
 * `general` 常驻档，不受本函数约束）仍在，所以失败方向是可自愈的。
 */
function isToolCategoryHiddenByWorkspaceIsolation(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): boolean {
  if (isVelarToolFreeSpace(state.activeSpace)) return true

  const rule = getToolSpaceCategoryRule(categoryId)
  const owningSpace = categoryScopeToWorkspaceSpace(rule.scope)
  if (owningSpace && owningSpace !== state.activeSpace) return true
  if (rule.requiresProjectRoot && !state.hasProjectWorkspace) return true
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
  if (isVelarToolFreeSpace(space)) return false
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
  return uniqueToolCategories(
    ToolSpaceConcreteCategoryOrder.filter((categoryId) =>
      isCategoryDefaultForSpace(getToolSpaceCategoryRule(categoryId), space, includeShared)
    )
  )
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
  isVelarToolFreeSpace,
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
