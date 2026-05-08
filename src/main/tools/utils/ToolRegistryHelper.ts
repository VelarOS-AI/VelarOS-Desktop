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

/** Registry 内部保存的工具元信息。 */
interface RegisteredTool {
  /** 单条注册记录的稳定展示 id；active 记录默认等于工具名。 */
  descriptorId?: string
  /** 工具所属类别，决定默认开关、browser 隔离和工作区依赖。 */
  categoryId: ToolCategoryId
  /** 注册来源 provider id。 */
  providerId?: string
  /** 注册来源 provider 类型。 */
  providerKind?: ToolProviderKind
  /** 注册状态；active 会暴露给模型，overridden 只用于设置页展示。 */
  registrationStatus?: 'active' | 'overridden'
  /** 覆盖它的 provider id，设置页可展示原因。 */
  overriddenByProviderId?: string
  /** 覆盖它的 provider 类型。 */
  overriddenByProviderKind?: ToolProviderKind
  /** 工具定义本体。 */
  tool: AnyVelaTool
}

type RegisteredToolMap = Map<string, RegisteredTool>
type OverriddenToolMap = Map<string, RegisteredTool[]>

/**
 * 工具注册表辅助类。
 *
 * 这里集中处理“某个上下文下哪些工具可见”的过滤规则，ToolRegistry 本身只负责
 * 存储和 provider 生命周期，避免注册表类膨胀。
 */
class ToolRegistryHelper {
  /** 结合角色、browser 模式、工作区 root 判断类别是否可见。 */
  isCategoryAvailable(ctx: ToolContext, categoryId: ToolCategoryId): boolean {
    return isToolCategoryAvailable(categoryId, {
      roleId: ctx.role.id,
      browserModeActive: ctx.isBrowserModeActive(),
      hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
    })
  }

  /**
   * 列出当前上下文可用的 Registry entry。
   *
   * 过滤顺序从便宜到昂贵：allowList -> 类别运行时状态 -> 系统开关 ->
   * 工具自定义可见性 -> session 类别授权/prompt feature -> permission。
   */
  listAvailableEntries(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): Array<[string, RegisteredTool]> {
    const entries: Array<[string, RegisteredTool]> = []

    for (const [name, entry] of registry) {
      // 子 Agent 或特定执行场景可传 allowList 限制工具边界。
      if (allowList && !allowList.includes(name)) {
        continue
      }

      // 类别不可用时整类隐藏，例如没有工作区 root 就隐藏 workspace 工具。
      if (!this.isCategoryAvailable(ctx, entry.categoryId)) {
        continue
      }

      // 设置页可禁用单个工具，这里把禁用项从模型工具列表移除。
      if (!ctx.isToolSystemEnabled(name)) {
        continue
      }

      // 工具可基于上下文做更细判断，例如 browser 未激活时隐藏页面操作。
      if (entry.tool.isAvailable && !entry.tool.isAvailable(ctx)) {
        continue
      }

      if (scope === 'enabled') {
        // enabled 范围需要检查当前 session 是否已打开该类别能力。
        if (!ctx.codingSession.hasToolCategoryAccess(entry.categoryId)) {
          continue
        }

        // 某些插件能力还受 prompt feature 控制，例如 Office 细分类工具。
        if (!this.hasRequiredPromptFeature(ctx, name, entry.categoryId)) {
          continue
        }
      }

      // 权限是最后一道边界；缺少任意声明权限时工具不会暴露给模型。
      const missing = entry.tool.permissions.filter(
        (permission) => !ctx.grantedPermissions.has(permission)
      )
      if (missing.length) {
        continue
      }

      entries.push([name, entry])
    }

    return entries
  }

  /** 检查工具是否满足 prompt feature 要求，Office 总开关可覆盖细分能力。 */
  private hasRequiredPromptFeature(
    ctx: ToolContext,
    toolName: string,
    categoryId: ToolCategoryId
  ): boolean {
    const requiredPromptFeature = getRequiredPromptFeatureForTool(toolName, categoryId)
    if (!requiredPromptFeature) {
      return true
    }

    if (!ctx.codingSession.hasPromptFeatureAccess) {
      return true
    }

    if (ctx.codingSession.hasPromptFeatureAccess(requiredPromptFeature)) {
      return true
    }

    return (
      isOfficePromptFeature(requiredPromptFeature) &&
      ctx.codingSession.hasPromptFeatureAccess('office')
    )
  }

