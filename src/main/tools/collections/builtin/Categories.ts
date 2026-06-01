import { z } from 'zod'

import {
  getPromptFeatureLabel,
  getPromptFeatureManifest,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import {
  DefaultEnabledToolCategories,
  expandWorkspaceBundleInCategoryList,
  isWorkspaceBundleMemberCategory,
  ToolCategoryDefinitions,
} from '@velaros/core/constants/toolCategories'

import type {
  ChatPromptFeatureId,
  ToolCategoryId,
  ToolDescriptor,
} from '@shared/types'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolContext } from '../../ToolTypes'

const ToolAvailabilityValues = [
  'visible',
  'loadable',
  'requires_approval',
  'requires_user_action',
  'unavailable',
] as const
const ToolDiscoveryKindValues = ['tool', 'capability', 'plugin'] as const

export type ToolAvailability = (typeof ToolAvailabilityValues)[number]
export type ToolDiscoveryKind = (typeof ToolDiscoveryKindValues)[number]
export type ToolDiscoveryRisk =
  | 'none'
  | 'read'
  | 'write'
  | 'execute'
  | 'external'
  | 'destructive'
export type ToolSchemaState = 'visible' | 'hidden' | 'not_applicable'
export type ToolNextAction =
  | 'call_tool'
  | 'describe'
  | 'replace_page'
  | 'request_approval'
  | 'request_user_action'
  | 'none'

export interface ToolDiscoveryCard {
  id: string
  kind: ToolDiscoveryKind
  name: string
  categoryId: ToolCategoryId
  summary: string
  suitable: string[]
  forbidden: string[]
  aliases: string[]
  permissions: string[]
  risk: ToolDiscoveryRisk
  availability: ToolAvailability
  schemaState: ToolSchemaState
  nextAction: ToolNextAction
  description?: string
}

export interface ToolSearchResultEntry {
  id: string
  kind: ToolDiscoveryKind
  name: string
  categoryId: ToolCategoryId
  summary: string
  matchReason: string
  score: number
  availability: ToolAvailability
  risk: ToolDiscoveryRisk
  schemaState: ToolSchemaState
  nextAction: ToolNextAction
}

export const PluginBackedToolCategoryIds = new Set<ToolCategoryId>(['browser', 'office'])

export function isPluginBackedToolCategory(categoryId: ToolCategoryId): boolean {
  return PluginBackedToolCategoryIds.has(categoryId)
}

const toolDiscoveryCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter((categoryId) => !isWorkspaceBundleMemberCategory(categoryId as ToolCategoryId))
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

export const toolAvailabilitySchema = z.enum(ToolAvailabilityValues)
export const toolDiscoveryKindSchema = z.enum(ToolDiscoveryKindValues)
const toolSpaceBaseSchema = z.object({
  op: z
    .enum(['find', 'page', 'read', 'replace'])
    .describe(
      parameterDescription({
        description: 'ContextOS 工具空间操作。',
        values: [
          'find：按意图查找工具页。',
          'page：分页读取工具页表。',
          'read：读取指定工具页元数据。',
          'replace：换入/换出工具页，影响后续 AI SDK 暴露的 tools。',
        ],
      })
    ),
})

const toolSpaceFindSchema = toolSpaceBaseSchema.extend({
  op: z.literal('find'),
  query: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(
      parameterDescription({
        description: '要搜索的工具意图、能力名、工具名或任务短语。',
        usage: ['例如 workspace read、browser screenshot、生成 Word、计划。'],
      })
    ),
  kind: z
    .enum(['tool', 'capability', 'plugin', 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '搜索目标类型。',
      })
    ),
  availability: z
    .enum([...ToolAvailabilityValues, 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '按 ContextOS 工具页状态过滤。',
      })
    ),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description: '只搜索这些工具分类或能力分类。',
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(12)
    .describe(
      parameterDescription({
        description: '最多返回多少张工具页卡片。',
      })
    ),
})

const toolSpacePageSchema = toolSpaceBaseSchema.extend({
  op: z.literal('page'),
  kind: z
    .enum(['tool', 'capability', 'plugin', 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '分页读取的页类型。',
      })
    ),
  availability: z
    .enum([...ToolAvailabilityValues, 'all'])
    .default('all')
    .describe(
      parameterDescription({
        description: '按工具页状态过滤。',
      })
    ),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description: '只读取这些分类里的工具页。',
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(80)
    .default(24)
    .describe(
      parameterDescription({
        description: '本页最多返回多少张工具页。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor；第一页省略。',
      })
    ),
})

