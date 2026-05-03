import type {
  ToolAvailabilityScope,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolProviderKind,
} from '@shared/types'
import type { ToolCategoryId } from '@shared/types'
import type { ToolContext, VelaTool } from '../ToolTypes'
import { ToolCategoryDefinitions } from '../ToolCatalog'
import { isToolCategoryAvailable } from './ToolAccessPolicy'
import { getRequiredPromptFeatureForTool, isOfficePromptFeature } from './PromptFeatureToolAccess'

type AnyVelaTool = VelaTool<any>

interface RegisteredTool {
  categoryId: ToolCategoryId
  providerId?: string
  providerKind?: ToolProviderKind
  tool: AnyVelaTool
}

type RegisteredToolMap = Map<string, RegisteredTool>

class ToolRegistryHelper {
  isCategoryAvailable(ctx: ToolContext, categoryId: ToolCategoryId): boolean {
    return isToolCategoryAvailable(categoryId, {
      roleId: ctx.role.id,
      browserModeActive: ctx.isBrowserModeActive(),
      hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
    })
  }

  listAvailableEntries(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled',
  ): Array<[string, RegisteredTool]> {
    const entries: Array<[string, RegisteredTool]> = []

    for (const [name, entry] of registry) {
      if (allowList && !allowList.includes(name)) {
        continue
      }

      if (!this.isCategoryAvailable(ctx, entry.categoryId)) {
        continue
      }

      if (!ctx.isToolSystemEnabled(name)) {
        continue
      }

      if (entry.tool.isAvailable && !entry.tool.isAvailable(ctx)) {
        continue
      }

      if (scope === 'enabled') {
        if (!ctx.codingSession.hasToolCategoryAccess(entry.categoryId)) {
          continue
        }

        if (!this.hasRequiredPromptFeature(ctx, name, entry.categoryId)) {
          continue
        }
      }

      const missing = entry.tool.permissions.filter((permission) => !ctx.grantedPermissions.has(permission))
      if (missing.length) {
        continue
      }

      entries.push([name, entry])
    }

    return entries
  }

  private hasRequiredPromptFeature(
    ctx: ToolContext,
    toolName: string,
    categoryId: ToolCategoryId
  ): boolean {
    const requiredPromptFeature = getRequiredPromptFeatureForTool(toolName, categoryId)
    if (!requiredPromptFeature) {
      return true
    }

    const hasPromptFeatureAccess = ctx.codingSession.hasPromptFeatureAccess
    if (!hasPromptFeatureAccess) {
      return true
    }

    if (hasPromptFeatureAccess(requiredPromptFeature)) {
      return true
    }

    return isOfficePromptFeature(requiredPromptFeature) && hasPromptFeatureAccess('office')
  }

  listAvailable(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled',
  ): ToolDescriptor[] {
    return this.listAvailableEntries(registry, ctx, allowList, scope).map(([name, entry]) => ({
      name,
      description: entry.tool.description,
      permissions: entry.tool.permissions,
      categoryId: entry.categoryId,
      systemEnabled: true,
      providerId: entry.providerId,
      providerKind: entry.providerKind,
    }))
  }

  listCategories(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled',
  ): ToolCategoryOverview[] {
    const grouped = new Map<ToolCategoryId, ToolDescriptor[]>()

    this.listAvailable(registry, ctx, allowList, scope).forEach((tool) => {
      const existing = grouped.get(tool.categoryId) ?? []
      existing.push(tool)
      grouped.set(tool.categoryId, existing)
    })

    return Object.values(ToolCategoryDefinitions)
      .map((category) => {
        const tools = (grouped.get(category.id) ?? []).sort((left, right) => left.name.localeCompare(right.name))
        return {
          category,
          enabled: !!tools.length && ctx.codingSession.hasToolCategoryAccess(category.id),
          tools,
        }
      })
      .filter((entry) => !!entry.tools.length)
  }

  getOverviewWithDisabledTools(
    registry: RegisteredToolMap,
    disabledToolNames: string[],
  ): ToolCategoryOverview[] {
    const disabledTools = new Set(disabledToolNames)
    const grouped = new Map<ToolCategoryId, ToolDescriptor[]>()

    for (const [name, entry] of registry) {
      const bucket = grouped.get(entry.categoryId) ?? []
      bucket.push({
        name,
        description: entry.tool.description,
        permissions: entry.tool.permissions,
        categoryId: entry.categoryId,
        systemEnabled: !disabledTools.has(name),
        providerId: entry.providerId,
        providerKind: entry.providerKind,
      })
      grouped.set(entry.categoryId, bucket)
    }

    return Object.values(ToolCategoryDefinitions).map((category) => {
      const tools = (grouped.get(category.id) ?? []).sort((left, right) => left.name.localeCompare(right.name))
      return {
        category,
        enabled: category.defaultEnabled && tools.some((tool) => tool.systemEnabled),
        tools,
      }
    })
  }
}

export { ToolRegistryHelper }
export type { RegisteredTool }