  /** 输出工具 descriptor，供 UI、调试面板和 list_tools 类工具展示。 */
  listAvailable(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolDescriptor[] {
    return this.listAvailableEntries(registry, ctx, allowList, scope).map(([name, entry]) => ({
      descriptorId: entry.descriptorId ?? name,
      name,
      description: entry.tool.description,
      permissions: entry.tool.permissions,
      categoryId: entry.categoryId,
      systemEnabled: true,
      providerId: entry.providerId,
      providerKind: entry.providerKind,
      registrationStatus: 'active',
    }))
  }

  /** 按类别聚合当前可见工具。 */
  listCategories(
    registry: RegisteredToolMap,
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolCategoryOverview[] {
    const grouped = new Map<ToolCategoryId, ToolDescriptor[]>()

    // 先复用 listAvailable 的过滤逻辑，再做分组，避免两套规则分叉。
    this.listAvailable(registry, ctx, allowList, scope).forEach((tool) => {
      const existing = grouped.get(tool.categoryId) ?? []
      existing.push(tool)
      grouped.set(tool.categoryId, existing)
    })

    // 按 ToolCategoryDefinitions 顺序输出，让 UI 类别顺序稳定。
    return Object.values(ToolCategoryDefinitions)
      .map((category) => {
        const tools = (grouped.get(category.id) ?? []).sort((left, right) =>
          left.name.localeCompare(right.name)
        )
        return {
          category,
          enabled: !!tools.length && ctx.codingSession.hasToolCategoryAccess(category.id),
          tools,
        }
      })
      .filter((entry) => !!entry.tools.length)
  }

  /**
   * 生成设置页使用的全量概览。
   *
   * 这个方法不依赖 ToolContext，所以不会因为当前 session 权限隐藏工具；
   * 它只标注系统层 disabled 状态。
   */
  getOverviewWithDisabledTools(
    registry: RegisteredToolMap,
    disabledToolNames: string[],
    overriddenRegistry: OverriddenToolMap = new Map()
  ): ToolCategoryOverview[] {
    const disabledTools = new Set(disabledToolNames)
    const grouped = new Map<ToolCategoryId, ToolDescriptor[]>()

    // 逐个工具装入所属类别 bucket，并标出系统开关是否启用。
    for (const [name, entry] of registry) {
      const bucket = grouped.get(entry.categoryId) ?? []
      bucket.push({
        descriptorId: entry.descriptorId ?? name,
        name,
        description: entry.tool.description,
        permissions: entry.tool.permissions,
        categoryId: entry.categoryId,
        systemEnabled: !disabledTools.has(name),
        providerId: entry.providerId,
        providerKind: entry.providerKind,
        registrationStatus: 'active',
      })
      grouped.set(entry.categoryId, bucket)
    }

    for (const [name, entries] of overriddenRegistry) {
      entries.forEach((entry) => {
        const bucket = grouped.get(entry.categoryId) ?? []
        bucket.push({
          descriptorId: entry.descriptorId ?? `${name}:overridden:${entry.providerId ?? 'unknown'}`,
          name,
          description: entry.tool.description,
          permissions: entry.tool.permissions,
          categoryId: entry.categoryId,
          systemEnabled: false,
          providerId: entry.providerId,
          providerKind: entry.providerKind,
          registrationStatus: 'overridden',
          overriddenByProviderId: entry.overriddenByProviderId,
          overriddenByProviderKind: entry.overriddenByProviderKind,
        })
        grouped.set(entry.categoryId, bucket)
      })
    }

    // 设置页展示所有类别，即使某类当前没有工具也保留类别结构。
    return Object.values(ToolCategoryDefinitions).map((category) => {
      const tools = (grouped.get(category.id) ?? []).sort((left, right) => {
        const nameOrder = left.name.localeCompare(right.name)
        if (nameOrder !== 0) {
          return nameOrder
        }

        const statusOrder =
          (left.registrationStatus === 'overridden' ? 1 : 0) -
          (right.registrationStatus === 'overridden' ? 1 : 0)
        if (statusOrder !== 0) {
          return statusOrder
        }

        return (left.providerId ?? '').localeCompare(right.providerId ?? '')
      })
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