const toolSpaceReadSchema = toolSpaceBaseSchema.extend({
  op: z.literal('read'),
  ids: z
    .array(z.string().trim().min(1).max(180))
    .min(1)
    .max(12)
    .describe(
      parameterDescription({
        description: '要读取详情的工具页 id。',
        usage: ['从 tool_space(find/page) 返回的 id 中选择。'],
      })
    ),
  detail: z
    .enum(['brief', 'full', 'schema_preview'])
    .default('brief')
    .describe(
      parameterDescription({
        description:
          '详情级别。对已授权（visible/loadable）的具体工具页，schema_preview / full 会返回真实 inputSchema，可直接用于 tool_reflect 一次性调用；未授权的页仍只给说明。',
      })
    ),
  surface: z
    .enum(['preset', 'guided', 'direct', 'expert'])
    .optional()
    .describe(
      parameterDescription({
        description: '期望查看的工具表面；当前实现只用于返回说明，不改变会话状态。',
      })
    ),
})

const toolSpaceReplaceSchema = toolSpaceBaseSchema
  .extend({
    op: z.literal('replace'),
    pageIn: z
      .array(z.string().trim().min(1).max(180))
      .max(8)
      .default([])
      .describe(
        parameterDescription({
          description: '要换入的工具页 id。工具页会在后续轮次真实出现在 AI SDK tools 中；插件页只返回用户动作需求。',
        })
      ),
    pageOut: z
      .array(z.string().trim().min(1).max(180))
      .max(8)
      .default([])
      .describe(
        parameterDescription({
          description: '要降低驻留优先级或卸载的工具页 id。',
        })
      ),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .describe(
        parameterDescription({
          description: '为什么需要这次工具页替换。',
        })
      ),
  })
  .superRefine((value, issueCtx) => {
    if (!value.pageIn.isEmpty || !value.pageOut.isEmpty) {
      return
    }

    issueCtx.addIssue({
      code: 'custom',
      message: 'replace 至少需要 pageIn 或 pageOut 一个目标。',
      path: ['pageIn'],
    })
  })

export const toolSpaceSchema = z.discriminatedUnion('op', [
  toolSpaceFindSchema,
  toolSpacePageSchema,
  toolSpaceReadSchema,
  toolSpaceReplaceSchema,
])

export type ToolSpaceInput = z.input<typeof toolSpaceSchema>

interface PluginEntry {
  id: ChatPromptFeatureId
  label: string
  description: string
  toolCategoryIds: readonly ToolCategoryId[]
  enabled: boolean
}

export const PluginFeatureDescriptions: Partial<Record<ChatPromptFeatureId, string>> = {
  office: '完整 Office 产物能力：Word、Excel、PowerPoint、PDF 转换/编辑和 LaTeX PDF。',
  'office-document': '生成或编辑 Word 文档，适合报告、方案、说明书和长文档交付。',
  'office-spreadsheet': '生成或编辑 Excel / CSV 表格，适合数据整理、公式、表格报告和轻量分析。',
  'office-presentation': '生成 PowerPoint 演示文稿，适合汇报、方案路演和视觉化 deck。',
  'office-pdf-convert': '在 Word 与 PDF 之间转换，适合把文档导出为 PDF 或提取 PDF 文本到 Word。',
  'office-pdf-edit': '编辑 PDF 页面、标注、旋转和元数据，适合轻量 PDF 处理。',
  'office-latex-pdf': '用 LaTeX 生成 PDF，适合公式密集或排版要求较强的文档。',
  browser: '打开、检查和操作网页；可保存页面状态、截图或受控页面动作。',
  widget: '在对话中展示交互式组件或可视化图表；只有明确需要可视化/交互展示时再建议开启。',
}

function normalizeDescription(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function splitSearchTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[\s,，。/\\:：;；|]+/)
        .map((term) => term.trim())
        .filter(Boolean)
    ),
  ]
}

