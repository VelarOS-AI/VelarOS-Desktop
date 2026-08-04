import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  canUseToolCategoryInSpace,
  expandToolSpaceCategoryList,
} from '@shared/capabilities/DesktopToolSpacePolicy'

import { hasProjectWorkspace } from './DesktopToolResidency'

interface DesktopAgentSurfaceCategoryInput {
  readonly categories: readonly ToolCategoryId[]
  readonly scope: WorkspaceSpaceKind
  readonly allowedCategories: LooseOptional<readonly ToolCategoryId[]>
  readonly isGameModActive: boolean
}

function expandDesktopAgentSurfaceAllowedCategories(
  allowedCategories: LooseOptional<readonly ToolCategoryId[]>
): ToolCategoryId[] | undefined {
  return allowedCategories ? expandToolSpaceCategoryList(allowedCategories) : undefined
}

/**
 * 把 Surface 的虚拟类别（system / project）与空间能力规则收敛成具体运行类别。
 * 待选集合和 allow-list 必须对称展开，否则“允许 system”会反而拒掉它的全部成员。
 */
function filterDesktopAgentSurfaceCategories(
  input: DesktopAgentSurfaceCategoryInput
): ToolCategoryId[] {
  const expandedAllowedCategories = expandDesktopAgentSurfaceAllowedCategories(
    input.allowedCategories
  )
  const allowedCategorySet = expandedAllowedCategories
    ? new Set(expandedAllowedCategories)
    : null
  return expandToolSpaceCategoryList(input.categories).filter(
    (categoryId) =>
      (categoryId !== 'game' || input.isGameModActive) &&
      (!allowedCategorySet || allowedCategorySet.has(categoryId)) &&
      canUseToolCategoryInSpace(categoryId, {
        activeSpace: input.scope,
        hasProjectWorkspace: hasProjectWorkspace(input.scope),
      }).allowed
  )
}

export {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
}
