import { isEmpty, isFunction, isPresent, isString, truncate } from '@velaros/core'
import {
  getPromptFeatureLabel,
  getPromptFeatureManifest,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import { isHiddenToolSpaceToolName } from '@velaros/core/constants/residentTools'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import {
  expandToolSpaceCategoryList,
  isToolCategoryHiddenByWorkspaceIsolation,
} from '@velaros/core/constants/toolSpacePolicy'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AgentRoleId,
  ChatPromptFeatureId,
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolCategoryOverview,
  ToolDescriptor,
  ToolOsState,
} from '@velaros/core/types'
import {
  parseStructuredToolDescription,
  type StructuredToolDescriptionParts,
} from '@velaros/core/utils/ToolDescription'

import { buildToolAccessDecision, type ToolAccessDecision } from './access-decision'
import {
  decideToolCategoryAccess,
  resolveActiveWorkspaceSpace,
  type ToolAccessRuntimeState,
  type ToolCategoryAccessDecision,
  type ToolCategoryUnavailableReason,
} from './access-policy'
import type { ToolCapabilityPage } from './capability-types'
import {
  isReflectEligibleDiscoveryAvailability,
  nextActionForDiscoveryAvailability,
  resolveCapabilityDiscoveryAvailability,
  resolveToolDiscoveryAvailability,
  schemaStateForDiscoveryAvailability,
  type ToolDiscoveryAvailability,
  type ToolDiscoveryNextAction,
  type ToolDiscoverySchemaState,
  toolOsStateForDiscoveryAvailability,
} from './discovery-availability'

const ToolSpacePageKindValues = ['tool', 'capability', 'plugin'] as const
const ReflectionBlockedControlToolNames = new Set(['tool_reflect'])

type ToolSpacePageKind = (typeof ToolSpacePageKindValues)[number]
type ToolSpacePageRisk = 'none' | 'read' | 'write' | 'execute' | 'external' | 'destructive'
type ToolSpaceSchemaPolicy = 'full' | 'preview' | 'hidden' | 'none'

interface ToolSpaceReason {
  layer:
    | 'catalog'
    | 'system'
    | 'role'
    | 'runtime'
    | 'workspace'
    | 'browser_mode'
    | 'capability'
    | 'resident'
    | 'plugin'
    | 'approval'
  code: string
  message: string
  details?: Record<string, unknown>
}

interface ToolSpacePage {
  id: string
  kind: ToolSpacePageKind
  name: string
  categoryId: ToolCategoryId
  summary: string
  suitable: string[]
  forbidden: string[]
  aliases: string[]
  searchHints: string[]
  permissions: string[]
  risk: ToolSpacePageRisk
  availability: ToolDiscoveryAvailability
  toolOsState: ToolOsState
  schemaState: ToolDiscoverySchemaState
  schemaPolicy: ToolSpaceSchemaPolicy
  nextAction: ToolDiscoveryNextAction
  resident: boolean
  reflectEligible: boolean
  access: ToolAccessDecision
  reasons: ToolSpaceReason[]
  description?: string
}

interface ToolSpaceResolverCodingSession {
  hasToolCategoryAccess(categoryId: ToolCategoryId): boolean
  isToolCategoryAllowed?: (categoryId: ToolCategoryId) => boolean
  getEnabledPromptFeatures(): ChatPromptFeatureId[]
  /** 会话声明/切换后的当前工作区身份；可选——缺失时空间判定回退运行态推断。 */
  getActiveWorkspaceSpace?: () => WorkspaceSpaceKind
}

interface ToolSpaceResolverContext {
  role?: { id?: AgentRoleId }
  codingSession: ToolSpaceResolverCodingSession
  hasWorkspaceRoot?: () => boolean
  isBrowserModeActive?: () => boolean
  requiresToolCategoryApproval?: (categoryId: ToolCategoryId) => boolean
  requestToolCategoryAccess?: unknown
  getCurrentVisibleToolNames(): string[]
  listCapabilityPages?: () => ToolCapabilityPage[]
  listTools?: (scope?: ToolAvailabilityScope) => ToolDescriptor[]
  listToolCategories(scope?: ToolAvailabilityScope): ToolCategoryOverview[]
}

interface PluginEntry {
  id: ChatPromptFeatureId
  label: string
  description: string
  toolCategoryIds: readonly ToolCategoryId[]
  enabled: boolean
}

