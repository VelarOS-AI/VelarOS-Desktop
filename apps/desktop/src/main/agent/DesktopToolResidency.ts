import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import type { DesktopToolResidencyMark } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  isWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import {
  ResidentCommonToolNames,
  ResidentControlToolNames,
} from '@shared/capabilities/DesktopResidentTools'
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
    residentToolNames: [
      ...new Set([
        ...ResidentControlToolNames,
        ...ResidentCommonToolNames,
        ...residentModTools,
      ]),
    ],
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

/**
 * 把三层常驻名单摊平成「工具名 → 常驻归属」，供设置页工具目录标注。
 *
 * 与 {@link resolveDesktopToolResidency} 同源但回答的问题不同：那边答「这一轮请求带哪些
 * schema」，会被空间、类别隔离和运行态可用性裁一遍；这里答「这个工具**声明**在哪儿常驻」，
 * 因此刻意不做任何可用性过滤——目录展示的是声明面，掺进运行态会让同一个工具在不同时刻
 * 显示成不同结论。
 *
 * 只收录能对上 Desktop 空间枚举的空间 id：`resolveDesktopToolResidency` 也是按空间枚举判等
 * 取配方的，一个对不上的空间 id 在运行期永远不会生效，标出来等于骗人。
 */
function describeDesktopToolResidency(
  modSurface: Nullable<AgentModSurfaceSnapshot>
): Record<string, DesktopToolResidencyMark> {
  const spacesByToolName = new Map<string, WorkspaceSpaceKind[]>()
  for (const space of modSurface?.spaces ?? []) {
    if (!isWorkspaceSpaceKind(space.id)) continue
    for (const toolName of space.residentToolNames ?? []) {
      const spaces = spacesByToolName.get(toolName) ?? []
      spaces.push(space.id)
      spacesByToolName.set(toolName, spaces)
    }
  }

  const marks: Record<string, DesktopToolResidencyMark> = {}
  for (const toolName of [...ResidentControlToolNames, ...ResidentCommonToolNames]) {
    marks[toolName] = { global: true, spaces: [] }
  }
  for (const [toolName, spaces] of spacesByToolName) {
    // 全局常驻已经覆盖每个空间，再列空间只会让徽标自相矛盾。
    if (marks[toolName]?.global) continue
    marks[toolName] = { global: false, spaces }
  }

  return marks
}

export { describeDesktopToolResidency, hasProjectWorkspace, resolveDesktopToolResidency }
