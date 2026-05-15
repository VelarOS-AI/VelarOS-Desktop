import type { ToolSet } from 'ai'
import { tool, zodSchema } from 'ai'

import { type RegisteredTool,ToolRegistryHelper } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
import type {
  ToolAvailabilityScope,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolProviderDescriptor,
} from '@shared/types'

import { DesktopPromptFeaturePolicy } from '../agent/PromptFeaturePolicy'

import type { ToolProvider, ToolRegistration } from './Provider'
import { describeProvider } from './Provider'
import type { ToolCategoryId,ToolContext, ToolPermission, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolRegistryEntry = RegisteredTool<AnyVelaTool>
interface ToolRegistrationOptions {
  override?: boolean
}

/**
 * 工具注册表。
 *
 * 这里保存所有可供 Agent 使用的工具定义，并负责：
 * - 按 provider 注册/卸载工具。
 * - 根据当前 ToolContext 做可见性和权限过滤。
 * - 把 VelaTool 转成 AI SDK ToolSet，供模型调用。
 */
class ToolRegistry {
  private readonly log = Log.tag('ToolRegistry')
  /** toolName -> tool 定义和分类/provider 元信息。 */
  private readonly registry = new Map<string, ToolRegistryEntry>()
  /** toolName -> 被显式覆盖的旧注册记录；只用于设置页展示和覆盖方卸载后恢复。 */
  private readonly overriddenRegistry = new Map<string, ToolRegistryEntry[]>()
  /** providerId -> provider 描述，用于 UI 展示工具来源。 */
  private readonly providers = new Map<string, ToolProviderDescriptor>()
  /** providerId -> 这个 provider 注册过的工具名集合，卸载时使用。 */
  private readonly providerToolNames = new Map<string, Set<string>>()
  /** 复杂的过滤/分类/概览逻辑下沉到 helper，Registry 保持薄一点。 */
  private readonly helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)

  /** 被覆盖记录的递增 id，保证设置页 React key 不撞。 */
  private overrideSequence = 0

  /** 注册单个工具；同名工具必须显式传 override=true 才能覆盖。 */
  register(
    name: string,
    t: AnyVelaTool,
    categoryId: ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>,
    options: ToolRegistrationOptions = {}
  ): this {
    const existing = this.registry.get(name)
    if (existing) {
      if (options.override !== true) {
        this.throwImplicitOverrideError(name, existing, provider)
      }

      this.log.warn('tool already registered, explicit override applied', { name })
      this.moveActiveToolToOverriddenRegistry(name, existing, provider)
      this.removeToolFromProviderIndex(name)
    }

    this.registry.set(name, {
      descriptorId: name,
      tool: t,
      categoryId,
      providerId: provider?.id,
      providerKind: provider?.kind,
      registrationStatus: 'active',
    })
    if (provider) {
      // provider 索引用来支持卸载整个 provider 和展示 provider 工具数量。
      const names = this.providerToolNames.get(provider.id) ?? new Set<string>()
      names.add(name)
      this.providerToolNames.set(provider.id, names)
      this.updateProviderToolCount(provider.id)
    }
    return this
  }

  /** 批量注册工具集合，常用于内置工具 category 扫描。 */
  registerAll(
    tools: Record<string, AnyVelaTool>,
    resolveCategoryId: (toolName: string) => ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>,
    options: ToolRegistrationOptions = {}
  ): this {
    for (const [name, t] of Object.entries(tools)) {
      this.register(name, t, resolveCategoryId(name), provider, options)
    }
    return this
  }

  /** 注册一个 ToolProvider；同 id provider 和同名工具都必须显式声明覆盖。 */
  registerProvider(provider: ToolProvider): this {
    const registrations = [...provider.listTools()]
    const descriptor = describeProvider(provider, registrations.length)

    this.assertProviderCanRegister(provider, registrations)
    if (this.providers.has(provider.id)) {
      this.unregisterProvider(provider.id)
    }

    this.providers.set(provider.id, descriptor)
    this.providerToolNames.set(provider.id, new Set<string>())
    for (const registration of registrations) {
      this.register(registration.name, registration.tool, registration.categoryId, descriptor, {
        override: registration.override,
      })
    }
    this.updateProviderToolCount(provider.id)
    return this
  }

  /** 卸载 provider 及其名下工具。 */
  unregisterProvider(providerId: string): this {
    this.removeOverriddenToolsForProvider(providerId)

    const toolNames = this.providerToolNames.get(providerId)
    if (!toolNames) {
      this.providers.delete(providerId)
      return this
    }

    for (const toolName of toolNames) {
      const entry = this.registry.get(toolName)
      if (entry?.providerId === providerId) {
        this.registry.delete(toolName)
        this.restoreLatestOverriddenTool(toolName)
      }
    }
    this.providerToolNames.delete(providerId)
    this.providers.delete(providerId)
    return this
  }

  /** 当前所有已注册工具名。 */
  get names(): string[] {
    return Array.from(this.registry.keys())
  }

  /** provider 描述按 id 排序，保证 UI 输出稳定。 */
  get providerDescriptors(): ToolProviderDescriptor[] {
    return [...this.providers.values()].sort((left, right) => left.id.localeCompare(right.id))
  }

  /** 获取单个工具定义（ToolExecutor 运行时按需获取） */
  get(name: string): AnyVelaTool | undefined {
    return this.registry.get(name)?.tool
  }

  /** 获取单个工具的展示描述；工具不存在时返回 null。 */
  getDescriptor(name: string): ToolDescriptor | null {
    const entry = this.registry.get(name)
    if (!entry) {
      return null
    }

    return {
      name,
      description: entry.tool.description,
      permissions: entry.tool.permissions,
      capabilities: entry.tool.capabilities,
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
    // scope=enabled 时只列模型当前可用工具；其他 scope 可用于设置页展示禁用项。
    return this.helper.listAvailable(this.registry, ctx, allowList, scope)
  }

  listCategories(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolCategoryOverview[] {
    // 按类别聚合工具概览，供工具面板和调试面板展示。
    return this.helper.listCategories(this.registry, ctx, allowList, scope)
  }

  /** 不带上下文的全量概览，默认认为没有工具被系统禁用。 */
  getOverview(): ToolCategoryOverview[] {
    return this.getOverviewWithDisabledTools([])
  }

  /** 带 disabledToolNames 的全量概览，用于设置页展示系统禁用状态。 */
  getOverviewWithDisabledTools(disabledToolNames: string[]): ToolCategoryOverview[] {
    return this.helper.getOverviewWithDisabledTools(
      this.registry,
      disabledToolNames,
      this.overriddenRegistry
    )
  }

  /** 获取某个工具的权限声明（用于 UI 展示） */
  getPermissions(name: string): ToolPermission[] {
    return this.registry.get(name)?.tool.permissions ?? []
  }

  /** 输出已注册工具名，便于启动诊断。 */
  logRegisteredTools(): void {
    this.log.debug('registered tools', this.names)
  }

  private assertProviderCanRegister(
    provider: ToolProvider,
    registrations: readonly ToolRegistration[]
  ): void {
    if (this.providers.has(provider.id) && provider.override !== true) {
      throw new AppError('VALIDATION', `工具 provider 已被注册：${provider.id}`, undefined, {
        providerId: provider.id,
      })
    }

    const names = new Set<string>()
    for (const registration of registrations) {
      if (names.has(registration.name)) {
        throw new AppError('VALIDATION', `工具名已被重复注册：${registration.name}`, undefined, {
          toolName: registration.name,
          providerId: provider.id,
        })
      }
      names.add(registration.name)

      const existing = this.registry.get(registration.name)
      if (existing?.providerId === provider.id && provider.override === true) {
        continue
      }

      if (existing && registration.override !== true) {
        this.throwImplicitOverrideError(registration.name, existing, {
          id: provider.id,
          kind: provider.kind,
        })
      }
    }
  }

  /** 从旧 provider 反向索引里移除工具名。 */
  private removeToolFromProviderIndex(name: string): void {
    const current = this.registry.get(name)
    if (!current?.providerId) {
      return
    }

    const names = this.providerToolNames.get(current.providerId)
    names?.delete(name)
    this.updateProviderToolCount(current.providerId)
  }

  private moveActiveToolToOverriddenRegistry(
    name: string,
    entry: ToolRegistryEntry,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): void {
    const entries = this.overriddenRegistry.get(name) ?? []
    entries.push({
      ...entry,
      descriptorId: `${name}:overridden:${entry.providerId ?? 'unknown'}:${++this.overrideSequence}`,
      registrationStatus: 'overridden',
      overriddenByProviderId: provider?.id,
      overriddenByProviderKind: provider?.kind,
    })
    this.overriddenRegistry.set(name, entries)
  }

  private removeOverriddenToolsForProvider(providerId: string): void {
    for (const [name, entries] of this.overriddenRegistry) {
      const remaining = entries.filter((entry) => entry.providerId !== providerId)
      if (remaining.length) {
        this.overriddenRegistry.set(name, remaining)
      } else {
        this.overriddenRegistry.delete(name)
      }
    }
  }

  private restoreLatestOverriddenTool(name: string): void {
    const entries = this.overriddenRegistry.get(name)
    if (!entries?.length) {
      return
    }

    const restored = entries.pop()
    if (!restored) {
      return
    }

    if (!entries.length) {
      this.overriddenRegistry.delete(name)
    }

    this.registry.set(name, {
      ...restored,
      descriptorId: name,
      registrationStatus: 'active',
      overriddenByProviderId: undefined,
      overriddenByProviderKind: undefined,
    })

    if (restored.providerId) {
      const names = this.providerToolNames.get(restored.providerId) ?? new Set<string>()
      names.add(name)
      this.providerToolNames.set(restored.providerId, names)
      this.updateProviderToolCount(restored.providerId)
    }
  }

  private throwImplicitOverrideError(
    name: string,
    existing: ToolRegistryEntry,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): never {
    throw new AppError(
      'VALIDATION',
      `工具名已被注册，覆盖需要显式声明 override=true：${name}`,
      undefined,
      {
        toolName: name,
        existingProviderId: existing.providerId ?? null,
        existingProviderKind: existing.providerKind ?? null,
        providerId: provider?.id ?? null,
        providerKind: provider?.kind ?? null,
      }
    )
  }

  /** 重新计算 provider 的工具数量。 */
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