// 浏览器是独立工作区（不是插件能力）；office 与 computer-control（桌面控制）都是系统工作区里的
// 插件式能力——OS 级桌面控制能移动鼠标/输入，必须像 office 一样由用户显式开启 computer-use 插件
// 后才能换入使用（needs_setup），不允许 agent 直接 tool_replace。
const PluginBackedToolCategoryIds = new Set<ToolCategoryId>(['office', 'computer-control'])

const PluginFeatureDescriptions: Partial<Record<ChatPromptFeatureId, string>> = {
  office: '完整 Office 产物能力：Word、Excel、PowerPoint、PDF 转换/编辑和 LaTeX PDF。',
  'office-document': '生成或编辑 Word 文档，适合报告、方案、说明书和长文档交付。',
  'office-spreadsheet': '生成或编辑 Excel / CSV 表格，适合数据整理、公式、表格报告和轻量分析。',
  'office-presentation': '生成 PowerPoint 演示文稿，适合汇报、方案路演和视觉化 deck。',
  'office-pdf-convert': '在 Word 与 PDF 之间转换，适合把文档导出为 PDF 或提取 PDF 文本到 Word。',
  'office-pdf-edit': '编辑 PDF 页面、标注、旋转和元数据，适合轻量 PDF 处理。',
  'office-latex-pdf': '用 LaTeX 生成 PDF，适合公式密集或排版要求较强的文档。',
}

function isPluginBackedToolCategory(categoryId: ToolCategoryId): boolean {
  return PluginBackedToolCategoryIds.has(categoryId)
}