function scoreField(value: string, terms: readonly string[], weight: number): number {
  const normalized = value.toLowerCase()
  return terms.reduce((score, term) => score + (normalized.includes(term) ? weight : 0), 0)
}

function scoreCard(card: ToolDiscoveryCard, terms: readonly string[]): number {
  if (terms.isEmpty) {
    return 0
  }

  const aliasText = card.aliases.join(' ')
  const suitableText = card.suitable.join(' ')
  const forbiddenText = card.forbidden.join(' ')
  return (
    scoreField(card.id, terms, 24) +
    scoreField(card.name, terms, 32) +
    scoreField(card.categoryId, terms, 16) +
    scoreField(aliasText, terms, 20) +
    scoreField(card.summary, terms, 10) +
    scoreField(card.description ?? '', terms, 8) +
    scoreField(suitableText, terms, 6) +
    scoreField(forbiddenText, terms, 2)
  )
}

function matchReasonForCard(card: ToolDiscoveryCard): string {
  if (card.availability === 'visible') {
    return '工具页已驻留，可直接调用完整 schema。'
  }
  if (card.availability === 'loadable') {
    return '工具页可按需换入；调用前用 tool_space(replace) page-in。'
  }
  if (card.availability === 'requires_approval') {
    return '能力尚未启用；需要先通过 tool_space(replace) 请求授权。'
  }
  if (card.availability === 'requires_user_action') {
    return '能力依赖用户手动开启插件或连接器。'
  }
  return '当前运行环境或角色边界不可用。'
}

function riskForTool(tool: ToolDescriptor): ToolDiscoveryRisk {
  const permissions = tool.permissions ?? []
  if (permissions.includes('process:exec:unsafe')) {
    return 'destructive'
  }
  if (permissions.some((permission) => permission.startsWith('process:exec'))) {
    return 'execute'
  }
  if (
    permissions.some((permission) =>
      ['fs:write', 'memory:write'].includes(permission)
    )
  ) {
    return 'write'
  }
  if (
    permissions.some((permission) =>
      ['network', 'input:control', 'screen:capture', 'window:track', 'system:open', 'system:app'].includes(permission)
    )
  ) {
    return 'external'
  }
  if (
    permissions.some((permission) => ['fs:read', 'memory:read', 'workspace:root'].includes(permission))
  ) {
    return 'read'
  }
  return 'none'
}

