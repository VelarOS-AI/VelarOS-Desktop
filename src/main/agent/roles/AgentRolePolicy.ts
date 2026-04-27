import type { AgentRoleId, ToolCategoryId } from '@shared/types'
import {
  AllToolCategories,
  isBrowserRestrictedCategory,
  WorkspaceToolCategories,
} from '../../tools/ToolCatalog'
import { getToolCategoryId } from '../../tools/ToolCollections'
import type { AgentRoleDefinition } from './AgentRoleTypes'

class AgentRolePolicy {
  matchesWorkspacePolicy(role: AgentRoleDefinition, hasWorkspaceRoot: boolean): boolean {
    if (role.workspacePolicy === 'require') {
      return hasWorkspaceRoot
    }

    return true
  }

  buildAllowedTools(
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
      if (!knownTools.has(toolName)) {
        return false
      }

      if (options.browserModeActive) {
        try {
          return !isBrowserRestrictedCategory(getToolCategoryId(toolName))
        } catch {
          return true
        }
      }

      if (!options.hasWorkspaceRoot) {
        try {
          return !WorkspaceToolCategories.includes(getToolCategoryId(toolName))
        } catch {
          return true
        }
      }

      return true
    })
  }

  getEnabledCategories(toolNames: string[]): ToolCategoryId[] {
    const categories = new Set<ToolCategoryId>()

    toolNames.forEach((toolName) => {
      try {
        categories.add(getToolCategoryId(toolName))
      } catch {
        // ignore unknown tool mapping
      }
    })

    return [...categories].sort(
      (left, right) => AllToolCategories.indexOf(left) - AllToolCategories.indexOf(right)
    )
  }

  usesCodingContext(
    roleId: AgentRoleId,
    enabledToolCategories: ToolCategoryId[],
    hasWorkspaceRoot: boolean,
    browserModeActive: boolean = false
  ): boolean {
    return (
      roleId !== 'chat' &&
      !browserModeActive &&
      hasWorkspaceRoot &&
      enabledToolCategories.some((categoryId) => WorkspaceToolCategories.includes(categoryId))
    )
  }
}

export { AgentRolePolicy }