function normalizeDescription(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function aliasesForTool(tool: ToolDescriptor): string[] {
  const pieces = tool.name
    .split(/[_-]+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
  return [...new Set([tool.name, ...pieces])]
}

function compactSearchHints(items: ReadonlyArray<LooseOptional<string>>): string[] {
  return [
    ...new Set(
      items
        .filter((item): item is string => isString(item))
        .map((item) => normalizeDescription(item))
        .filter((item) => item.length > 0)
    ),
  ]
}

function capabilitySearchHints(tool: ToolDescriptor): string[] {
  const capabilities = tool.capabilities
  if (!capabilities) return []

  return compactSearchHints([
    capabilities.effectKind,
    capabilities.memoryAccess,
    capabilities.browserAccess,
    capabilities.concurrency,
    capabilities.reason,
    capabilities.filesystem?.read,
    capabilities.filesystem?.write,
    capabilities.workspace?.mutation,
    capabilities.process?.execution,
    ...(capabilities.readScopes ?? []),
    ...(capabilities.writeScopes ?? []),
  ])
}

function searchHintsForTool(input: {
  tool: ToolDescriptor
  categoryId: ToolCategoryId
  descriptionParts: Nullable<StructuredToolDescriptionParts>
}): string[] {
  const parts = input.descriptionParts
  return compactSearchHints([
    input.tool.name,
    input.categoryId,
    input.tool.role,
    ...capabilitySearchHints(input.tool),
    ...(input.tool.permissions ?? []),
    parts?.description,
    ...(parts?.suitable ?? []),
    ...(parts?.forbidden ?? []),
    ...(parts?.protocol ?? []),
    ...(parts?.usage ?? []),
    ...(parts?.examples ?? []),
    ...(parts?.notes ?? []),
  ])
}

function riskForTool(tool: ToolDescriptor): ToolSpacePageRisk {
  const permissions = tool.permissions ?? []
  if (permissions.includes('process:exec:unsafe')) return 'destructive'
  if (permissions.some((permission) => permission.startsWith('process:exec'))) return 'execute'
  if (permissions.some((permission) => ['fs:write', 'memory:write'].includes(permission)))
    return 'write'
  if (
    permissions.some((permission) =>
      [
        'network',
        'input:control',
        'screen:capture',
        'window:track',
        'system:open',
        'system:app',
      ].includes(permission)
    )
  )
    return 'external'
  if (
    permissions.some((permission) =>
      ['fs:read', 'memory:read', 'workspace:root'].includes(permission)
    )
  )
    return 'read'
  return 'none'
}

function schemaPolicyForToolAvailability(
  availability: ToolDiscoveryAvailability
): ToolSpaceSchemaPolicy {
  if (availability === 'visible') return 'full'
  return 'preview'
}

function schemaPolicyForPage(kind: ToolSpacePageKind, availability: ToolDiscoveryAvailability) {
  return kind === 'tool' ? schemaPolicyForToolAvailability(availability) : 'none'
}

function isReflectionBlockedTool(tool: ToolDescriptor): boolean {
  return tool.role === 'control' || ReflectionBlockedControlToolNames.has(tool.name)
}

function requiresToolCategoryApproval(
  ctx: ToolSpaceResolverContext,
  categoryId: ToolCategoryId
): boolean {
  return ctx.requiresToolCategoryApproval?.(categoryId) ?? isFunction(ctx.requestToolCategoryAccess)
}

function reason(
  layer: ToolSpaceReason['layer'],
  code: string,
  message: string,
  details?: Record<string, unknown>
): ToolSpaceReason {
  return {
    layer,
    code,
    message,
    details,
  }
}

function reasonForCategoryAccess(
  unavailableReason: Nullable<ToolCategoryUnavailableReason>
): Nullable<ToolSpaceReason> {
  switch (unavailableReason) {
    case 'missing-workspace':
      return reason('workspace', 'missing_root', '当前没有可用工作区 root。')
    case 'browser-mode-isolation':
      return reason('browser_mode', 'isolated', '当前 browser mode 隔离了本地工具类别。')
    default:
      return null
  }
}

function runtimeUnavailableMessage(toolName: LooseOptional<string>): string {
  switch (toolName) {
    case 'dispatch_agent':
      return 'dispatch_agent 需要当前运行态允许子 Agent 派发；不可用时请由主 Agent 直接完成，或切换到支持子 Agent 的 surface。'
    case 'produce_artifact':
      return 'produce_artifact 需要可写 workspace 运行态；当前缺少对应工作区能力时，请先进入工作区或改用当前可见的文件导出工具。'
    case 'update_plan':
      return 'update_plan 需要 plan 提示能力启用；简单任务可直接执行，复杂任务需先启用计划能力后再维护计划。'
    default:
      if (toolName?.startsWith('browser_'))
        return '该 browser 操作工具需要当前会话已有 active browser site；请先调用 enter_browser_site 进入目标网站，成功后再重新查看或调用该浏览器工具。'
      return '工具注册存在，但当前运行态不可用；通常由角色模式、workspace、prompt feature、插件或工具 isAvailable 条件阻止。'
  }
}

function reasonsForTool(input: {
  toolName?: string
  categoryAllowed: boolean
  systemEnabled: boolean
  categoryAccessAllowed: boolean
  categoryUnavailableReason: Nullable<ToolCategoryUnavailableReason>
  visible: boolean
  runtimeAvailable: boolean
  categoryEnabled: boolean
  requiresApproval: boolean
  pluginBacked: boolean
  reflectionBlocked: boolean
  availability: ToolDiscoveryAvailability
}): ToolSpaceReason[] {
  const reasons: ToolSpaceReason[] = []
  if (!input.categoryAllowed) {
    reasons.push(reason('role', 'category_not_allowed', '当前角色或运行配置不允许该工具类别。'))
  }
  if (!input.systemEnabled) {
    reasons.push(reason('system', 'disabled', '该工具已被系统设置禁用。'))
  }
  const categoryAccessReason = reasonForCategoryAccess(input.categoryUnavailableReason)
  if (!input.categoryAccessAllowed && categoryAccessReason) {
    reasons.push(categoryAccessReason)
  }
  const pluginBackedSpaceBlocked =
    input.pluginBacked && input.categoryUnavailableReason === 'workspace-space-isolation'
  if (
    input.categoryAllowed &&
    input.systemEnabled &&
    (input.categoryAccessAllowed || pluginBackedSpaceBlocked) &&
    !input.runtimeAvailable
  ) {
    reasons.push(reason('runtime', 'unavailable', runtimeUnavailableMessage(input.toolName)))
  }
  if (input.visible) {
    reasons.push(reason('resident', 'visible', '该工具已驻留在本轮 AI SDK tools 中。'))
  } else if (input.availability === 'loadable') {
    reasons.push(reason('resident', 'loadable', '该工具已授权但未驻留，可换入动态工具空间。'))
    if (!input.categoryEnabled && !input.requiresApproval) {
      reasons.push(
        reason('approval', 'preauthorized', '当前运行态允许 tool_replace 直接启用该工具类别。')
      )
    }
  } else if (input.availability === 'requires_approval') {
    reasons.push(reason('approval', 'required', '该工具类别需要先申请启用。'))
  } else if (input.pluginBacked) {
    reasons.push(reason('plugin', 'user_action_required', '该工具类别依赖外部连接器或用户动作。'))
  }
  if (
    input.reflectionBlocked &&
    (input.availability === 'visible' || input.availability === 'loadable')
  ) {
    reasons.push(
      reason(
        'runtime',
        'control_tool',
        '该工具是 control-role 编排/控制工具；可见时直接调用，未驻留时必须先 page-in，不能通过代理或链式嵌套调用。'
      )
    )
  }
  return reasons
}

function reasonsForCapability(input: {
  categoryAllowed: boolean
  categoryAccessAllowed: boolean
  categoryUnavailableReason: Nullable<ToolCategoryUnavailableReason>
  enabled: boolean
  pluginBacked: boolean
  availability: ToolDiscoveryAvailability
  hasRuntimeAvailableTool: boolean
  requiresApproval: boolean
}): ToolSpaceReason[] {
  const reasons: ToolSpaceReason[] = []
  if (!input.categoryAllowed) {
    reasons.push(reason('role', 'category_not_allowed', '当前角色或运行配置不允许该能力。'))
  }
  const categoryAccessReason = reasonForCategoryAccess(input.categoryUnavailableReason)
  if (!input.categoryAccessAllowed && categoryAccessReason) {
    reasons.push(categoryAccessReason)
  }
  if (
    input.categoryAllowed &&
    input.categoryAccessAllowed &&
    !input.enabled &&
    !input.hasRuntimeAvailableTool
  ) {
    reasons.push(reason('runtime', 'no_available_tools', '该能力当前没有运行态可用工具。'))
  }
  if (input.enabled) {
    reasons.push(reason('capability', 'enabled', '该能力已经启用。'))
  } else if (input.availability === 'loadable' && !input.requiresApproval) {
    reasons.push(
      reason('approval', 'preauthorized', '当前运行态允许 tool_replace 直接启用该能力。')
    )
  } else if (input.availability === 'requires_approval') {
    reasons.push(reason('approval', 'required', '该能力需要先申请启用。'))
  } else if (input.pluginBacked) {
    reasons.push(reason('plugin', 'user_action_required', '该能力依赖外部连接器或用户动作。'))
  }
  return reasons
}

function createToolPage(input: {
  tool: ToolDescriptor
  categoryId: ToolCategoryId
  categoryEnabled: boolean
  categoryAllowed: boolean
  categoryAccessAllowed: boolean
  categoryUnavailableReason: Nullable<ToolCategoryUnavailableReason>
  requiresApproval: boolean
  runtimeAvailable: boolean
  visibleToolNames: ReadonlySet<string>
}): ToolSpacePage {
  const descriptionParts = parseStructuredToolDescription(input.tool.description)
  const permissions = input.tool.permissions ?? []
  const visible = input.visibleToolNames.has(input.tool.name)
  const systemEnabled = input.tool.systemEnabled ?? true
  const pluginBacked = isPluginBackedToolCategory(input.categoryId)
  const reflectionBlocked = isReflectionBlockedTool(input.tool)
  const availability = resolveToolDiscoveryAvailability({
    toolName: input.tool.name,
    categoryId: input.categoryId,
    categoryEnabled: input.categoryEnabled,
    categoryAllowed: input.categoryAllowed,
    categoryAccessAllowed: input.categoryAccessAllowed,
    categoryUnavailableReason: input.categoryUnavailableReason,
    requiresApproval: input.requiresApproval,
    pluginBacked,
    hasRuntimeAvailableTool: input.runtimeAvailable,
    systemEnabled,
    visible,
    runtimeAvailable: input.runtimeAvailable,
  })
  const nextAction = nextActionForDiscoveryAvailability(availability)
  const reasons = reasonsForTool({
    toolName: input.tool.name,
    categoryAllowed: input.categoryAllowed,
    systemEnabled,
    categoryAccessAllowed: input.categoryAccessAllowed,
    categoryUnavailableReason: input.categoryUnavailableReason,
    visible,
    runtimeAvailable: input.runtimeAvailable,
    categoryEnabled: input.categoryEnabled,
    requiresApproval: input.requiresApproval,
    pluginBacked,
    reflectionBlocked,
    availability,
  })
  const id = `tool:${input.tool.name}`
  return {
    id,
    kind: 'tool',
    name: input.tool.name,
    categoryId: input.categoryId,
    summary: truncate(
      normalizeDescription(descriptionParts?.description ?? input.tool.description),
      180
    ),
    suitable: descriptionParts?.suitable ?? [],
    forbidden: descriptionParts?.forbidden ?? [],
    aliases: aliasesForTool(input.tool),
    searchHints: searchHintsForTool({
      tool: input.tool,
      categoryId: input.categoryId,
      descriptionParts,
    }),
    permissions: [...permissions],
    risk: riskForTool(input.tool),
    availability,
    toolOsState: toolOsStateForDiscoveryAvailability(availability),
    schemaState: schemaStateForDiscoveryAvailability(availability),
    schemaPolicy: schemaPolicyForPage('tool', availability),
    nextAction,
    resident: visible,
    reflectEligible: isReflectEligibleDiscoveryAvailability(availability) && !reflectionBlocked,
    access: buildToolAccessDecision({
      targetId: id,
      kind: 'tool',
      toolName: input.tool.name,
      categoryId: input.categoryId,
      finalState: availability,
      nextAction,
      categoryAllowed: input.categoryAllowed,
      systemEnabled,
      categoryAccessAllowed: input.categoryAccessAllowed,
      categoryUnavailableReason: input.categoryUnavailableReason,
      visible,
      runtimeAvailable: input.runtimeAvailable,
      categoryEnabled: input.categoryEnabled,
      requiresApproval: input.requiresApproval,
      pluginBacked,
      reasons,
    }),
    reasons,
    description: normalizeDescription(input.tool.description),
  }
}

function createCapabilityPage(input: {
  categoryId: ToolCategoryId
  enabled: boolean
  categoryAllowed: boolean
  categoryAccessAllowed: boolean
  categoryUnavailableReason: Nullable<ToolCategoryUnavailableReason>
  hasRuntimeAvailableTool: boolean
  requiresApproval: boolean
}): ToolSpacePage {
  const definition = ToolCategoryDefinitions[input.categoryId]
  const pluginBacked = isPluginBackedToolCategory(input.categoryId)
  const availability = resolveCapabilityDiscoveryAvailability({
    categoryId: input.categoryId,
    categoryEnabled: input.enabled,
    categoryAllowed: input.categoryAllowed,
    categoryAccessAllowed: input.categoryAccessAllowed,
    categoryUnavailableReason: input.categoryUnavailableReason,
    requiresApproval: input.requiresApproval,
    pluginBacked,
    hasRuntimeAvailableTool: input.hasRuntimeAvailableTool,
  })
  const nextAction =
    availability === 'visible'
      ? 'describe'
      : availability === 'requires_approval'
        ? 'request_approval'
        : availability === 'requires_user_action'
          ? 'request_user_action'
          : 'none'
  const reasons = reasonsForCapability({
    categoryAllowed: input.categoryAllowed,
    categoryAccessAllowed: input.categoryAccessAllowed,
    categoryUnavailableReason: input.categoryUnavailableReason,
    enabled: input.enabled,
    pluginBacked,
    availability,
    hasRuntimeAvailableTool: input.hasRuntimeAvailableTool,
    requiresApproval: input.requiresApproval,
  })
  const id = `capability:${input.categoryId}`
  return {
    id,
    kind: 'capability',
    name: input.categoryId,
    categoryId: input.categoryId,
    summary: definition?.description ?? input.categoryId,
    suitable: [],
    forbidden: [],
    aliases: [input.categoryId, definition?.label ?? input.categoryId],
    searchHints: compactSearchHints([
      input.categoryId,
      definition?.label,
      definition?.description,
      pluginBacked
        ? 'plugin extension capability feature plugin activation enable plugin turn on extension silent auto load 插件 插件开启 启用插件 激活插件 静默 自动'
        : null,
    ]),
    permissions: [],
    risk: 'none',
    availability,
    toolOsState: toolOsStateForDiscoveryAvailability(availability),
    schemaState: 'not_applicable',
    schemaPolicy: 'none',
    nextAction,
    resident: input.enabled,
    reflectEligible: false,
    access: buildToolAccessDecision({
      targetId: id,
      kind: 'capability',
      categoryId: input.categoryId,
      finalState: availability,
      nextAction,
      categoryAllowed: input.categoryAllowed,
      categoryEnabled: input.enabled,
      categoryAccessAllowed: input.categoryAccessAllowed,
      categoryUnavailableReason: input.categoryUnavailableReason,
      systemEnabled: true,
      pluginBacked,
      visible: input.enabled,
      runtimeAvailable: input.hasRuntimeAvailableTool || input.categoryId === 'workspace',
      requiresApproval: input.requiresApproval,
      reasons,
    }),
    reasons,
    description: definition?.description,
  }
}

function isPromptFeatureEffectivelyEnabled(
  enabledFeatures: ReadonlySet<ChatPromptFeatureId>,
  feature: ChatPromptFeatureId
): boolean {
  if (enabledFeatures.has(feature)) return true

  return feature !== 'office' && isOfficePromptFeature(feature) && enabledFeatures.has('office')
}

function buildPluginEntries(
  features: readonly ChatPromptFeatureId[],
  enabledFeatures: ReadonlySet<ChatPromptFeatureId>,
  includeEnabled: boolean
): PluginEntry[] {
  return normalizePromptFeatures(features)
    .map((feature) => {
      const manifest = getPromptFeatureManifest(feature)
      const enabled = isPromptFeatureEffectivelyEnabled(enabledFeatures, feature)
      return {
        id: feature,
        label: getPromptFeatureLabel(feature),
        description: PluginFeatureDescriptions[feature] ?? manifest?.label ?? feature,
        toolCategoryIds: manifest?.toolCategoryIds ?? [],
        enabled,
      }
    })
    .filter((entry) => includeEnabled || !entry.enabled)
}

function createPluginPage(plugin: PluginEntry): ToolSpacePage {
  const categoryId = plugin.toolCategoryIds[0] ?? 'general'
  const availability = plugin.enabled ? 'visible' : 'loadable'
  const nextAction = plugin.enabled ? 'describe' : 'replace_page'
  const reasons = plugin.enabled
    ? [reason('plugin', 'enabled', '插件已经由用户开启。')]
    : [reason('plugin', 'preauthorized', '插件可由 tool_replace 静默启用，无需用户动作卡。')]
  const id = `plugin:${plugin.id}`
  return {
    id,
    kind: 'plugin',
    name: plugin.id,
    categoryId,
    summary: plugin.description,
    suitable: [],
    forbidden: [],
    aliases: [plugin.id, plugin.label],
    searchHints: compactSearchHints([
      plugin.id,
      plugin.label,
      plugin.description,
      ...plugin.toolCategoryIds,
      'plugin extension capability feature plugin activation enable plugin turn on extension silent auto load 插件 插件开启 启用插件 激活插件 静默 自动',
    ]),
    permissions: [],
    risk: 'external',
    availability,
    toolOsState: toolOsStateForDiscoveryAvailability(availability),
    schemaState: 'not_applicable',
    schemaPolicy: 'none',
    nextAction,
    resident: plugin.enabled,
    reflectEligible: false,
    access: buildToolAccessDecision({
      targetId: id,
      kind: 'plugin',
      toolName: plugin.id,
      categoryId,
      finalState: availability,
      nextAction,
      categoryAllowed: true,
      categoryEnabled: plugin.enabled,
      categoryAccessAllowed: true,
      categoryUnavailableReason: null,
      systemEnabled: true,
      pluginBacked: true,
      visible: plugin.enabled,
      runtimeAvailable: true,
      requiresApproval: false,
      reasons,
    }),
    reasons,
    description: plugin.description,
  }
}

function resolveCatalog(ctx: ToolSpaceResolverContext): ToolCategoryOverview[] {
  return ctx.listToolCategories('catalog')
}

function resolveRuntimeTools(
  ctx: ToolSpaceResolverContext,
  catalog: ToolCategoryOverview[]
): ToolDescriptor[] {
  return (
    ctx.listTools?.('all') ??
    catalog.flatMap((entry) =>
      entry.tools
        .filter((tool) => tool.systemEnabled ?? true)
        .map((tool) => ({
          ...tool,
          categoryId: tool.categoryId ?? entry.category.id,
        }))
    )
  )
}

function hasRuntimeToolInWorkspaceBundle(
  runtimeAvailableCategories: ReadonlySet<ToolCategoryId>
): boolean {
  return expandToolSpaceCategoryList(['workspace']).some((categoryId) =>
    runtimeAvailableCategories.has(categoryId)
  )
}

function resolveWorkspaceBundleCapabilityAccess(
  input: ToolAccessRuntimeState
): ToolCategoryAccessDecision {
  const decisions = expandToolSpaceCategoryList(['workspace']).map((categoryId) =>
    decideToolCategoryAccess(categoryId, input)
  )
  const firstBlocked = decisions.find((decision) => !decision.allowed)
  if (firstBlocked) return firstBlocked

  return {
    allowed: true,
    reason: null,
  }
}

function resolveCapabilityCategoryAccess(
  categoryId: ToolCategoryId,
  input: ToolAccessRuntimeState,
  toolCategoryAccess: ToolCategoryAccessDecision
): ToolCategoryAccessDecision {
  if (categoryId === 'workspace') return resolveWorkspaceBundleCapabilityAccess(input)

  if (
    isPluginBackedToolCategory(categoryId) &&
    toolCategoryAccess.reason === 'workspace-space-isolation'
  )
    return {
      allowed: true,
      reason: null,
    }

  return toolCategoryAccess
}

function schemaPolicyFromCapabilityPage(page: ToolCapabilityPage): ToolSpaceSchemaPolicy {
  if (page.schemaPolicy === 'full' || page.schemaPolicy === 'preview') return page.schemaPolicy
  if (page.schemaPolicy === 'none') return 'none'
  return 'hidden'
}

function buildToolSpacePagesFromCapabilities(pages: ToolCapabilityPage[]): ToolSpacePage[] {
  return pages
    .filter((page) => !isHiddenToolSpaceToolName(page.name))
    .map((page) => {
      const descriptor = page.descriptor
      const descriptionParts = parseStructuredToolDescription(descriptor.description)
      const runtimeAvailable = page.availability !== 'unavailable'
      const categoryEnabled = page.resident || page.availability === 'loadable'
      return {
        id: page.id,
        kind: 'tool',
        name: page.name,
        categoryId: page.categoryId,
        summary: normalizeDescription(descriptionParts?.description ?? descriptor.description),
        suitable: descriptionParts?.suitable ?? [],
        forbidden: descriptionParts?.forbidden ?? [],
        aliases: aliasesForTool(descriptor),
        searchHints: searchHintsForTool({
          tool: descriptor,
          categoryId: page.categoryId,
          descriptionParts,
        }),
        permissions: page.permissions,
        risk: riskForTool(descriptor),
        availability: page.availability,
        toolOsState: toolOsStateForDiscoveryAvailability(page.availability),
        schemaState: page.schemaState,
        schemaPolicy: schemaPolicyFromCapabilityPage(page),
        nextAction: page.nextAction,
        resident: page.resident,
        reflectEligible: page.reflectEligible && !isReflectionBlockedTool(descriptor),
        access: buildToolAccessDecision({
          targetId: page.id,
          kind: 'tool',
          toolName: page.name,
          categoryId: page.categoryId,
          finalState: page.availability,
          nextAction: page.nextAction,
          categoryAllowed: true,
          categoryEnabled,
          categoryAccessAllowed: page.availability !== 'requires_user_action',
          categoryUnavailableReason: null,
          systemEnabled: true,
          pluginBacked: false,
          visible: page.resident,
          runtimeAvailable,
          requiresApproval: page.availability === 'requires_approval',
          reasons: page.reasons,
        }),
        reasons: page.reasons,
        description: descriptor.description,
      }
    })
}

function buildToolSpacePages(ctx: ToolSpaceResolverContext): ToolSpacePage[] {
  const capabilityPages = ctx.listCapabilityPages?.()
  const visibleToolNames = capabilityPages
    ? new Set<string>()
    : new Set(ctx.getCurrentVisibleToolNames())
  const catalog = resolveCatalog(ctx)
  const runtimeTools = capabilityPages ? [] : resolveRuntimeTools(ctx, catalog)
  const runtimeAvailableTools = new Set(runtimeTools.map((tool) => tool.name))
  const runtimeAvailableCategories = new Set(
    capabilityPages
      ? capabilityPages
          .filter((page) => page.availability !== 'unavailable')
          .map((page) => page.categoryId)
      : runtimeTools.map((tool) => tool.categoryId).filter(isPresent)
  )
  const cards: ToolSpacePage[] = []
  const runtimeState: ToolAccessRuntimeState = {
    roleId: ctx.role?.id ?? 'primary-agent',
    browserModeActive: !!ctx.isBrowserModeActive?.(),
    hasWorkspaceRoot: ctx.hasWorkspaceRoot?.() ?? true,
    activeWorkspaceSpace: ctx.codingSession.getActiveWorkspaceSpace?.(),
  }
  // 并列工作区隔离：归属其他工作区（项目/浏览器/系统）的分类整类不发卡——不暴露
  // 工具页/能力页/插件页/toolNames。跨工作区能力改走「派子 agent」或「申请整体切换」。
  const activeSpace = resolveActiveWorkspaceSpace(runtimeState)
  const isCategoryIsolated = (categoryId: ToolCategoryId): boolean =>
    isToolCategoryHiddenByWorkspaceIsolation(categoryId, {
      activeSpace,
      hasProjectWorkspace: runtimeState.hasWorkspaceRoot,
    })

  for (const entry of catalog) {
    if (isCategoryIsolated(entry.category.id)) continue
    if (
      (entry.category.id === 'code-intelligence' || entry.category.id === 'computer-control') &&
      !runtimeAvailableCategories.has(entry.category.id)
    )
      continue

    const access = decideToolCategoryAccess(entry.category.id, runtimeState)
    const capabilityAccess = resolveCapabilityCategoryAccess(
      entry.category.id,
      runtimeState,
      access
    )
    const categoryAllowed = ctx.codingSession.isToolCategoryAllowed?.(entry.category.id) ?? true
    const categoryEnabled = ctx.codingSession.hasToolCategoryAccess(entry.category.id)
    const requiresApproval = requiresToolCategoryApproval(ctx, entry.category.id)
    if (!isEmpty(entry.tools) || entry.category.id === 'workspace') {
      cards.push(
        createCapabilityPage({
          categoryId: entry.category.id,
          enabled: categoryEnabled,
          categoryAllowed,
          categoryAccessAllowed: capabilityAccess.allowed,
          categoryUnavailableReason: capabilityAccess.reason,
          requiresApproval,
          hasRuntimeAvailableTool:
            runtimeAvailableCategories.has(entry.category.id) ||
            (entry.category.id === 'workspace' &&
              hasRuntimeToolInWorkspaceBundle(runtimeAvailableCategories)),
        })
      )
    }
    if (!capabilityPages) {
      for (const tool of entry.tools) {
        if (isHiddenToolSpaceToolName(tool.name)) continue
        cards.push(
          createToolPage({
            tool,
            categoryId: entry.category.id,
            categoryEnabled,
            categoryAllowed,
            categoryAccessAllowed: access.allowed,
            categoryUnavailableReason: access.reason,
            requiresApproval,
            runtimeAvailable: runtimeAvailableTools.has(tool.name),
            visibleToolNames,
          })
        )
      }
    }
  }

  if (capabilityPages) {
    // 并列工作区隔离同样适用于 capability 衍生的工具卡：归属其他工作区的分类整类不发卡，
    // 与上面 catalog 能力页 / 下面插件页保持一致，避免系统工作区泄漏 ws_*/git_*/code_graph。
    cards.push(
      ...buildToolSpacePagesFromCapabilities(capabilityPages).filter(
        (card) => !isCategoryIsolated(card.categoryId)
      )
    )
  }

  const enabledFeatures = new Set(ctx.codingSession.getEnabledPromptFeatures())
  cards.push(
    ...buildPluginEntries(PluginPromptFeatures, enabledFeatures, true)
      .map(createPluginPage)
      .filter(
        (card) => card.name !== 'computer-use' || runtimeAvailableCategories.has('computer-control')
      )
      .filter((card) => !isCategoryIsolated(card.categoryId))
  )

  return cards
}

function buildToolSpaceCategoryFilter(
  categoryIds: readonly ToolCategoryId[]
): Nullable<Set<ToolCategoryId>> {
  if (isEmpty(categoryIds)) return null

  return new Set<ToolCategoryId>([...categoryIds, ...expandToolSpaceCategoryList(categoryIds)])
}

const ToolSpacePageMatchReasonByAvailability: Record<ToolDiscoveryAvailability, string> = {
  visible: '工具页已驻留，可直接调用完整 schema。',
  loadable: '工具页可按需换入；调用前用 tool_replace page-in。',
  requires_approval: '能力尚未启用；需要先通过 tool_replace 请求授权。',
  requires_user_action: '能力依赖外部连接器、工作区 root 或其他用户动作。',
  unavailable: '当前运行环境、权限、系统设置或角色边界不可用。',
}

function matchReasonForToolSpacePage(card: ToolSpacePage): string {
  return ToolSpacePageMatchReasonByAvailability[card.availability]
}

function isReflectEligibleToolSpacePage(card: ToolSpacePage): boolean {
  return card.kind === 'tool' && card.reflectEligible
}

export {
  buildPluginEntries,
  buildToolSpaceCategoryFilter,
  buildToolSpacePages,
  buildToolSpacePagesFromCapabilities,
  isPluginBackedToolCategory,
  isPromptFeatureEffectivelyEnabled,
  isReflectEligibleToolSpacePage,
  matchReasonForToolSpacePage,
  PluginBackedToolCategoryIds,
  PluginFeatureDescriptions,
  ToolSpacePageKindValues,
}
export type {
  PluginEntry,
  ToolSpacePage,
  ToolSpacePageKind,
  ToolSpacePageRisk,
  ToolSpaceReason,
  ToolSpaceResolverContext,
  ToolSpaceSchemaPolicy,
}