function aliasesForTool(tool: ToolDescriptor): string[] {
  const pieces = tool.name
    .split(/[_-]+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
  return [...new Set([tool.name, ...pieces])]
}

function toolAvailability(input: {
  toolName: string
  categoryId: ToolCategoryId
  categoryEnabled: boolean
  visibleToolNames: ReadonlySet<string>
}): ToolAvailability {
  if (input.visibleToolNames.has(input.toolName)) {
    return 'visible'
  }
  if (input.categoryEnabled) {
    return 'loadable'
  }
  if (isPluginBackedToolCategory(input.categoryId)) {
    return 'requires_user_action'
  }

  return ToolCategoryDefinitions[input.categoryId]?.requiresExplicitEnable
    ? 'requires_approval'
    : 'unavailable'
}

function schemaStateForAvailability(availability: ToolAvailability): ToolSchemaState {
  return availability === 'visible' ? 'visible' : 'hidden'
}

function nextActionForAvailability(availability: ToolAvailability): ToolNextAction {
  switch (availability) {
    case 'visible':
      return 'call_tool'
    case 'loadable':
      return 'replace_page'
    case 'requires_approval':
      return 'request_approval'
    case 'requires_user_action':
      return 'request_user_action'
    case 'unavailable':
      return 'none'
  }
}

function capabilityAvailability(categoryId: ToolCategoryId, enabled: boolean): ToolAvailability {
  if (enabled) {
    return 'visible'
  }
  if (isPluginBackedToolCategory(categoryId)) {
    return 'requires_user_action'
  }
  return ToolCategoryDefinitions[categoryId]?.requiresExplicitEnable
    ? 'requires_approval'
    : 'unavailable'
}

function createToolCard(input: {
  tool: ToolDescriptor
  categoryId: ToolCategoryId
  categoryEnabled: boolean
  visibleToolNames: ReadonlySet<string>
}): ToolDiscoveryCard {
  const availability = toolAvailability({
    toolName: input.tool.name,
    categoryId: input.categoryId,
    categoryEnabled: input.categoryEnabled,
    visibleToolNames: input.visibleToolNames,
  })
  return {
    id: `tool:${input.tool.name}`,
    kind: 'tool',
    name: input.tool.name,
    categoryId: input.categoryId,
    summary: normalizeDescription(input.tool.description).truncate(180),
    suitable: [],
    forbidden: [],
    aliases: aliasesForTool(input.tool),
    permissions: [...(input.tool.permissions ?? [])],
    risk: riskForTool(input.tool),
    availability,
    schemaState: schemaStateForAvailability(availability),
    nextAction: nextActionForAvailability(availability),
    description: normalizeDescription(input.tool.description),
  }
}

function createCapabilityCard(input: {
  categoryId: ToolCategoryId
  enabled: boolean
}): ToolDiscoveryCard {
  const definition = ToolCategoryDefinitions[input.categoryId]
  const availability = capabilityAvailability(input.categoryId, input.enabled)
  return {
    id: `capability:${input.categoryId}`,
    kind: 'capability',
    name: input.categoryId,
    categoryId: input.categoryId,
    summary: definition?.description ?? input.categoryId,
    suitable: [],
    forbidden: [],
    aliases: [input.categoryId, definition?.label ?? input.categoryId],
    permissions: [],
    risk: 'none',
    availability,
    schemaState: 'not_applicable',
    nextAction:
      availability === 'visible'
        ? 'describe'
        : availability === 'requires_approval'
          ? 'request_approval'
          : availability === 'requires_user_action'
            ? 'request_user_action'
            : 'none',
    description: definition?.description,
  }
}

export function isPromptFeatureEffectivelyEnabled(
  enabledFeatures: ReadonlySet<ChatPromptFeatureId>,
  feature: ChatPromptFeatureId
): boolean {
  if (enabledFeatures.has(feature)) {
    return true
  }

  return feature !== 'office' && isOfficePromptFeature(feature) && enabledFeatures.has('office')
}

export function buildPluginEntries(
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

function createPluginCard(plugin: PluginEntry): ToolDiscoveryCard {
  const categoryId = plugin.toolCategoryIds[0] ?? 'general'
  return {
    id: `plugin:${plugin.id}`,
    kind: 'plugin',
    name: plugin.id,
    categoryId,
    summary: plugin.description,
    suitable: [],
    forbidden: [],
    aliases: [plugin.id, plugin.label],
    permissions: [],
    risk: 'external',
    availability: plugin.enabled ? 'visible' : 'requires_user_action',
    schemaState: 'not_applicable',
    nextAction: plugin.enabled ? 'describe' : 'request_user_action',
    description: plugin.description,
  }
}

export function buildToolDiscoveryCards(ctx: ToolContext): ToolDiscoveryCard[] {
  const visibleToolNames = new Set(ctx.getCurrentVisibleToolNames())
  const cards: ToolDiscoveryCard[] = []

  for (const entry of ctx.listToolCategories('all')) {
    cards.push(createCapabilityCard({ categoryId: entry.category.id, enabled: entry.enabled }))
    for (const tool of entry.tools) {
      cards.push(
        createToolCard({
          tool,
          categoryId: entry.category.id,
          categoryEnabled: entry.enabled,
          visibleToolNames,
        })
      )
    }
  }

  const enabledFeatures = new Set(ctx.codingSession.getEnabledPromptFeatures() as ChatPromptFeatureId[])
  cards.push(...buildPluginEntries(PluginPromptFeatures, enabledFeatures, true).map(createPluginCard))

  return cards
}

export function searchToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceFindSchema>
) {
  const terms = splitSearchTerms(input.query)
  const categoryFilter = input.categoryIds.isEmpty
    ? null
    : new Set<ToolCategoryId>(expandWorkspaceBundleInCategoryList(input.categoryIds))
  const kindFilter = input.kind === 'all' ? null : input.kind
  const availabilityFilter = input.availability === 'all' ? null : input.availability
  const scored = buildToolDiscoveryCards(ctx)
    .filter((card) => !kindFilter || card.kind === kindFilter)
    .filter((card) => !availabilityFilter || card.availability === availabilityFilter)
    .filter((card) => !categoryFilter || categoryFilter.has(card.categoryId))
    .map((card) => ({ card, score: scoreCard(card, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score
      }
      return left.card.name.localeCompare(right.card.name)
    })

  const page = scored.slice(0, input.limit)
  return {
    op: 'find' as const,
    query: input.query,
    pages: page.map(({ card, score }) => ({
      id: card.id,
      kind: card.kind,
      name: card.name,
      categoryId: card.categoryId,
      summary: card.summary,
      matchReason: matchReasonForCard(card),
      score,
      availability: card.availability,
      risk: card.risk,
      schemaState: card.schemaState,
      nextAction: card.nextAction,
    } satisfies ToolSearchResultEntry)),
    hasMore: scored.length > page.length,
    message:
      '这是 ContextOS 工具页表的检索结果；visible 可直接调用，loadable 需先 tool_space(replace) 换入，requires_approval / requires_user_action 需先处理能力或插件。',
  }
}

function parseToolSpaceCursor(cursor: Nullable<string> | undefined): number {
  if (!cursor) {
    return 0
  }

  const value = Number(cursor)
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function filterToolSpaceCards(
  cards: ToolDiscoveryCard[],
  input: {
    kind: 'tool' | 'capability' | 'plugin' | 'all'
    availability: ToolAvailability | 'all'
    categoryIds: ToolCategoryId[]
  }
): ToolDiscoveryCard[] {
  const categoryFilter = input.categoryIds.isEmpty
    ? null
    : new Set<ToolCategoryId>(expandWorkspaceBundleInCategoryList(input.categoryIds))
  const kindFilter = input.kind === 'all' ? null : input.kind
  const availabilityFilter = input.availability === 'all' ? null : input.availability

  return cards
    .filter((card) => !kindFilter || card.kind === kindFilter)
    .filter((card) => !availabilityFilter || card.availability === availabilityFilter)
    .filter((card) => !categoryFilter || categoryFilter.has(card.categoryId))
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind.localeCompare(right.kind)
      }
      if (left.categoryId !== right.categoryId) {
        return left.categoryId.localeCompare(right.categoryId)
      }
      return left.name.localeCompare(right.name)
    })
}

