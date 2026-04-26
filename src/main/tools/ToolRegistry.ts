import { tool, zodSchema } from 'ai'
import type { ToolSet } from 'ai'
import type { VelaTool, ToolContext, ToolPermission, ToolCategoryId } from './ToolTypes'
import type {
  ToolAvailabilityScope,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolProviderDescriptor,
} from '@shared/types'
import { ToolRegistryHelper, type RegisteredTool } from './utils/ToolRegistryHelper'
import type { ToolProvider } from './providers/ToolProvider'
import { describeToolProvider } from './providers/ToolProvider'

type AnyVelaTool = VelaTool<any>

class ToolRegistry {
  private readonly log = Log.tag('ToolRegistry')
  private readonly registry = new Map<string, RegisteredTool>()
  private readonly providers = new Map<string, ToolProviderDescriptor>()
  private readonly providerToolNames = new Map<string, Set<string>>()
  private readonly helper = new ToolRegistryHelper()

  register(
    name: string,
    t: AnyVelaTool,
    categoryId: ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): this {
    if (this.registry.has(name)) this.log.warn('tool already registered, overwriting', { name })
    this.removeToolFromProviderIndex(name)
    this.registry.set(name, {
      tool: t,
      categoryId,
      providerId: provider?.id,
      providerKind: provider?.kind,
    })
    if (provider) {
      const names = this.providerToolNames.get(provider.id) ?? new Set<string>()
      names.add(name)
      this.providerToolNames.set(provider.id, names)
      this.updateProviderToolCount(provider.id)
    }
    this.log.debug('tool registered', {
      name,
      categoryId,
      permissions: t.permissions,
      providerId: provider?.id,
      providerKind: provider?.kind,
    })
    return this
  }

  registerAll(
    tools: Record<string, AnyVelaTool>,
    resolveCategoryId: (toolName: string) => ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): this {
    for (const [name, t] of Object.entries(tools)) {
      this.register(name, t, resolveCategoryId(name), provider)
    }
    return this
  }

  registerProvider(provider: ToolProvider): this {
    const registrations = [...provider.listTools()]
    const descriptor = describeToolProvider(provider, registrations.length)

    this.unregisterProvider(provider.id)
    this.providers.set(provider.id, descriptor)
    this.providerToolNames.set(provider.id, new Set<string>())
    for (const registration of registrations) {
      this.register(registration.name, registration.tool, registration.categoryId, descriptor)
    }
    this.updateProviderToolCount(provider.id)
    this.log.debug('tool provider registered', {
      providerId: provider.id,
      providerKind: provider.kind,
      tools: registrations.length,
    })
    return this
  }

  unregisterProvider(providerId: string): this {
    const toolNames = this.providerToolNames.get(providerId)
    if (!toolNames) {
      this.providers.delete(providerId)
      return this
    }

    for (const toolName of toolNames) {
      const entry = this.registry.get(toolName)
      if (entry?.providerId === providerId) {
        this.registry.delete(toolName)
      }
    }
    this.providerToolNames.delete(providerId)
    this.providers.delete(providerId)
    return this
  }

  get names(): string[] {
    return Array.from(this.registry.keys())
  }

  get providerDescriptors(): ToolProviderDescriptor[] {
    return [...this.providers.values()].sort((left, right) => left.id.localeCompare(right.id))
  }

  /** 获取单个工具定义（ToolExecutor 运行时按需获取） */
  get(name: string): AnyVelaTool | undefined {
    return this.registry.get(name)?.tool
  }

  getDescriptor(name: string): ToolDescriptor | null {
    const entry = this.registry.get(name)
    if (!entry) {
      return null
    }

    return {
      name,
      description: entry.tool.description,
      permissions: entry.tool.permissions,
      categoryId: entry.categoryId,
      systemEnabled: true,
      providerId: entry.providerId,
      providerKind: entry.providerKind,
    }
  }

  /**
   * 将工具转换为 ai SDK CoreTool 格式，注入 ToolContext
   *
   * 双重过滤：
   *   1. allowList — 只暴露指定名称的工具（子 Agent 场景用于限制工具集）
   *   2. permissions — 工具声明的权限必须全部在 ctx.grantedPermissions 内才能使用
   *      没有通过权限检查的工具不会出现在 LLM 的工具列表里，而不是运行时报错。
   *      这是"工具即能力边界"原则的执行点。
   */
  toAiTools(ctx: ToolContext, allowList?: string[]): ToolSet {
    const result: ToolSet = {}
    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      result[name] = tool({
        description: entry.tool.description,
        inputSchema: zodSchema(entry.tool.schema),
      })
    }

    return result
  }

  listAvailable(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolDescriptor[] {
    return this.helper.listAvailable(this.registry, ctx, allowList, scope)
  }

  listCategories(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolCategoryOverview[] {
    return this.helper.listCategories(this.registry, ctx, allowList, scope)
  }

  getOverview(): ToolCategoryOverview[] {
    return this.getOverviewWithDisabledTools([])
  }

  getOverviewWithDisabledTools(disabledToolNames: string[]): ToolCategoryOverview[] {
    return this.helper.getOverviewWithDisabledTools(this.registry, disabledToolNames)
  }

  /** 获取某个工具的权限声明（用于 UI 展示） */
  getPermissions(name: string): ToolPermission[] {
    return this.registry.get(name)?.tool.permissions ?? []
  }

  private removeToolFromProviderIndex(name: string): void {
    const current = this.registry.get(name)
    if (!current?.providerId) {
      return
    }

    const names = this.providerToolNames.get(current.providerId)
    names?.delete(name)
    this.updateProviderToolCount(current.providerId)
  }

  private updateProviderToolCount(providerId: string): void {
    const descriptor = this.providers.get(providerId)
    if (!descriptor) {
      return
    }

    this.providers.set(providerId, {
      ...descriptor,
      toolCount: this.providerToolNames.get(providerId)?.size ?? 0,
    })
  }
}

export { ToolRegistry }
export type { ToolContext }
