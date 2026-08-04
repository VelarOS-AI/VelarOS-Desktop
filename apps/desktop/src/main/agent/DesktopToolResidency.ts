import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ResidentControlToolNames } from '@shared/capabilities/DesktopResidentTools'
import {
  AllDesktopToolCategoryIds,
  getToolCategoriesDisabledBySpaceSwitch,
  isVelarToolFreeSpace,
} from '@shared/capabilities/DesktopToolSpacePolicy'

interface DesktopToolResidencyInput {
  scope: WorkspaceSpaceKind
  isGameModActive: boolean
  modSurface: Nullable<AgentModSurfaceSnapshot>
  getToolNamesForCategories: (categoryIds: readonly ToolCategoryId[]) => string[]
}

interface DesktopToolResidencyDecision {
  residentToolNames: string[]
  excludedToolNames: string[]
}

/** 空间是否绑定一个可治理的项目根；由 descriptor 语义决定，不枚举具体空间 id。 */
function hasProjectWorkspace(space: WorkspaceSpaceKind): boolean {
  return getSpaceDescriptor(space).binding === 'root'
}

/**
 * 纯工具驻留决策：可用类别负责准入，residentToolNames 只钉住明确常驻的少量 schema。
 * 此模块不得 import 工具实现或 Electron，使每次工具分页变化都能用纯数据测试覆盖。
 */
function resolveDesktopToolResidency(
  input: DesktopToolResidencyInput
): DesktopToolResidencyDecision {
  if (isVelarToolFreeSpace(input.scope))
    return {
      residentToolNames: [],
      excludedToolNames: input.getToolNamesForCategories(AllDesktopToolCategoryIds),
    }

  const recipe = input.modSurface?.spaces.find((space) => space.id === input.scope)
  const modCategoryIds = new Set(Object.keys(input.modSurface?.toolCategories ?? {}))
  const activeModCategoryIds = new Set(recipe?.toolCategoryIds ?? [])
  const residentModTools = recipe?.residentToolNames ?? []
  const allModTools = Object.keys(input.modSurface?.tools ?? {})
  const disabledConcreteCategoryIds = getToolCategoriesDisabledBySpaceSwitch(input.scope)

  return {
    residentToolNames: [...new Set([...ResidentControlToolNames, ...residentModTools])],
    excludedToolNames: [
      ...input.getToolNamesForCategories(
        disabledConcreteCategoryIds.filter((categoryId) => !modCategoryIds.has(categoryId))
      ),
      ...allModTools.filter((toolName) => {
        const categoryId = input.modSurface?.toolCategoryByName[toolName]
        return (
          !!categoryId && modCategoryIds.has(categoryId) && !activeModCategoryIds.has(categoryId)
        )
      }),
    ],
  }
}

export { hasProjectWorkspace, resolveDesktopToolResidency }