export function pageToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpacePageSchema>
) {
  const cards = filterToolSpaceCards(buildToolDiscoveryCards(ctx), input)
  const offset = parseToolSpaceCursor(input.cursor)
  const page = cards.slice(offset, offset + input.limit)
  const nextOffset = offset + page.length

  return {
    op: 'page' as const,
    filters: {
      kind: input.kind,
      availability: input.availability,
      categoryIds: input.categoryIds,
      limit: input.limit,
      cursor: toNullable(input.cursor),
    },
    page: {
      returnedPageCount: page.length,
      totalPageCount: cards.length,
      hasMore: nextOffset < cards.length,
      nextCursor: nextOffset < cards.length ? String(nextOffset) : null,
    },
    pages: page.map((card) => ({
      id: card.id,
      kind: card.kind,
      name: card.name,
      categoryId: card.categoryId,
      summary: card.summary,
      availability: card.availability,
      risk: card.risk,
      schemaState: card.schemaState,
      nextAction: card.nextAction,
    })),
    message: '这是 ContextOS 工具页表的一页；需要完整参数时用 tool_space(replace) 换入后，在下一轮 AI SDK tools 中调用。',
  }
}

/**
 * 一个工具页是否“reflect-eligible”：已授权（visible / loadable）的具体工具页。
 * 这类工具模型可以立即用 tool_reflect 一次性调用，因此 read 可以直接给出真实 schema。
 * requires_approval / requires_user_action / unavailable 的工具尚未授权，不暴露权威结构。
 */
function isReflectEligibleToolCard(card: ToolDiscoveryCard): boolean {
  return card.kind === 'tool' && (card.availability === 'visible' || card.availability === 'loadable')
}

function readToolSchema(
  ctx: ToolContext,
  card: ToolDiscoveryCard
): Nullable<{ profileId: string; description: string; schema: unknown }> {
  if (!isReflectEligibleToolCard(card) || !ctx.describeToolInputSchema) {
    return null
  }

  return ctx.describeToolInputSchema(card.name)
}

