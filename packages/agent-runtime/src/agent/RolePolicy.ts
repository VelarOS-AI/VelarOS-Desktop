import { AllToolCategories } from '@velaros/core/constants/toolCategories'
import { getToolSpaceCategoriesByScope } from '@velaros/core/constants/toolSpacePolicy'
import { logRuntime } from '@velaros/core/logger'
import type { AgentRoleId, ToolCategoryId } from '@velaros/core/types'

import { isToolCategoryAvailable } from '../tools/access-policy'

import type { AgentRoleDefinition } from './RoleTypes'

const ProjectToolCategorySet = new Set<ToolCategoryId>(getToolSpaceCategoriesByScope('project'))

interface AgentRoleToolCategoryResolver {
  getToolCategoryId(toolName: string): ToolCategoryId
}

/** 角色策略：按工作区、浏览器模式和工具分类计算角色可用能力。 */
class AgentRolePolicy {
  private readonly log = logRuntime.tag('AgentRolePolicy')

  constructor(private readonly categoryResolver: AgentRoleToolCategoryResolver) {}

  /** 判断角色是否满足当前工作区条件。 */
  public matchesWorkspacePolicy(role: AgentRoleDefinition, hasWorkspaceRoot: boolean): boolean {
    if (role.workspacePolicy === 'require') return hasWorkspaceRoot

    return true
  }

  /** 从角色声明的工具里过滤出当前上下文真正可用的工具。 */
  public buildAllowedTools(
    role: AgentRoleDefinition,
    options: {
      browserModeActive: boolean
      hasWorkspaceRoot: boolean
      knownToolNames: string[]
    }
  ): string[] {
    const knownTools = new Set(options.knownToolNames)
    const rawToolNames = role.toolNames

    return rawToolNames.filter((toolName) => {
      // 角色定义里可能引用了未注册/插件缺失的工具，直接过滤掉。
      if (!knownTools.has(toolName)) return false

      try {
        // 工具分类可根据角色、browser mode、workspace root 动态隐藏。
        return isToolCategoryAvailable(this.categoryResolver.getToolCategoryId(toolName), {
          roleId: role.id,
          browserModeActive: options.browserModeActive,
          hasWorkspaceRoot: options.hasWorkspaceRoot,
        })
      } catch (error) {
        this.log.debug('构建允许工具列表时工具类别不可用', {
          roleId: role.id,
          toolName,
          error,
        })
        // 未知分类映射不阻断工具，避免新工具尚未补全映射时完全不可用。
        return true
      }
    })
  }

  /** 从工具名反推启用分类，并按 ToolCatalog 中的顺序稳定排序。 */
  public getEnabledCategories(toolNames: string[]): ToolCategoryId[] {
    const categories = new Set<ToolCategoryId>()

    toolNames.forEach((toolName) => {
      try {
        categories.add(this.categoryResolver.getToolCategoryId(toolName))
      } catch (error) {
        this.log.debug('收集启用类别时工具类别不可用', {
          toolName,
          error,
        })
        // ignore unknown tool mapping
      }
    })

    return [...categories].sort(
      (left, right) => AllToolCategories.indexOf(left) - AllToolCategories.indexOf(right)
    )
  }

  /** 判断该角色是否需要额外收集代码/工作区上下文。 */
  public usesCodingContext(
    roleId: AgentRoleId,
    enabledToolCategories: ToolCategoryId[],
    hasWorkspaceRoot: boolean,
    browserModeActive = false
  ): boolean {
    return (
      roleId !== 'chat' &&
      !browserModeActive &&
      hasWorkspaceRoot &&
      enabledToolCategories.some((categoryId) => ProjectToolCategorySet.has(categoryId))
    )
  }
}

export { AgentRolePolicy }
export type { AgentRoleToolCategoryResolver }
