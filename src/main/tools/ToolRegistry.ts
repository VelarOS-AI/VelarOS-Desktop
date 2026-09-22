import {
  type AgentModSurfaceSnapshot,
  compareStableStrings,
  createToolTransportProjection,
  type RegisteredTool,
  rewriteCanonicalToolReferences,
  type ToolCapabilityPage,
  ToolCapabilityRegistry,
  ToolRegistryHelper,
} from '@velaros-ai/agent'
import type { ToolSurfaceProfileId } from '@velaros-ai/agent/protocol'
import type {
  ToolAvailabilityScope,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolProviderDescriptor,
} from '@velaros-ai/agent/protocol'
import { assertCanonicalToolId } from '@velaros-ai/agent/tool-contract'
import { isEmpty, isNumber, isPresent, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ToolSet } from 'ai'
import { tool } from 'ai'

import {
  resolveWorkspaceSpaceKind,
  WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import { ResidentControlToolNames } from '@shared/capabilities/DesktopResidentTools'
import { isToolCategoryHiddenByWorkspaceIsolation } from '@shared/capabilities/DesktopToolSpacePolicy'

import { DesktopPromptFeaturePolicy } from '../agent/PromptFeaturePolicy'

import type { ToolProvider, ToolRegistration } from './Provider'
import { describeProvider } from './Provider'
import type { ProjectedToolIdentity } from './ToolContextProjection'
import { projectToolContext } from './ToolContextProjection'
import { isStructuredToolDescription } from './ToolDescription'
import { ToolSurfaceCatalog } from './ToolSurfaceCatalog'
import type { ToolCategoryId, ToolContext, ToolPermission, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolRegistryEntry = RegisteredTool<AnyVelaTool>
interface ToolRegistrationOptions {
  override?: boolean
}

interface ToAiToolsOptions {
  toolSchemaChars?: Readonly<Record<string, number>>
}

/**
 * 工具块打提示词缓存断点的最小体量（序列化字符数）。
 *
 * Anthropic ephemeral 缓存对 Sonnet/Opus 最小 1024 token、Haiku 2048 token；低于此不缓存。
 * 取 ~2000 token（约 8000 字符）的安全线：低于它的小工具集（典型子 Agent）不打断点，
 * 既避免浪费缓存写入额度，也跨模型留足余量。
 */
const PromptCacheMinToolSchemaChars = 8000

/**
 * 工具注册表。
 *
 * 这里保存所有可供 Agent 使用的工具定义，并负责：
 * - 按 provider 注册/卸载工具。
 * - 根据当前 ToolContext 做可见性和权限过滤。
 * - 把 VelaTool 转成 AI SDK ToolSet，供模型调用。
 *
 * ## 两条不变量（改动前先看）
 * - **工具名全局唯一 + 覆盖走 LIFO 栈**：同名重注册**默认拒绝**（`throwImplicitOverrideError`，
 *   fail-closed），只有显式 `override` 才放行；被顶掉的旧条目压进 `overriddenRegistry` 栈而非丢弃，
 *   卸载新 provider 时 `restoreLatestOverriddenTool` 逐层弹栈恢复。这条栈存在的全部理由是让
 *   「装/卸插件工具」可逆——直接覆盖会让卸载后原内置工具永久消失。
 * - **回合快照只读**：`captureTurnCapabilitySnapshot` 产出的实例带 `turnSnapshotSource`，任何写
 *   方法经 `assertMutableRegistry` 拒绝。回合内工具面必须冻结，写只允许发生在活的注册表上，
 *   否则一次回合中途的注册会让同一回合的能力面漂移。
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
  /** 只读工具合同/能力视图，逐步接管 descriptor、category 和工具页表语义。 */
  private readonly capabilities = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  /** Surface 选择和模型 schema 派生缓存下沉到独立 catalog。 */
  private readonly surfaceCatalog = new ToolSurfaceCatalog(this.log)
  /** Mod Loader 产出的空间配方；类别隔离与工具注册使用同一 generation。 */
  private modSurface: Nullable<AgentModSurfaceSnapshot> = null

  /** 被覆盖记录的递增 id，保证设置页 React key 不撞。 */
  private overrideSequence = 0
  /** 活跃工具注册签名序列，用于拒绝 provider-turn 内的 stale tool call。 */
  private registrationSequence = 0
  /**
   * turn 快照背后的实时注册表。快照自身负责稳定暴露旧 descriptor/schema，
   * 执行前则回源校验当前签名，避免同名替换后误跑新实现。
   */
  private turnSnapshotSource: Nullable<ToolRegistry> = null

  /** 注册单个工具；同名工具必须显式传 override=true 才能覆盖。 */
  public register(
    name: string,
    t: AnyVelaTool,
    categoryId: ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>,
    options: ToolRegistrationOptions = {}
  ): this {
    this.assertMutableRegistry()
    this.assertToolRegistrationContract(name, t, categoryId, provider)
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
      registrationSignature: this.nextRegistrationSignature(name, provider),
      // 注册即收窄：入表的是按声明投影过能力的工具，注册表本身不再持有 ambient authority 的那份。
      tool: this.withCapabilityProjection(name, t, categoryId),
      categoryId,
      providerId: provider?.id,
      providerKind: provider?.kind,
      registrationStatus: 'active',
    })
    this.clearSurfaceCache(name)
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
    this.assertMutableRegistry()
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

  /** 宿主 Mod 提交前的只读预检；与实际注册使用同一套冲突与工具契约判据。 */
  public assertProviderRegistration(provider: ToolProvider): void {
    this.assertMutableRegistry()
    const registrations = [...provider.listTools()]
    this.assertProviderCanRegister(provider, registrations)
  }

  public setAgentModSurface(surface: AgentModSurfaceSnapshot): void {
    this.assertMutableRegistry()
    this.modSurface = surface
  }

  /**
   * 当前 mod surface 快照，供只读消费（设置页的常驻标注等）。
   *
   * 运行期「这一轮带哪些工具」仍走 {@link toAiTools} 的判定，不要拿这份快照另起一套过滤。
   */
  public get agentModSurface(): Nullable<AgentModSurfaceSnapshot> {
    return this.modSurface
  }

  /** 卸载 provider 及其名下工具。 */
  public unregisterProvider(providerId: string): this {
    this.assertMutableRegistry()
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
        // surface/schema 缓存按 toolName 索引；这条路径不会走 register()，
        // 必须在删除注册条目和触发可能的 restore 之前显式清缓存，
        // 否则 restore 出来的旧 provider 工具会沿用本 provider 的字节数估算。
        this.clearSurfaceCache(toolName)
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

  /** 获取当前活跃注册签名；模型工具调用必须匹配其曝光时的签名。 */
  public getRegistrationSignature(name: string): Nullable<string> {
    return toNullable(this.registry.get(name)?.registrationSignature)
  }

  /**
   * 获取快照背后实时注册表的签名。
   *
   * 普通注册表与 getRegistrationSignature 相同；turn 快照则回源读取，用于执行
   * 前 stale claim 校验。卸载后返回 null，不能回落到快照里的旧签名。
   */
  public getCurrentRegistrationSignature(name: string): Nullable<string> {
    if (this.turnSnapshotSource)
      return this.turnSnapshotSource.getCurrentRegistrationSignature(name)
    return this.getRegistrationSignature(name)
  }

  /** 当前工具能力集合的稳定版本指纹；turn 规划缓存用它识别注册、替换和卸载。 */
  public getCapabilityRevision(): string {
    return [...this.registry.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, entry]) => `${name}=${entry.registrationSignature ?? 'none'}`)
      .join('|')
  }

  /**
   * 捕获一轮 Agent 使用的只读能力视图。
   *
   * 注册条目、provider 元数据和 override 栈均复制；工具对象按注册时身份保留引用，
   * surface/schema 缓存从空开始按快照条目派生。后续注册变化只会被实时签名校验看到，
   * 不会改变本轮可见工具或把同名新实现注入当前轮。
   */
  public captureTurnCapabilitySnapshot(): ToolRegistry {
    if (this.turnSnapshotSource) return this

    const snapshot = new ToolRegistry()
    for (const [name, entry] of this.registry) {
      snapshot.registry.set(name, { ...entry })
    }
    for (const [name, entries] of this.overriddenRegistry) {
      snapshot.overriddenRegistry.set(
        name,
        entries.map((entry) => ({ ...entry }))
      )
    }
    for (const [providerId, descriptor] of this.providers) {
      snapshot.providers.set(providerId, { ...descriptor })
    }
    for (const [providerId, toolNames] of this.providerToolNames) {
      snapshot.providerToolNames.set(providerId, new Set(toolNames))
    }
    snapshot.overrideSequence = this.overrideSequence
    snapshot.registrationSequence = this.registrationSequence
    snapshot.modSurface = this.modSurface
    snapshot.turnSnapshotSource = this
    return snapshot
  }

  /** 获取单个工具的展示描述。 */
  public getDescriptor(name: string): Nullable<ToolDescriptor> {
    const entry = this.registry.get(name)
    if (!entry) return null

    return {
      name,
      description: this.structureDescription(entry.categoryId, entry.tool.description),
      role: entry.tool.role,
      permissions: entry.tool.permissions,
      capabilities: entry.tool.capabilities,
      exposure: entry.tool.exposure,
      outputInline: entry.tool.outputInline,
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
   *
   * **这里管的是可见性，不是权柄**——别再把这段注释当成「工具即能力边界」的全部执行点。
   * 权柄那一半在注册期：{@link withCapabilityProjection} 按声明投影上下文，未声明的能力槽位
   * 工具的代码根本碰不到。两处缺一个，权限就退回成设置页上的标签。
   */
  public toAiTools(
    ctx: ToolContext,
    allowList?: string[],
    options: ToAiToolsOptions = {}
  ): ToolSet {
    const result: ToolSet = {}
    const visibleSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
    const visibleRegistrationSignatures: Record<string, string> = {}
    const orderedProviderToolNames: string[] = []
    const entries = this.orderEntriesForAllowList(
      this.helper.listAvailableEntries(this.registry, ctx, allowList, 'enabled'),
      allowList
    )
    // 并列空间隔离：归属其他空间的工具（System、Project、Browser）
    // 不暴露为可调用工具。逃生门与共享能力
    // （web/memory/knowledge）不受影响。
    // 空间判定声明优先：浏览器工作区未绑定站点时（起始页）运行态推断会误判成 System，
    // 把 browser 工具整族剥掉且无法自举（绑站点本身需要 browser 工具）。
    const browserModeActive = !!ctx.isBrowserModeActive?.()
    const hasProjectWorkspace = ctx.hasProjectRoot?.() ?? true
    const activeSpace = resolveWorkspaceSpaceKind(
      ctx.codingSession?.getActiveCapabilityScope?.(),
      browserModeActive
        ? WorkspaceSpaceKind.Browser
        : hasProjectWorkspace
          ? WorkspaceSpaceKind.Project
          : WorkspaceSpaceKind.System
    )
    const modCategoryIds = new Set(Object.keys(this.modSurface?.toolCategories ?? {}))
    const activeRecipe = this.modSurface?.spaces.find((space) => space.id === activeSpace)
    const activeModCategoryIds = new Set(activeRecipe?.toolCategoryIds ?? [])
    const visibleEntries = entries.filter(([, entry]) => {
      if (modCategoryIds.has(entry.categoryId)) {
        if (!activeModCategoryIds.has(entry.categoryId)) return false
        if (activeRecipe?.identityStrategy === 'path' && !hasProjectWorkspace) return false
        return true
      }
      return !isToolCategoryHiddenByWorkspaceIsolation(entry.categoryId, {
        activeSpace,
        hasProjectWorkspace,
      })
    })
    // 传输身份由本次 turn 快照的完整注册目录编译，再从中投影视图。这样工具因预算/按需
    // 驻留而进出时 provider 名不会漂移；未驻留调用也能还原为 canonical id 后 fail closed，
    // 而不是把 `namespace__tool` 误报成一个系统完全不认识的工具。
    const executableToolNames = visibleEntries.map(([name]) => name)
    const transportProjection = createToolTransportProjection(
      [...this.registry.keys()],
      executableToolNames
    )
    const transportPlan = transportProjection.plan
    for (const [name, entry] of visibleEntries) {
      const providerName = transportProjection.visibleCanonicalToProvider[name]!
      const selectedSurface = this.surfaceCatalog.selectForContext(name, entry.tool, ctx)
      visibleSurfaceProfiles[name] = selectedSurface.profileId
      // 模型面描述永远给完整版：`适合：` / `禁止：` 是行为约束，逐节压成首条等于删规则，
      // 而工具描述在长上下文里只占很小一块。写太长由注册期硬上限拦，不在这里省。
      const description = this.structureDescription(
        entry.categoryId,
        selectedSurface.description
      )
      result[providerName] = tool({
        description: rewriteCanonicalToolReferences(
          description,
          transportPlan.canonicalToProvider
        ),
        inputSchema: this.surfaceCatalog.createInputSchema(name, selectedSurface),
      })
      if (entry.registrationSignature) {
        visibleRegistrationSignatures[name] = entry.registrationSignature
      }
      orderedProviderToolNames.push(providerName)
    }
    ctx.setCurrentVisibleToolNames?.(executableToolNames)
    ctx.setCurrentVisibleToolTransportNames?.(
      transportProjection.visibleCanonicalToProvider
    )
    ctx.setCurrentVisibleToolSurfaceProfiles(visibleSurfaceProfiles)
    ctx.setCurrentVisibleToolRegistrationSignatures?.(visibleRegistrationSignatures)
    this.applyToolPrefixCacheBreakpoint(
      result,
      orderedProviderToolNames,
      ctx,
      allowList,
      options.toolSchemaChars
        ? Object.fromEntries(
            Object.entries(options.toolSchemaChars).map(([canonicalName, chars]) => [
              transportPlan.canonicalToProvider[canonicalName] ?? canonicalName,
              chars,
            ])
          )
        : undefined
    )

    return result
  }

  /**
   * 在工具块末尾打一个 Anthropic 提示词缓存断点。
   *
   * 取舍：Anthropic 缓存是严格前缀式（工具 → 系统 → 消息）。本系统的系统段含日期时间、
   * 工作区状态、编码会话等易变片段，逐轮变化，因此缓存「系统+历史」前缀跨轮命中率低；
   * 而工具块体量大、跨轮稳定、且排在最前，是真正值得缓存的稳定前缀。故只在工具块尾部
   * 打一个断点缓存整段工具结构：多轮循环里工具不变即可命中，显著省 token 与首字延迟。
   *
   * 安全性：缓存标记挂在 `providerOptions.anthropic` 命名空间下，非 Anthropic 供应方会直接
   * 忽略（它们各自走自动缓存）；经网关解析到 Anthropic 时该断点会原样透传到底层模型。
   * 低于最小可缓存体量时不打断点，避免浪费缓存写入额度。
   */
  private applyToolPrefixCacheBreakpoint(
    tools: ToolSet,
    orderedToolNames: string[],
    ctx: ToolContext,
    allowList?: string[],
    toolSchemaChars?: Readonly<Record<string, number>>
  ): void {
    const lastToolName = orderedToolNames.at(-1)
    if (!isPresent(lastToolName)) return
    const estimatedSchemaChars =
      this.sumPreparedToolSchemaChars(orderedToolNames, toolSchemaChars) ??
      this.estimateToolsSerializedChars(ctx, allowList)
    if (estimatedSchemaChars < PromptCacheMinToolSchemaChars) return
    const lastTool = tools[lastToolName]
    if (!lastTool) return
    tools[lastToolName] = {
      ...lastTool,
      providerOptions: {
        ...(lastTool.providerOptions ?? {}),
        anthropic: {
          ...(lastTool.providerOptions?.anthropic ?? {}),
          cacheControl: { type: 'ephemeral' },
        },
      },
    }
  }

  private sumPreparedToolSchemaChars(
    toolNames: readonly string[],
    toolSchemaChars?: Readonly<Record<string, number>>
  ): Nullable<number> {
    if (!toolSchemaChars) return null

    let total = 0
    for (const toolName of toolNames) {
      if (!Object.prototype.hasOwnProperty.call(toolSchemaChars, toolName)) return null
      total += Math.max(0, toolSchemaChars[toolName] ?? 0)
    }

    return total
  }

  /**
   * 工具序确定性（上下文治理 v2 · P7）。
   *
   * 工具清单进的是 prompt 的**稳定前缀**，而缓存按前缀字节匹配——工具序漂一位，整条下游 KV
   * 缓存全灭。所以这里的兜底比较必须是 locale 无关的 UTF-16 码元序：`localeCompare` 随 ICU
   * 数据与系统 locale 变化，同一套工具在两台机器（甚至同机换 locale）上会排出不同顺序，
   * 表现为"莫名其妙缓存命中率低"，且离线重放对不上账。
   */
  private orderEntriesForAllowList(
    entries: Array<[string, ToolRegistryEntry]>,
    allowList?: string[]
  ): Array<[string, ToolRegistryEntry]> {
    const order = allowList ? new Map(allowList.map((toolName, index) => [toolName, index])) : null
    const residentOrder = new Map<string, number>(
      ResidentControlToolNames.map((toolName, index) => [toolName, index])
    )
    return [...entries].sort(([left], [right]) => {
      const leftResidentIndex = residentOrder.get(left)
      const rightResidentIndex = residentOrder.get(right)
      const leftResident = isNumber(leftResidentIndex)
      const rightResident = isNumber(rightResidentIndex)
      if (leftResident || rightResident) {
        if (leftResident && rightResident) return leftResidentIndex! - rightResidentIndex!
        return leftResident ? -1 : 1
      }

      if (!order) return compareStableStrings(left, right)

      const leftIndex = order.get(left) ?? Number.MAX_SAFE_INTEGER
      const rightIndex = order.get(right) ?? Number.MAX_SAFE_INTEGER
      if (leftIndex !== rightIndex) return leftIndex - rightIndex
      return compareStableStrings(left, right)
    })
  }

  /** 列出当前上下文可见的工具描述，供模型入口和设置页复用。 */
  public listAvailable(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolDescriptor[] {
    return this.capabilities
      .listTools(this.registry, ctx, { allowList, scope })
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
      total += this.surfaceCatalog.estimateForContext(name, entry.tool, ctx, activeProfile)
    }
    return total
  }

  /** 估算每个当前可见工具的 schema 字符数，用于运行模式按预算排序。 */
  public estimateToolSerializedCharsByName(
    ctx: ToolContext,
    allowList?: string[]
  ): Record<string, number> {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    const charsByName: Record<string, number> = {}

    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      charsByName[name] = this.surfaceCatalog.estimateForContext(
        name,
        entry.tool,
        ctx,
        activeProfile
      )
    }

    return charsByName
  }

  /** 估算每个当前可见工具的 provider schema 摘要，用于 prefix-cache 诊断。 */
  public estimateToolSchemaHashesByName(
    ctx: ToolContext,
    allowList?: string[]
  ): Record<string, string> {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    const hashesByName: Record<string, string> = {}

    for (const [name, entry] of this.helper.listAvailableEntries(
      this.registry,
      ctx,
      allowList,
      'enabled'
    )) {
      hashesByName[name] = this.surfaceCatalog.hashForContext(name, entry.tool, ctx, activeProfile)
    }

    return hashesByName
  }

  /**
   * 返回某个已注册工具在当前上下文下的真实 `JSON input schema`。
   *
   * `ContextOS` 可以隐藏工具说明和驻留状态，但不能隐藏调用契约本身：权限、插件、
   * `workspace root` 和能力开关仍由执行策略拦截；`schema` 只用于让模型正确构造
   * page-in 后的真实调用参数。
   */
  public describeToolInputSchema(
    ctx: ToolContext,
    toolName: string
  ): Nullable<{ profileId: ToolSurfaceProfileId | 'base'; description: string; schema: unknown }> {
    const entry = this.registry.get(toolName)
    if (!entry) return null

    return this.surfaceCatalog.describeForContext(toolName, entry.tool, ctx)
  }

  /** 估算指定工具参数复杂度下工具 schema 序列化后的字符数。 */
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
      total += this.surfaceCatalog.estimateForProfile(name, entry.tool, profile)
    }
    return total
  }

  /**
   * 把工具包成「只看得见自己声明过的能力槽位」的版本。
   *
   * 收窄发生在**注册期**而不是取用期，理由是接触 `ToolContext` 的入口不止 `execute` 一个：
   * `isAvailable` / `unavailableReason` 每轮都被可见性过滤调用，surface 的 `normalize` 在参数
   * 解析阶段被调用——它们同样是工具作者写的代码。只包 `execute` 等于把门锁在正门、后窗大开。
   * 包一次入表，后续所有消费方（可见性过滤、执行策略、schema 派生）自动拿到收窄后的那份。
   *
   * 描述、schema、权限、capabilities 等元信息原样透传：投影只改「拿得到什么」，不改「长什么样」。
   *
   * **可见性谓词的越权按「这一个工具不可用」收场，不往外抛**：`listAvailableEntries` 对全量工具
   * 逐个调 `isAvailable` 且不设兜底，让它抛出去等于一个工具声明缺失就打掉整轮工具面。fail-closed
   * 的正确形状在这里是「隐藏这个工具」，不是「让所有工具消失」。执行期越权仍然照抛。
   */
  private withCapabilityProjection(
    name: string,
    toolDefinition: AnyVelaTool,
    categoryId: ToolCategoryId
  ): AnyVelaTool {
    const identity: ProjectedToolIdentity = {
      toolName: name,
      categoryId,
      permissions: toolDefinition.permissions ?? [],
    }
    const project = (ctx: ToolContext): ToolContext => projectToolContext(ctx, identity)
    const surfaces = toolDefinition.surfaces
    const { isAvailable, unavailableReason } = toolDefinition

    // 只替换工具自己声明过的入口：没声明的键保持原样（缺席就缺席），不写成 undefined 盖掉展开值。
    const projected: AnyVelaTool = {
      ...toolDefinition,
      execute: (input, ctx: ToolContext) => toolDefinition.execute(input, project(ctx)),
    }
    if (toolDefinition.migrateReusedInput) {
      projected.migrateReusedInput = (request, ctx: ToolContext) =>
        toolDefinition.migrateReusedInput!(request, project(ctx))
    }
    if (isAvailable) {
      projected.isAvailable = (ctx: ToolContext) => {
        try {
          return isAvailable(project(ctx))
        } catch (error) {
          this.logCapabilityProjectionDenial(name, 'isAvailable', error)
          return false
        }
      }
    }
    if (unavailableReason) {
      projected.unavailableReason = (ctx: ToolContext) => {
        try {
          return unavailableReason(project(ctx))
        } catch (error) {
          this.logCapabilityProjectionDenial(name, 'unavailableReason', error)
          return '工具访问了未声明的能力，已被权限投影拦下；请检查其权限声明。'
        }
      }
    }
    if (surfaces) {
      projected.surfaces = Object.fromEntries(
        Object.entries(surfaces).map(([profileId, surface]) => [
          profileId,
          surface?.normalize
            ? {
                ...surface,
                normalize: (input: any, ctx: ToolContext) =>
                  surface.normalize!(input, project(ctx)),
              }
            : surface,
        ])
      ) as AnyVelaTool['surfaces']
    }
    return projected
  }

  private logCapabilityProjectionDenial(name: string, stage: string, error: unknown): void {
    this.log.warn('tool hidden by capability projection', {
      name,
      stage,
      message: AppError.getMessage(error),
    })
  }

  private structureDescription(categoryId: ToolCategoryId, description: string): string {
    const structuredDescription = description.trim()
    if (!isStructuredToolDescription(structuredDescription)) return structuredDescription

    return structuredDescription
  }

  private structureDescriptorDescription(descriptor: ToolDescriptor): ToolDescriptor {
    return {
      ...descriptor,
      description: this.structureDescription(descriptor.categoryId, descriptor.description),
    }
  }

  private assertToolRegistrationContract(
    name: string,
    toolDefinition: AnyVelaTool,
    categoryId: ToolCategoryId,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): void {
    assertCanonicalToolId(name)
    if (isPresent(toolDefinition.name) && toolDefinition.name !== name) {
      throw new AppError(
        'VALIDATION',
        `工具注册名与契约名不一致：registered=${name}, contract=${toolDefinition.name}`,
        undefined,
        {
          toolName: name,
          contractToolName: toolDefinition.name,
          providerId: toNullable(provider?.id),
        }
      )
    }

    if (provider?.kind !== 'builtin') return

    this.assertStructuredDescriptionAtRegistration(name, categoryId, toolDefinition.description)
    for (const [profileId, surface] of Object.entries(toolDefinition.surfaces ?? {})) {
      if (!surface) continue
      this.assertStructuredDescriptionAtRegistration(
        `${name}.${profileId}`,
        categoryId,
        surface.description
      )
    }
  }

  private assertStructuredDescriptionAtRegistration(
    name: string,
    categoryId: ToolCategoryId,
    description: string
  ): void {
    if (isStructuredToolDescription(description.trim())) return

    throw new AppError(
      'VALIDATION',
      `Tool descriptor in category ${categoryId} is not fully structured: ${name}`,
      undefined,
      {
        categoryId,
        toolName: name,
      }
    )
  }

  private clearSurfaceCache(name: string): void {
    this.surfaceCatalog.clearTool(name)
  }

  /** 按类别列出当前上下文可见的工具概览，供工具面板展示。 */
  public listCategories(
    ctx: ToolContext,
    allowList?: string[],
    scope: ToolAvailabilityScope = 'enabled'
  ): ToolCategoryOverview[] {
    return this.capabilities
      .listCategories(this.registry, ctx, { allowList, scope })
      .map((entry) => ({
        ...entry,
        tools: entry.tools.map((descriptor) => this.structureDescriptorDescription(descriptor)),
      }))
  }

  /** 列出能力注册表产出的 Tool Space 工具页，作为运行时页表的工具源。 */
  public listCapabilityPages(ctx: ToolContext, allowList?: string[]): ToolCapabilityPage[] {
    return this.capabilities.listCapabilityPages(this.registry, ctx, { allowList }).map((page) => ({
      ...page,
      descriptor: this.structureDescriptorDescription(page.descriptor),
    }))
  }

  /** 不带上下文的全量概览，默认认为没有工具被系统禁用。 */
  public getOverview(): ToolCategoryOverview[] {
    return this.getOverviewWithDisabledTools([])
  }

  /**
   * 只解析完整注册目录生成的 provider 传输身份；调用方仍必须用 requestAdvertised=false 拒绝
   * 本轮没有发布的工具。该方法不启用类别、不创建租约，也不修改注册表。
   */
  public resolveKnownCanonicalToolName(providerToolName: string): Nullable<string> {
    const plan = createToolTransportProjection([...this.registry.keys()], []).plan
    return toNullable(plan.providerToCanonical[providerToolName])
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
      this.assertToolRegistrationContract(
        registration.name,
        registration.tool,
        registration.categoryId,
        provider
      )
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
    if (!current?.providerId) return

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
      if (!isEmpty(remaining)) {
        this.overriddenRegistry.set(name, remaining)
      } else {
        this.overriddenRegistry.delete(name)
      }
    }
  }

  private restoreLatestOverriddenTool(name: string): void {
    const entries = this.overriddenRegistry.get(name)
    if (!entries?.length) return

    const restored = entries.pop()!

    if (isEmpty(entries)) {
      this.overriddenRegistry.delete(name)
    }

    const provider =
      restored.providerId && restored.providerKind
        ? { id: restored.providerId, kind: restored.providerKind }
        : undefined
    this.registry.set(name, {
      ...restored,
      descriptorId: name,
      registrationSignature: this.nextRegistrationSignature(name, provider),
      registrationStatus: 'active',
      overriddenByProviderId: undefined,
      overriddenByProviderKind: undefined,
    })
    // restore 不走 register()，需要显式清掉旧字节数缓存，
    // 让下次估算重新对 restored.tool 的 schema 序列化。
    this.clearSurfaceCache(name)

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
    if (!descriptor) return

    this.providers.set(providerId, {
      ...descriptor,
      toolCount: this.providerToolNames.get(providerId)?.size ?? 0,
    })
  }

  private nextRegistrationSignature(
    name: string,
    provider?: Pick<ToolProviderDescriptor, 'id' | 'kind'>
  ): string {
    this.registrationSequence += 1
    return [
      this.registrationSequence,
      name,
      provider?.kind ?? 'direct',
      provider?.id ?? 'direct',
    ].join(':')
  }

  private assertMutableRegistry(): void {
    if (!this.turnSnapshotSource) return

    throw new AppError(
      'VALIDATION',
      'Agent turn capability snapshot is read-only; mutate the live ToolRegistry instead.'
    )
  }
}

export { ToolRegistry }
export type { ToolContext }