export function describeToolDiscoveryCards(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReadSchema>
) {
  const cardsById = new Map(buildToolDiscoveryCards(ctx).map((card) => [card.id, card]))
  const pages: Array<{
    id: string
    kind: ToolDiscoveryKind
    name: string
    categoryId: ToolCategoryId
    description: string
    permissions: string[]
    risk: ToolDiscoveryRisk
    availability: ToolAvailability
    schemaState: ToolSchemaState
    schemaPreview?: unknown
    inputSchema?: unknown
    reflectEligible?: boolean
    nextAction: ToolNextAction
  }> = []
  const missingIds: string[] = []

  for (const id of input.ids) {
    const card = cardsById.get(id)
    if (!card) {
      missingIds.push(id)
      continue
    }

    // reflect-eligible 的具体工具页：直接给出真实 input schema，模型可凭此构造 tool_reflect 参数，
    // 无需 page-in 占用固定工具空间。read 出来的 schema 是历史里的普通文本，不计入工具暴露预算。
    const resolvedSchema =
      input.detail === 'schema_preview' || input.detail === 'full' ? readToolSchema(ctx, card) : null
    const reflectEligible = isReflectEligibleToolCard(card)

    pages.push({
      id: card.id,
      kind: card.kind,
      name: card.name,
      categoryId: card.categoryId,
      description:
        input.detail === 'brief'
          ? card.summary
          : (card.description ?? card.summary),
      permissions: card.permissions,
      risk: card.risk,
      availability: card.availability,
      schemaState: card.schemaState,
      reflectEligible,
      inputSchema: resolvedSchema?.schema,
      schemaPreview:
        input.detail === 'schema_preview'
          ? {
              schemaState: card.schemaState,
              surface: resolvedSchema?.profileId ?? input.surface ?? null,
              hasAuthoritativeSchema: isPresent(resolvedSchema),
              note: isPresent(resolvedSchema)
                ? 'inputSchema 为真实参数结构，可直接用于 tool_reflect 一次性调用；需常驻请用 tool_space(replace) page-in。'
                : card.schemaState === 'visible'
                  ? '完整 schema 已在当前轮次工具定义中。'
                  : '该页尚未授权或非工具页；完整 schema 需先处理能力/插件或 page-in 后读取。',
            }
          : undefined,
      nextAction: card.nextAction,
    })
  }

  return {
    op: 'read' as const,
    pages,
    missingIds,
    message: missingIds.isEmpty
      ? '已读取工具页详情；reflect-eligible 工具页的 inputSchema 可直接用于 tool_reflect。'
      : '部分工具页 id 不存在；请回到 tool_space(find) 重新选择。',
  }
}

function protectedCategoryIds(categoryIds: readonly ToolCategoryId[]): ToolCategoryId[] {
  const protectedSet = new Set(DefaultEnabledToolCategories)
  return [...new Set(categoryIds.filter((id) => protectedSet.has(id)))]
}

