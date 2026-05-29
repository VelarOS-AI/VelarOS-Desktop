import type { ToolSet } from 'ai'
import { jsonSchema, tool } from 'ai'
import { z } from 'zod'

import { type RegisteredTool, ToolRegistryHelper } from '@velaros/agent-runtime'
import {
  getToolSurfaceFallbackChain,
} from '@velaros/core/constants/toolSurfaceProfiles'
import type { ToolSurfaceProfileId } from '@velaros/core/types'
import { withReadBoundJsonSchemaConstraints } from '@velaros/core/utils/ToolInputBounds'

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
import { isStructuredToolDescription } from './ToolDescription'
import type { ToolCategoryId, ToolContext, ToolPermission, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolRegistryEntry = RegisteredTool<AnyVelaTool>
interface SelectedToolSurface {
  profileId: ToolSurfaceProfileId | 'base'
  description: string
  schema: z.ZodType
}
interface ToolRegistrationOptions {
  override?: boolean
}

const ManifestFirstSurfaceThresholdChars = 6_000
const ManifestFirstSurfaceFallbacks: readonly ToolSurfaceProfileId[] = ['preset', 'guided']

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
  /**
   * `${toolName}:${surfaceProfile}` -> 该工具序列化进 LLM 调用时的 JSON 字节数。
   * Schema 在工具注册期间就固定，所以一次测量后缓存；register/restore 会清掉对应工具所有 profile 缓存。
   */
  private readonly schemaSerializedCharsCache = new Map<string, number>()

  /**
   * `${toolName}:${surfaceProfile}` -> 该工具发往模型的 JSON schema（已套 read 上界约束）。
   * 与序列化字节数缓存同周期：schema 在注册期固定，register/restore 时按工具名清理。
   * 避免每轮 toAiTools 都对大体量 workspace schema 重复跑 z.toJSONSchema。
   */
  private readonly schemaJsonCache = new Map<string, unknown>()

  /** 被覆盖记录的递增 id，保证设置页 React key 不撞。 */
  private overrideSequence = 0

  /** 注册单个工具；同名工具必须显式传 override=true 才能覆盖。 */
  public register(
    name: string,
    t: AnyVelaTool,
    categoryId: ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>,
    options: ToolRegistrationOptions = {}
  ): this {
    const existing = this.registry.get(name)
    if (existing) {
      if (!options.override) {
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
    this.clearSchemaSerializedCharsCache(name)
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
  public registerAll(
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
  public registerProvider(provider: ToolProvider): this {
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
  public unregisterProvider(providerId: string): this {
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
        // schema 字节缓存按 toolName 索引；这条路径不会走 register()，
        // 必须在删除注册条目和触发可能的 restore 之前显式清缓存，
        // 否则 restore 出来的旧 provider 工具会沿用本 provider 的字节数估算。
        this.clearSchemaSerializedCharsCache(toolName)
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
  public get(name: string): AnyVelaTool | undefined {
    return this.registry.get(name)?.tool
  }

  /** 获取单个工具的展示描述。 */
  public getDescriptor(name: string): Nullable<ToolDescriptor> {
    const entry = this.registry.get(name)
    if (!entry) {
      return null
    }

    return {
      name,
      description: this.structureDescription(entry.categoryId, entry.tool.description),
      permissions: entry.tool.permissions,
      capabilities: entry.tool.capabilities,
      exposure: entry.tool.exposure,
      categoryId: entry.categoryId,
      systemEnabled: true,
      providerId: entry.providerId,
      providerKind: entry.providerKind,
    }
  }

  /**
   * 将工具转换为模型 SDK 工具格式，并注入工具上下文。
   *
   * 双重过滤：
   *   1. 允许列表：只暴露指定名称的工具（子智能体场景用于限制工具集）。
   *   2. 权限集合：工具声明的权限必须全部在已授权权限内才能使用。
   *      没有通过权限检查的工具不会出现在模型工具列表里，而不是运行时报错。
   *      这是"工具即能力边界"原则的执行点。
   */
  public toAiTools(ctx: ToolContext, allowList?: string[]): ToolSet {
    const result: ToolSet = {}
    const visibleSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      const selectedSurface = this.resolveToolSurface(name, entry.tool, ctx)
      visibleSurfaceProfiles[name] = selectedSurface.profileId
      result[name] = tool({
        description: this.structureDescription(entry.categoryId, selectedSurface.description),
        inputSchema: this.toAiInputSchema(name, selectedSurface),
      })
    }
    ctx.setCurrentVisibleToolSurfaceProfiles(visibleSurfaceProfiles)

    return result
  }

  private toAiInputSchema(name: string, selectedSurface: SelectedToolSurface) {
    const schema = selectedSurface.schema
    return jsonSchema(
      () => this.getOrComputeJsonSchema(name, selectedSurface) as any,
      {
        validate: async (value) => {
          const result = await schema.safeParseAsync(value)
          return result.success
            ? { success: true, value: result.data }
            : { success: false, error: result.error }
        },
      }
    )
  }

  /**
   * 按 (toolName, profile) 缓存模型可见 JSON schema。schema 在注册期固定，重复 toAiTools
   * 不应每轮对大体量 workspace schema 重跑 z.toJSONSchema + 上界约束改写。
   */
  private getOrComputeJsonSchema(name: string, selectedSurface: SelectedToolSurface): unknown {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.schemaJsonCache.get(cacheKey)
    if (isPresent(cached)) {
      return cached
    }
    const computed = withReadBoundJsonSchemaConstraints(
      z.toJSONSchema(selectedSurface.schema, { target: 'draft-7', io: 'input' })
    )
    this.schemaJsonCache.set(cacheKey, computed)
    return computed
  }

  /** 列出当前上下文可见的工具描述，供模型入口和设置页复用。 */
  public listAvailable(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolDescriptor[] {
    // scope=enabled 时只列模型当前可用工具；其他 scope 可用于设置页展示禁用项。
    return this.helper
      .listAvailable(this.registry, ctx, allowList, scope)
      .map((descriptor) => this.structureDescriptorDescription(descriptor))
  }

  /**
   * 估算当前可见工具集发给模型时的 JSON 字节数。
   *
   * 历史管理在压缩判断里会把工具占用算进上下文预算；旧版用 `工具数 × 800`，
   * 工具多且结构简单时会显著高估、触发不必要的压缩，复杂结构又可能低估爆窗口。
   * 这里按工具结构实测每个工具一次（结果缓存到注册或卸载时为止），
   * 之后每轮直接读缓存累加，开销可忽略且远比常数估计准确。
   */
  public estimateToolsSerializedChars(ctx: ToolContext, allowList?: string[]): number {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    let total = 0
    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      total += this.getOrComputeSerializedCharsForContext(name, entry.tool, ctx, activeProfile)
    }
    return total
  }

  /** 估算每个当前可见工具的 schema 字符数，用于运行模式按预算排序。 */
  public estimateToolSerializedCharsByName(
    ctx: ToolContext,
    allowList?: string[]
  ): Record<string, number> {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    return Object.fromEntries(
      this.helper
        .listAvailableEntries(this.registry, ctx, allowList, 'enabled')
        .map(([name, entry]) => [
          name,
          this.getOrComputeSerializedCharsForContext(name, entry.tool, ctx, activeProfile),
        ])
    )
  }

  /** 估算指定工具模式下工具 schema 序列化后的字符数。 */
  public estimateToolsSerializedCharsForProfile(
    ctx: ToolContext,
    profile: ToolSurfaceProfileId,
    allowList?: string[]
  ): number {
    let total = 0
    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      total += this.getOrComputeSerializedChars(name, entry.tool, profile)
    }
    return total
  }

  private getOrComputeSerializedChars(
    name: string,
    vela: AnyVelaTool,
    profile: ToolSurfaceProfileId
  ): number {
    const selectedSurface = this.resolveToolSurfaceForProfile(vela, profile)
    return this.getOrComputeSerializedCharsForSurface(name, selectedSurface)
  }

  private getOrComputeSerializedCharsForContext(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext,
    profile: ToolSurfaceProfileId
  ): number {
    const selectedSurface = this.resolveToolSurfaceForContext(name, vela, profile, ctx)
    return this.getOrComputeSerializedCharsForSurface(name, selectedSurface)
  }

  private getOrComputeSerializedCharsForSurface(
    name: string,
    selectedSurface: SelectedToolSurface
  ): number {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.schemaSerializedCharsCache.get(cacheKey)
    if (isPresent(cached)) {
      return cached
    }

    let chars = name.length + (selectedSurface.description?.length ?? 0) + 50
    try {
      chars += JSON.stringify(z.toJSONSchema(selectedSurface.schema)).length
    } catch (error) {
      // 少数自定义 schema 不被 z.toJSONSchema 支持时回落到旧的 800 字节估算；
      // 一次失败就缓存并不再重试，避免每轮都报 warn。
      chars += 800
      this.log.warn('计算工具结构大小失败，使用兜底估算', {
        name,
        error: AppError.from(error).message,
      })
    }
    this.schemaSerializedCharsCache.set(cacheKey, chars)
    return chars
  }

  private resolveToolSurface(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext
  ): SelectedToolSurface {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    return this.resolveToolSurfaceForContext(name, vela, activeProfile, ctx)
  }

  private resolveToolSurfaceForContext(
    name: string,
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId,
    ctx: ToolContext
  ): SelectedToolSurface {
    const selectedSurface = this.resolveToolSurfaceForProfile(vela, activeProfile)
    if (!this.shouldDemoteLargeToolSurface(name, vela, activeProfile, selectedSurface, ctx)) {
      return selectedSurface
    }

    return this.resolveManifestFirstSurface(vela) ?? selectedSurface
  }

  private resolveToolSurfaceForProfile(
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId
  ): SelectedToolSurface {
    for (const profileId of getToolSurfaceFallbackChain(activeProfile)) {
      const surface = vela.surfaces?.[profileId]
      if (surface) {
        return {
          profileId,
          description: surface.description,
          schema: surface.schema,
        }
      }
    }

    return {
      profileId: 'base',
      description: vela.description,
      schema: vela.schema as z.ZodType,
    }
  }

  private shouldDemoteLargeToolSurface(
    name: string,
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId,
    selectedSurface: SelectedToolSurface,
    ctx: ToolContext
  ): boolean {
    if (activeProfile !== 'direct' && activeProfile !== 'expert') {
      return false
    }
    if (ctx.codingSession.getBudgetOverrideToolNames().includes(name)) {
      return false
    }
    if (!this.resolveManifestFirstSurface(vela)) {
      return false
    }

    return (
      this.getOrComputeSerializedCharsForSurface(name, selectedSurface) >
      ManifestFirstSurfaceThresholdChars
    )
  }

  private resolveManifestFirstSurface(vela: AnyVelaTool): Nullable<SelectedToolSurface> {
    for (const profileId of ManifestFirstSurfaceFallbacks) {
      const surface = vela.surfaces?.[profileId]
      if (surface) {
        return {
          profileId,
          description: surface.description,
          schema: surface.schema,
        }
      }
    }

    return null
  }

  private structureDescription(categoryId: ToolCategoryId, description: string): string {
    const structuredDescription = description.trim()
    if (!isStructuredToolDescription(structuredDescription)) {
      throw new AppError(
        'VALIDATION',
        `Tool descriptor in category ${categoryId} is not fully structured`
      )
    }

    return structuredDescription
  }

  private structureDescriptorDescription(descriptor: ToolDescriptor): ToolDescriptor {
    return {
      ...descriptor,
      description: this.structureDescription(descriptor.categoryId, descriptor.description),
    }
  }

  private clearSchemaSerializedCharsCache(name: string): void {
    this.schemaSerializedCharsCache.delete(name)
    this.schemaJsonCache.delete(name)
    for (const key of [...this.schemaSerializedCharsCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.schemaSerializedCharsCache.delete(key)
      }
    }
    for (const key of [...this.schemaJsonCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.schemaJsonCache.delete(key)
      }
    }
  }

  /** 按类别列出当前上下文可见的工具概览，供工具面板展示。 */
  public listCategories(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolCategoryOverview[] {
    // 按类别聚合工具概览，供工具面板和调试面板展示。
    return this.helper.listCategories(this.registry, ctx, allowList, scope).map((entry) => ({
      ...entry,
      tools: entry.tools.map((descriptor) => this.structureDescriptorDescription(descriptor)),
    }))
  }

  /** 不带上下文的全量概览，默认认为没有工具被系统禁用。 */
  public getOverview(): ToolCategoryOverview[] {
    return this.getOverviewWithDisabledTools([])
  }

  /** 带 disabledToolNames 的全量概览，用于设置页展示系统禁用状态。 */
  public getOverviewWithDisabledTools(disabledToolNames: string[]): ToolCategoryOverview[] {
    return this.helper.getOverviewWithDisabledTools(
      this.registry,
      disabledToolNames,
      this.overriddenRegistry
    )
  }

  /** 获取某个工具的权限声明（用于 UI 展示） */
  public getPermissions(name: string): ToolPermission[] {
    return this.registry.get(name)?.tool.permissions ?? []
  }

  /** 输出工具注册摘要，便于启动诊断且避免刷出完整工具名列表。 */
  public logRegisteredTools(): void {
    const categoryCounts = new Map<ToolCategoryId, number>()
    for (const entry of this.registry.values()) {
      categoryCounts.set(entry.categoryId, (categoryCounts.get(entry.categoryId) ?? 0) + 1)
    }

    this.log.debug('registered tools', {
      total: this.registry.size,
      categories: [...categoryCounts.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([categoryId, count]) => ({
          categoryId,
          count,
        })),
    })
  }

  private assertProviderCanRegister(
    provider: ToolProvider,
    registrations: readonly ToolRegistration[]
  ): void {
    if (this.providers.has(provider.id) && !provider.override) {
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
      if (existing?.providerId === provider.id && provider.override) {
        continue
      }

      if (existing && !registration.override) {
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
      if (!remaining.isEmpty) {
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

    const restored = entries.pop()!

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
    // restore 不走 register()，需要显式清掉旧字节数缓存，
    // 让下次估算重新对 restored.tool 的 schema 序列化。
    this.clearSchemaSerializedCharsCache(name)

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
        existingProviderId: toNullable(existing.providerId),
        existingProviderKind: toNullable(existing.providerKind),
        providerId: toNullable(provider?.id),
        providerKind: toNullable(provider?.kind),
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