export async function replaceToolSpacePages(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>
) {
  ctx.abortSignal.throwIfAborted()

  const cards = buildToolDiscoveryCards(ctx)
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  const pageIn = [...new Set(input.pageIn)]
  const pageOut = [...new Set(input.pageOut)]
  const missingPages = [...pageIn, ...pageOut].filter((id) => !cardsById.has(id))
  const preparedTools: string[] = []
  const pageOutTools: string[] = []
  const enabledCapabilities: ToolCategoryId[] = []
  const disabledCapabilities: ToolCategoryId[] = []
  const requiresApproval: string[] = []
  const requiresUserAction: string[] = []
  const skippedPages = [...missingPages]
  const pendingToolsAfterCapability: Array<{
    id: string
    name: string
    categoryId: ToolCategoryId
  }> = []

  for (const id of pageIn) {
    const card = cardsById.get(id)
    if (!card) {
      continue
    }
    // 已驻留/已启用的页 page-in 是 no-op：工具已可见、能力已启用，或插件已开启。
    // 注意：插件已启用时其 availability 也是 'visible'，必须先于下面的 plugin 分支判断，
    // 否则会把“已开启的插件”错误回报成 requiresUserAction。
    if (card.availability === 'visible') {
      continue
    }
    // 插件页与需要用户动作的页不静默开启，只回报用户动作需求。
    if (card.kind === 'plugin' || card.availability === 'requires_user_action') {
      requiresUserAction.push(id)
      continue
    }
    if (card.kind === 'capability') {
      if (card.availability !== 'requires_approval') {
        skippedPages.push(id)
        continue
      }
      enabledCapabilities.push(...expandWorkspaceBundleInCategoryList([card.categoryId]))
      continue
    }
    if (card.kind === 'tool') {
      if (card.availability === 'loadable') {
        preparedTools.push(card.name)
        continue
      }
      if (card.availability === 'requires_approval') {
        pendingToolsAfterCapability.push({
          id,
          name: card.name,
          categoryId: card.categoryId,
        })
        enabledCapabilities.push(...expandWorkspaceBundleInCategoryList([card.categoryId]))
        continue
      }
      skippedPages.push(id)
    }
  }

  const categoriesToEnable = [
    ...new Set(enabledCapabilities.filter((categoryId) => !isPluginBackedToolCategory(categoryId))),
  ]
  enabledCapabilities.length = 0
  if (!categoriesToEnable.isEmpty) {
    if (ctx.requestToolCategoryAccess) {
      const result = await ctx.requestToolCategoryAccess(categoriesToEnable, input.reason)
      enabledCapabilities.push(...result.enabledCategories)
      if (!result.approved) {
        requiresApproval.push(...pageIn.filter((id) => id.startsWith('capability:')))
      }
    } else {
      ctx.codingSession.enableToolCategories(categoriesToEnable, input.reason)
      enabledCapabilities.push(...categoriesToEnable)
    }
  }

  const enabledCapabilitySet = new Set(enabledCapabilities)
  for (const pending of pendingToolsAfterCapability) {
    if (enabledCapabilitySet.has(pending.categoryId)) {
      preparedTools.push(pending.name)
      continue
    }
    requiresApproval.push(pending.id)
  }

  if (!preparedTools.isEmpty) {
    ctx.codingSession.enableToolNames(preparedTools, input.reason)
  }

  for (const id of pageOut) {
    const card = cardsById.get(id)
    if (!card) {
      continue
    }
    if (card.kind === 'tool') {
      pageOutTools.push(card.name)
      continue
    }
    if (card.kind === 'capability') {
      const categories = expandWorkspaceBundleInCategoryList([card.categoryId])
      const protectedCategories = protectedCategoryIds(categories)
      const toDisable = categories.filter((categoryId) => !protectedCategories.includes(categoryId))
      if (!toDisable.isEmpty) {
        disabledCapabilities.push(...toDisable)
      }
      skippedPages.push(...protectedCategories.map((categoryId) => `capability:${categoryId}`))
      continue
    }
    requiresUserAction.push(id)
  }

  if (!disabledCapabilities.isEmpty) {
    ctx.codingSession.disableToolCategories([...new Set(disabledCapabilities)], input.reason)
  }
  if (!pageOutTools.isEmpty) {
    ctx.codingSession.disableToolNames?.([...new Set(pageOutTools)], input.reason)
  }

  return {
    op: 'replace' as const,
    pageIn,
    pageOut,
    preparedTools: [...new Set(preparedTools)],
    pageOutTools: [...new Set(pageOutTools)],
    enabledCapabilities: [...new Set(enabledCapabilities)],
    disabledCapabilities: [...new Set(disabledCapabilities)],
    requiresApproval: [...new Set(requiresApproval)],
    requiresUserAction: [...new Set(requiresUserAction)],
    skippedPages: [...new Set(skippedPages)],
    unavailableTargets: [...new Set(skippedPages)],
    nextTurnHint:
      preparedTools.isEmpty && enabledCapabilities.isEmpty
        ? '没有新的工具页被换入；请根据 requiresApproval / requiresUserAction / skippedPages 处理。'
        : '工具页替换已记录；下一轮 AI SDK tools 会按固定工具空间预算动态暴露实际可调用工具 schema。',
    message: 'ContextOS 工具页替换已处理。',
  }
}

export async function runToolSpace(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceSchema>
) {
  if (input.op === 'find') {
    return searchToolDiscoveryCards(ctx, input)
  }
  if (input.op === 'page') {
    return pageToolDiscoveryCards(ctx, input)
  }
  if (input.op === 'read') {
    return describeToolDiscoveryCards(ctx, input)
  }

  return replaceToolSpacePages(ctx, input)
}
