import { z } from 'zod'

import { decideToolCategoryAccess } from '@velaros/agent-runtime'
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
  ToolCategoryDefinitions,
} from '@velaros/core/constants/toolCategories'

import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@shared/types'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'

const PluginBackedToolCategoryIds = new Set<ToolCategoryId>(['browser', 'office'])

function isPluginBackedToolCategory(categoryId: ToolCategoryId): boolean {
  return PluginBackedToolCategoryIds.has(categoryId)
}

const toolMapCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions).sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

const viewToolMapSchema = z.object({
  categoryIds: z
    .array(toolMapCategorySchema)
    .max(8)
    .default([])
    .describe('只查看这些工具分类；为空表示查看所有非插件按需分类。'),
  toolNamePrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('按工具名前缀过滤。适合已知道大致工具名前缀时缩小 manifest。'),
  limit: z.number().int().min(1).max(100).default(80).describe('本页最多返回多少个工具名。'),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe('上一页返回的 nextCursor；第一页省略。'),
})

type ViewToolMapInput = z.input<typeof viewToolMapSchema>

interface ViewToolMapEntry {
  categoryId: ToolCategoryId
  toolName: string
}

function parseToolMapCursor(cursor: Nullable<string> | undefined): number {
  if (!cursor) {
    return 0
  }

  const value = Number(cursor)
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function groupToolMapEntries(entries: ViewToolMapEntry[]) {
  const groups = new Map<ToolCategoryId, string[]>()
  entries.forEach((entry) => {
    const toolNames = groups.get(entry.categoryId) ?? []
    toolNames.push(entry.toolName)
    groups.set(entry.categoryId, toolNames)
  })

  return [...groups.entries()].map(([categoryId, toolNames]) => ({ categoryId, toolNames }))
}

const listAvailableToolsSchema = z.object({
  categoryIds: z
    .array(toolMapCategorySchema)
    .max(12)
    .default([])
    .describe('只列出这些已启用分类中的当前可见工具；为空表示查看所有当前可见分类。'),
  toolNamePrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('按工具名前缀过滤当前可见工具。'),
  limit: z.number().int().min(1).max(100).default(80).describe('本页最多返回多少个工具。'),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe('上一页返回的 nextCursor；第一页省略。'),
  includeDescriptions: z
    .boolean()
    .default(true)
    .describe('是否返回简短工具说明；只需要名称时设为 false 以节省上下文。'),
})

type ListAvailableToolsInput = z.input<typeof listAvailableToolsSchema>

interface AvailableToolEntry {
  categoryId: ToolCategoryId
  label: string
  name: string
  description: string
}

function groupAvailableToolEntries(
  entries: AvailableToolEntry[],
  options: { includeDescriptions: boolean }
) {
  const groups = new Map<ToolCategoryId, { label: string; tools: AvailableToolEntry[] }>()
  entries.forEach((entry) => {
    const group = groups.get(entry.categoryId) ?? { label: entry.label, tools: [] }
    group.tools.push(entry)
    groups.set(entry.categoryId, group)
  })

  return [...groups.entries()].map(([id, group]) => ({
    id,
    label: group.label,
    tools: group.tools.map((tool) => ({
      name: tool.name,
      ...(options.includeDescriptions ? { description: tool.description } : {}),
    })),
  }))
}

const viewToolMap: VelaTool<ViewToolMapInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '按需能力的索引工具：分页返回非插件 categoryId→toolNames、以及尚未启用的 requestableCategoryIds；不含描述与参数。' +
      '完整字段说明只用本轮工具 schema；若只缺少少量工具 schema，先用 load_tool_schemas 精确加载。整体调用顺序见系统 prompt「Agent 工具执行链路」。',
  }),
  schema: viewToolMapSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ categoryIds = [], toolNamePrefix, limit = 80, cursor }, ctx) => {
    const allCategories = ctx.listToolCategories('all')
    const categoryFilter = categoryIds.isEmpty ? null : new Set<ToolCategoryId>(categoryIds)
    const normalizedPrefix = toolNamePrefix?.trim()
    // 全局分类始终在 schema 中；插件分类只能由用户手动开启，也不列入 enable_tool_categories 索引。
    const requestableNonPluginCategories = allCategories.filter(
      (entry) =>
        entry.category.requiresExplicitEnable &&
        !isPluginBackedToolCategory(entry.category.id) &&
        (!categoryFilter || categoryFilter.has(entry.category.id))
    )

    const enabledCategories = requestableNonPluginCategories.filter((entry) => entry.enabled)
    const filteredEnabledEntries = enabledCategories.flatMap((entry) =>
      entry.tools
        .map((tool) => ({ categoryId: entry.category.id, toolName: tool.name }))
        .filter((entry) => !normalizedPrefix || entry.toolName.startsWith(normalizedPrefix))
    )
    const offset = parseToolMapCursor(cursor)
    const pageEntries = filteredEnabledEntries.slice(offset, offset + limit)
    const nextOffset = offset + pageEntries.length
    const requestableCategories = requestableNonPluginCategories.filter(
      (entry) =>
        !entry.enabled &&
        entry.tools.some((tool) => !normalizedPrefix || tool.name.startsWith(normalizedPrefix))
    )

    return {
      viewMapHint:
        '本结果不含分类或工具的说明与参数结构；缺分类用 enable_tool_categories，已知工具名但 schema 未暴露用 load_tool_schemas。插件缺失时用 list_inactive_plugins 查询。hasMore=true 时用 nextCursor 继续翻页。',
      filters: {
        categoryIds,
        toolNamePrefix: normalizedPrefix ?? null,
        limit,
        cursor: cursor ?? null,
      },
      page: {
        returnedToolCount: pageEntries.length,
        totalToolCount: filteredEnabledEntries.length,
        hasMore: nextOffset < filteredEnabledEntries.length,
        nextCursor: nextOffset < filteredEnabledEntries.length ? String(nextOffset) : null,
      },
      enabled: groupToolMapEntries(pageEntries),
      requestableCategoryIds: requestableCategories.map((entry) => entry.category.id),
    }
  },
}

const listAvailableTools: VelaTool<ListAvailableToolsInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '分页列出当前上下文真实可用的工具清单，可按分类、工具名前缀过滤，并可省略说明以节省上下文。' +
      '用户询问“你能用哪些工具/工具列表/有哪些能力”时必须先调用本工具；只能根据返回值回答，不要编造未返回的工具名。',
    suitable: [
      '回答用户询问当前可用工具、核对某类工具是否已暴露、或在调用前确认工具名。',
      '当前可见工具很多时，用 categoryIds/toolNamePrefix/limit/cursor 分页缩小返回。',
    ],
    forbidden: [
      '不要把未返回的工具说成可用；不要用本工具推断参数结构，参数只看本轮 schema 或 load_tool_schemas 后的 schema。',
    ],
    usage: [
      '无参数调用会返回第一页当前可见工具；hasMore=true 时用 nextCursor 继续翻页。',
      '只需要工具名时传 includeDescriptions=false；需要尚未启用的按需分类索引用 view_tool_map。',
    ],
    examples: [
      '查看所有可见工具第一页：{}',
      '查看工作区读取相关工具：{ "categoryIds": ["workspace-inspect"], "toolNamePrefix": "velaros_workspace_read", "limit": 20 }',
    ],
  }),
  schema: listAvailableToolsSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    { categoryIds = [], toolNamePrefix, limit = 80, cursor, includeDescriptions = true },
    ctx
  ) => {
    const visibleToolNames = ctx.getCurrentVisibleToolNames?.()
    const visibleToolSet =
      visibleToolNames && !visibleToolNames.isEmpty ? new Set(visibleToolNames) : null
    const categoryFilter = categoryIds.isEmpty ? null : new Set<ToolCategoryId>(categoryIds)
    const normalizedPrefix = toolNamePrefix?.trim()
    const availableToolEntries = ctx
      .listToolCategories('enabled')
      .filter((entry) => !categoryFilter || categoryFilter.has(entry.category.id))
      .flatMap((entry) =>
        entry.tools
          .filter((tool) => !visibleToolSet || visibleToolSet.has(tool.name))
          .filter((tool) => !normalizedPrefix || tool.name.startsWith(normalizedPrefix))
          .map((tool) => ({
            categoryId: entry.category.id,
            label: entry.category.label,
            name: tool.name,
            description: tool.description.replace(/\s+/g, ' ').trim(),
          }))
      )
    const offset = parseToolMapCursor(cursor)
    const pageEntries = availableToolEntries.slice(offset, offset + limit)
    const nextOffset = offset + pageEntries.length

    return {
      filters: {
        categoryIds,
        toolNamePrefix: normalizedPrefix ?? null,
        limit,
        cursor: cursor ?? null,
        includeDescriptions,
      },
      page: {
        returnedToolCount: pageEntries.length,
        totalToolCount: availableToolEntries.length,
        hasMore: nextOffset < availableToolEntries.length,
        nextCursor: nextOffset < availableToolEntries.length ? String(nextOffset) : null,
      },
      categories: groupAvailableToolEntries(pageEntries, { includeDescriptions }),
      toolCount: pageEntries.length,
      message:
        '这是当前上下文真实可见工具的分页清单；若工具不在已读取页面中，不要声称可用，hasMore=true 时用 nextCursor 继续翻页。工具参数请读取本轮工具 schema；已知工具名但 schema 未暴露时用 load_tool_schemas。',
    }
  },
}

const loadToolSchemasSchema = z.object({
  toolNames: z
    .array(z.string().trim().min(1).max(160))
    .min(1)
    .max(8)
    .describe(
      '要在后续模型轮次精确注入 schema 的工具名。先从 view_tool_map 或 list_available_tools 返回值中选择，不要猜名字。'
    ),
  reason: z.string().trim().min(1).max(240).describe('为什么当前任务需要这些具体工具 schema。'),
})

type LoadToolSchemasInput = z.infer<typeof loadToolSchemasSchema>

const loadToolSchemas: VelaTool<LoadToolSchemasInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '按工具名请求后续轮次注入具体工具 schema，并把这些工具加入运行模式预算保护。' +
      '适合已经通过 view_tool_map 定位到工具名，但当前 run profile/schema 预算没有暴露对应工具参数时使用。' +
      '本工具只做加载请求和轻量 manifest 返回，不返回完整参数 schema；调用后下一轮再按新的本轮工具 schema 使用目标工具。',
    suitable: ['compact/tiny 或工具很多时，先看 manifest，再只加载少量真正需要调用的工具 schema。'],
    forbidden: [
      '不要用来开启插件；不要猜工具名；不要一次加载整类工具。缺分类时用 enable_tool_categories，缺插件时用 list_inactive_plugins。',
    ],
    usage: [
      '从 view_tool_map.enabled[].toolNames 或 list_available_tools 返回里挑 1-8 个工具名，传 toolNames 和 reason；下一轮根据实际暴露的 schema 调用。',
    ],
    examples: [
      '需要 evidence pack 细节时：toolNames=["velaros_workspace_build_evidence"]。',
      '需要补丁事务时：toolNames=["velaros_workspace_prepare_edit","velaros_workspace_commit_edit"]。',
    ],
  }),
  schema: loadToolSchemasSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ toolNames, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const requestedToolNames = [...new Set(toolNames.map((name) => name.trim()).filter(Boolean))]
    const visibleToolNames = new Set(ctx.getCurrentVisibleToolNames?.() ?? [])
    const toolCategoryByName = new Map<string, ToolCategoryId>()
    for (const entry of ctx.listToolCategories('all')) {
      for (const tool of entry.tools) {
        toolCategoryByName.set(tool.name, entry.category.id)
      }
    }

    const knownToolNames = requestedToolNames.filter((name) => toolCategoryByName.has(name))
    const pluginToolNames = knownToolNames.filter((name) => {
      const categoryId = toolCategoryByName.get(name)
      return isPresent(categoryId) && isPluginBackedToolCategory(categoryId)
    })
    const loadableToolNames = knownToolNames.filter((name) => !pluginToolNames.includes(name))
    const alreadyVisibleToolNames = loadableToolNames.filter((name) => visibleToolNames.has(name))
    const loadedToolNames = loadableToolNames.filter((name) => !visibleToolNames.has(name))
    const missingToolNames = requestedToolNames.filter((name) => !toolCategoryByName.has(name))
    const activatedCategoryIds = [
      ...new Set(loadableToolNames.map((name) => toolCategoryByName.get(name)).filter(isPresent)),
    ]

    if (!activatedCategoryIds.isEmpty) {
      ctx.codingSession.enableToolCategories(activatedCategoryIds, reason)
    }
    if (!loadedToolNames.isEmpty) {
      ctx.codingSession.enableToolNames?.(loadedToolNames, reason)
    }

    return {
      requestedToolNames,
      loadedToolNames,
      alreadyVisibleToolNames,
      pluginToolNames,
      missingToolNames,
      activatedCategoryIds,
      nextTurnHint:
        loadedToolNames.isEmpty && !pluginToolNames.isEmpty
          ? '插件工具不能由模型自动加载；请先用 list_inactive_plugins 查询，再用 show_user_action_cards 请求用户手动开启插件。'
          : !pluginToolNames.isEmpty
            ? '已请求在下一轮注入非插件工具 schema；插件工具需先用 list_inactive_plugins 查询并请求用户手动开启。'
            : loadedToolNames.isEmpty && alreadyVisibleToolNames.length === loadableToolNames.length
              ? '这些工具已经在当前轮次可见；请直接按本轮 schema 调用。'
              : '已请求在下一轮注入这些工具 schema；下一轮只按实际暴露的工具 schema 调用。',
      message:
        missingToolNames.isEmpty && pluginToolNames.isEmpty
          ? '工具 schema 加载请求已记录。'
          : '部分工具名无法自动加载；请根据 missingToolNames/pluginToolNames 重新选择或请求用户开启插件。',
    }
  },
}

/** 只能显式启用需要审批的非插件类别，默认类别不应重复申请。 */
const toolCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter(
      (categoryId) =>
        ToolCategoryDefinitions[categoryId as ToolCategoryId].requiresExplicitEnable &&
        !isPluginBackedToolCategory(categoryId as ToolCategoryId)
    )
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

/** prompt feature 白名单，避免未知 feature 直接扩展工具权限。 */
const pluginPromptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)

const enableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe(
        '本次对话需要启用的非插件工具分类。插件能力不要通过本工具启用；请先用 list_inactive_plugins 查询，再请用户手动开启。' +
          '进入项目工作区后 workspace-inspect、workspace-edit、workspace-execute 会自动启用；通常不需要再申请 workspace。'
      ),
    reason: z.string().min(1).describe('为什么需要这些能力的简短说明'),
  })
  .superRefine((value, issueCtx) => {
    // categories 至少要申请一个，否则工具调用没有意义。
    if (!value.categories.isEmpty) {
      return
    }

    issueCtx.addIssue({
      code: 'custom',
      message: '至少需要请求一个非插件工具分类。',
      path: ['categories'],
    })
  })

type EnableToolCategoriesInput = z.infer<typeof enableToolCategoriesSchema>

/** disable_tool_categories：与 enable 对称；默认类别不可卸载。 */
const disableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe(
        '要从本会话卸载的工具分类。传 workspace 将一并卸载 workspace-inspect、workspace-edit、workspace-execute。'
      ),
    promptFeatures: z
      .array(pluginPromptFeatureSchema)
      .max(10)
      .default([])
      .describe('要从本会话卸载的插件能力标记（与聊天插件 prompt feature 同源）。'),
    reason: z.string().min(1).describe('为什么不再需要这些能力的简短说明'),
  })
  .superRefine((value, issueCtx) => {
    if (!value.categories.isEmpty || !value.promptFeatures.isEmpty) {
      return
    }

    issueCtx.addIssue({
      code: 'custom',
      message: '至少需要指定一个工具分类或插件能力才能卸载。',
      path: ['categories'],
    })
  })

type DisableToolCategoriesInput = z.infer<typeof disableToolCategoriesSchema>

const inactivePluginIntentSchema = z
  .enum(['all', 'browser', 'office', 'document', 'spreadsheet', 'presentation', 'pdf', 'widget'])
  .default('all')

const listInactivePluginsSchema = z.object({
  intent: inactivePluginIntentSchema.describe(
    '按任务意图筛选插件。只有确实需要浏览器、Office 产物或可视化组件时才查询对应意图；不确定时用 all。'
  ),
  pluginIds: z
    .array(pluginPromptFeatureSchema)
    .max(10)
    .default([])
    .describe('只查看这些插件 prompt feature；为空表示按 intent 查看。'),
  pluginIdPrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('按插件 id 前缀过滤，例如 office-。'),
  includeEnabled: z.boolean().default(false).describe('是否同时返回已经开启的插件。'),
  includeDescriptions: z
    .boolean()
    .default(true)
    .describe('是否返回插件说明；只需要 id/label 时设为 false 以节省上下文。'),
  limit: z.number().int().min(1).max(50).default(20).describe('本页最多返回多少个插件。'),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe('上一页返回的 nextCursor；第一页省略。'),
})

type InactivePluginIntent = z.infer<typeof inactivePluginIntentSchema>
type ListInactivePluginsInput = z.input<typeof listInactivePluginsSchema>

const PluginFeatureDescriptions: Partial<Record<ChatPromptFeatureId, string>> = {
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

const PluginIntentFeatureMap: Record<InactivePluginIntent, ChatPromptFeatureId[]> = {
  all: [...PluginPromptFeatures],
  browser: ['browser'],
  office: ['office'],
  document: ['office-document'],
  spreadsheet: ['office-spreadsheet'],
  presentation: ['office-presentation'],
  pdf: ['office-pdf-convert', 'office-pdf-edit', 'office-latex-pdf'],
  widget: ['widget'],
}

function isPromptFeatureEffectivelyEnabled(
  enabledFeatures: ReadonlySet<ChatPromptFeatureId>,
  feature: ChatPromptFeatureId
): boolean {
  if (enabledFeatures.has(feature)) {
    return true
  }

  return feature !== 'office' && isOfficePromptFeature(feature) && enabledFeatures.has('office')
}

function buildPluginEntries(
  features: readonly ChatPromptFeatureId[],
  enabledFeatures: ReadonlySet<ChatPromptFeatureId>,
  includeEnabled: boolean
) {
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

function selectSuggestedPromptFeatures(
  intent: InactivePluginIntent,
  inactiveFeatures: readonly ChatPromptFeatureId[]
): ChatPromptFeatureId[] {
  if (intent === 'all') {
    return inactiveFeatures.filter((feature) => {
      const manifest = getPromptFeatureManifest(feature)
      return !manifest?.parentId
    })
  }

  if (intent === 'office' && inactiveFeatures.includes('office')) {
    return ['office']
  }

  return [...inactiveFeatures]
}

/** 用户确认卡片中的工具分类一行；含 workspace 虚拟总开关时用人话描述。 */
function formatCategoryLineForConfirmation(rawCategories: ToolCategoryId[]): Nullable<string> {
  if (rawCategories.isEmpty) {
    return null
  }

  const hasWorkspaceBundle = rawCategories.includes('workspace')
  const rest = rawCategories.filter((id) => id !== 'workspace')
  const segments: string[] = []
  if (hasWorkspaceBundle) {
    segments.push('工作区（检索、修改、验证与执行，一键全部）')
  }
  if (!rest.isEmpty) {
    segments.push(...rest)
  }

  return `工具分类：${segments.join('、')}`
}

/** 构建用户确认文案，明确本次要加载哪些非插件类别以及原因。 */
function formatEnableToolConfirmationMessage(input: {
  rawCategoryRequest: ToolCategoryId[]
  reason: string
}): string {
  const categoryText = formatCategoryLineForConfirmation(input.rawCategoryRequest)

  return [
    '模型请求加载按需能力。',
    categoryText,
    `原因：${input.reason}`,
    '允许后会在后续步骤中开放相关工具。插件能力必须由用户在页面上手动开启，不走这里的授权。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

/** enable_tool_categories 返回里提示：细则在加载后的 schema；分类索引用 view_tool_map */
const ENABLE_TOOL_CATEGORIES_SCHEMA_HINT =
  '加载成功后，完整描述与参数见本轮工具 schema；按需分类与工具名索引请用 view_tool_map，可按 categoryIds/toolNamePrefix/limit/cursor 分页。'

/**
 * enable_tool_categories 返回给模型的分类快照：分类 id、启用态、该分类下全部工具名（无描述）。
 */
function summarizeToolCategoriesForModel(ctx: ToolContext) {
  return ctx.listToolCategories('all').map((entry) => ({
    id: entry.category.id,
    enabled: entry.enabled,
    tools: entry.tools.map((tool) => tool.name),
  }))
}

function buildCapabilityAutoApprovalNotice(input: {
  categories: ToolCategoryId[]
  promptFeatures: ChatPromptFeatureId[]
  reason: string
}): CapabilityAutoApprovalNotice {
  const approvedAt = Date.now()

  return {
    id: `capability-auto-approval:${[
      input.categories.join(',') || 'none',
      input.promptFeatures.join(',') || 'none',
      approvedAt,
    ].join(':')}`,
    categories: input.categories,
    promptFeatures: input.promptFeatures,
    reason: input.reason,
    message: '会话权限已自动批准这次按需能力请求。',
    approvedAt,
  }
}

/** 查询当前未开启插件；展示卡片由 show_user_action_cards 负责。 */
const listInactivePlugins: VelaTool<ListInactivePluginsInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '分页查询当前对话尚未手动开启的插件 manifest，可按意图、插件 id、前缀过滤，并可省略说明以节省上下文。此工具只读，不会开启插件，也不会触发自动批准。' +
      '只有任务确实需要缺失插件时再用；例如网页/URL 操作用 browser，Office 产物用 office/document/spreadsheet/presentation/pdf，Widget 可有可无时不要主动推。' +
      '若需要让用户点击开启，请再调用 show_user_action_cards，并由模型自行决定 blocking=true/false 以及卡片文案、图标和动作参数；当前任务必须依赖插件时显式传 blocking=true。',
    suitable: [
      '需要确认 Browser Use、Office 或 Widget 插件是否已经开启，或需要给用户构造开启插件卡片前查询准确 prompt feature。',
      '插件清单很多或只需 id 时，用 pluginIds/pluginIdPrefix/limit/cursor/includeDescriptions 缩小返回。',
    ],
    forbidden: [
      '不要用它开启插件；不要在插件不属于当前任务硬依赖时主动推销；不要把未读取页面里的插件说成已确认可用。',
    ],
    usage: [
      '先按 intent 查询；hasMore=true 时用 nextCursor 继续翻页。只需要 prompt feature 时传 includeDescriptions=false。',
      '必须依赖缺失插件时，再用 show_user_action_cards 构造 blocking=true 的插件开启卡；可选插件用 blocking=false。',
    ],
    examples: [
      '网页任务：{ "intent": "browser", "limit": 5 }',
      '查看 Office 子插件 id：{ "intent": "all", "pluginIdPrefix": "office-", "includeDescriptions": false, "limit": 10 }',
    ],
  }),
  schema: listInactivePluginsSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    {
      intent = 'all',
      pluginIds = [],
      pluginIdPrefix,
      includeEnabled = false,
      includeDescriptions = true,
      limit = 20,
      cursor,
    },
    ctx
  ) => {
    const enabledFeatures = new Set(ctx.codingSession.getEnabledPromptFeatures?.() ?? [])
    const requestedPluginIds = normalizePromptFeatures(pluginIds)
    const normalizedPrefix = pluginIdPrefix?.trim()
    const features = requestedPluginIds.isEmpty ? PluginIntentFeatureMap[intent] : requestedPluginIds
    const plugins = buildPluginEntries(features, enabledFeatures, includeEnabled).filter(
      (plugin) => !normalizedPrefix || plugin.id.startsWith(normalizedPrefix)
    )
    const offset = parseToolMapCursor(cursor)
    const pagePlugins = plugins.slice(offset, offset + limit)
    const nextOffset = offset + pagePlugins.length
    const inactiveFeatures = pagePlugins.filter((plugin) => !plugin.enabled).map((plugin) => plugin.id)
    const totalInactivePluginCount = plugins.filter((plugin) => !plugin.enabled).length
    const suggestedPromptFeatures =
      normalizedPrefix || !requestedPluginIds.isEmpty
        ? inactiveFeatures
        : selectSuggestedPromptFeatures(intent, inactiveFeatures)

    return {
      filters: {
        intent,
        pluginIds: requestedPluginIds,
        pluginIdPrefix: normalizedPrefix ?? null,
        includeEnabled,
        includeDescriptions,
        limit,
        cursor: cursor ?? null,
      },
      intent,
      plugins: pagePlugins.map((plugin) => ({
        id: plugin.id,
        label: plugin.label,
        ...(includeDescriptions ? { description: plugin.description } : {}),
        toolCategoryIds: plugin.toolCategoryIds,
        enabled: plugin.enabled,
      })),
      page: {
        returnedPluginCount: pagePlugins.length,
        totalPluginCount: plugins.length,
        totalInactivePluginCount,
        hasMore: nextOffset < plugins.length,
        nextCursor: nextOffset < plugins.length ? String(nextOffset) : null,
      },
      inactivePluginIds: inactiveFeatures,
      suggestedPromptFeatures,
      message: totalInactivePluginCount === 0
        ? '当前筛选范围内的插件都已经开启；请直接使用本轮已暴露的具体工具。'
        : '这些插件尚未开启。若当前任务必须依赖它们，请调用 show_user_action_cards 构造用户动作卡片，并显式传 blocking=true；不要尝试自动开启。hasMore=true 时用 nextCursor 继续翻页。',
    }
  },
}

/** 申请启用按需非插件工具类别。 */
const enableToolCategories: VelaTool<EnableToolCategoriesInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '向用户申请按需加载非插件工具分类（categories）。获批后，对应工具的完整定义出现在本轮工具列表/schema；不要用本工具返回值当作参数手册。' +
      '流程要点见系统 prompt「Agent 工具执行链路」；加载前可用 view_tool_map 查看可申请分类 id。' +
      'Office、Browser Use 或 Widget 等插件不能由模型通过本工具开启；缺插件时用 list_inactive_plugins 查询，再用 show_user_action_cards 构造需要的用户动作卡片。' +
      '项目 workspace 工具在进入项目工作区后会自动启用，通常不要为 workspace 单独调用本工具。',
  }),
  schema: enableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const skippedPluginCategories = categories.filter(isPluginBackedToolCategory)
    const rawToolCategoryRequest = [
      ...new Set(categories.filter((categoryId) => !isPluginBackedToolCategory(categoryId))),
    ]
    const requestedCategories = expandWorkspaceBundleInCategoryList(rawToolCategoryRequest)
    const enabledCategoriesBefore = ctx.codingSession.getEnabledToolCategories()
    const enabledPromptFeaturesBefore = ctx.codingSession.getEnabledPromptFeatures?.() ?? []

    if (requestedCategories.isEmpty) {
      return {
        enabled: false,
        approved: false,
        autoApproved: false,
        pluginActivationRequired: !skippedPluginCategories.isEmpty,
        reason,
        skippedCategories: [],
        skippedPluginCategories,
        enabledCategories: enabledCategoriesBefore,
        enabledPromptFeatures: enabledPromptFeaturesBefore,
        categories: summarizeToolCategoriesForModel(ctx),
        toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
        message: !skippedPluginCategories.isEmpty
          ? '插件能力不能由模型自动开启。请先用 list_inactive_plugins 查询，再用 show_user_action_cards 构造用户动作卡片。'
          : '没有可加载的非插件工具分类。',
      }
    }

    // 若类别和 feature 都已启用，直接返回，避免重复弹确认。
    const alreadyEnabled =
      !!requestedCategories.length &&
      requestedCategories.every((categoryId) => enabledCategoriesBefore.includes(categoryId))

    if (alreadyEnabled) {
      return {
        enabled: false,
        approved: true,
        reason,
        skippedCategories: [],
        enabledCategories: enabledCategoriesBefore,
        enabledPromptFeatures: enabledPromptFeaturesBefore,
        categories: summarizeToolCategoriesForModel(ctx),
        toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
        message: '请求的工具分类已为当前对话启用，无需重复加载；请直接调用对应具体工具继续执行。',
      }
    }

    let autoApproved = false
    let capabilityAutoApprovalNotice: Nullable<CapabilityAutoApprovalNotice> = null

    // 有 execution 时走统一确认流程，让用户决定是否加载能力。
    if (ctx.execution) {
      const decision = await ctx.execution.awaitConfirmationDecision(
        formatEnableToolConfirmationMessage({
          rawCategoryRequest: rawToolCategoryRequest,
          reason,
        }),
        ctx.abortSignal,
        { approvalRisk: 'low' }
      )
      autoApproved = isTrue(decision.autoApproved)
      capabilityAutoApprovalNotice = autoApproved
        ? buildCapabilityAutoApprovalNotice({
            categories: requestedCategories,
            promptFeatures: [],
            reason,
          })
        : null

      if (!decision.approved) {
        return {
          enabled: false,
          approved: false,
          autoApproved,
          reason,
          skippedCategories: requestedCategories,
          enabledCategories: ctx.codingSession.getEnabledToolCategories(),
          enabledPromptFeatures: ctx.codingSession.getEnabledPromptFeatures?.() ?? [],
          categories: summarizeToolCategoriesForModel(ctx),
          toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
          message: decision.message || '用户拒绝了工具分类加载请求。',
        }
      }
    }

    // 再按运行时状态过滤：browser 隔离、缺失工作区、target 锁定等都在这里生效。
    const decisions = requestedCategories.map((categoryId) => ({
      categoryId,
      decision: decideToolCategoryAccess(categoryId, {
        roleId: ctx.role.id,
        browserModeActive: ctx.isBrowserModeActive(),
        hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
      }),
    }))
    const enabledNow = decisions
      .filter((entry) => entry.decision.allowed)
      .map((entry) => entry.categoryId)
    const skippedCategories = requestedCategories.filter(
      (categoryId) => !enabledNow.includes(categoryId)
    )
    // skippedReasons 用于生成更具体的用户可读信息。
    const skippedReasons = new Set(
      decisions
        .map((entry) => entry.decision.reason)
        .filter((value): value is NonNullable<typeof value> => !!value)
    )
    // 只把 runtime 决策允许的类别写入 session。
    const enabledCategories = ctx.codingSession.enableToolCategories(enabledNow, reason)
    const enabledPromptFeatures = ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    // Office 总类或细分能力成功后记录 session 级批准，后续不再反复申请。
    if (enabledNow.includes('office')) {
      ctx.codingSession.grantSessionToolCategoryApproval?.('office', reason)
    }

    return {
      enabled: !enabledNow.isEmpty,
      approved: true,
      autoApproved,
      capabilityAutoApprovalNotice,
      reason,
      skippedCategories,
      enabledCategories,
      enabledPromptFeatures,
      categories: summarizeToolCategoriesForModel(ctx),
      toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
      message: !skippedCategories.isEmpty
        ? skippedReasons.has('browser-mode-isolation')
          ? '部分分类未启用：当前角色处于 browser mode，系统控制与普通工作区分类已隔离。'
          : '部分分类未启用：当前还没有激活工作区，请先添加或切换工作区。'
        : '请求的非插件工具分类已为当前对话启用。',
    }
  },
}

/** 卸载已加载的按需工具分类或插件 promptFeatures（默认类别会被跳过并在 skippedProtectedCategories 中列出）。 */
const disableToolCategories: VelaTool<DisableToolCategoriesInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '收回本会话已加载的按需分类或插件标记；卸载后对应工具从本轮工具列表移除。' +
      'general 等默认类别不可卸载（见 skippedProtectedCategories）。传 workspace 可一次性收回读/搜/写/命令相关工作区能力。' +
      '流程见系统 prompt「Agent 工具执行链路」。',
  }),
  schema: disableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], promptFeatures = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const requestedPromptFeatures = normalizePromptFeatures(promptFeatures)
    const expandedCategories = expandWorkspaceBundleInCategoryList([...categories])
    const protectedSet = new Set(DefaultEnabledToolCategories)
    const skippedProtectedCategories = [
      ...new Set(expandedCategories.filter((id) => protectedSet.has(id))),
    ]
    const categoriesToDisable = expandedCategories.filter((id) => !protectedSet.has(id))

    const enabledCategoriesBefore = new Set(ctx.codingSession.getEnabledToolCategories())
    const enabledPromptFeaturesBefore = new Set(
      ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    )

    const categoriesRemoved = categoriesToDisable.filter((id) => enabledCategoriesBefore.has(id))
    const featuresRemoved = requestedPromptFeatures.filter((f) =>
      enabledPromptFeaturesBefore.has(f)
    )
    const skippedCategoriesNotEnabled = categoriesToDisable.filter(
      (id) => !enabledCategoriesBefore.has(id)
    )
    const skippedPromptFeaturesNotEnabled = requestedPromptFeatures.filter(
      (f) => !enabledPromptFeaturesBefore.has(f)
    )

    if (!categoriesRemoved.isEmpty) {
      ctx.codingSession.disableToolCategories(categoriesRemoved, reason)
    }
    const enabledPromptFeaturesAfter =
      requestedPromptFeatures.length && ctx.codingSession.disablePromptFeatures
        ? ctx.codingSession.disablePromptFeatures(requestedPromptFeatures, reason)
        : (ctx.codingSession.getEnabledPromptFeatures?.() ?? [])

    const disabledSomething = !categoriesRemoved.isEmpty || !featuresRemoved.isEmpty

    return {
      disabled: disabledSomething,
      reason,
      skippedProtectedCategories,
      skippedCategoriesNotEnabled,
      skippedPromptFeaturesNotEnabled,
      enabledCategories: ctx.codingSession.getEnabledToolCategories(),
      enabledPromptFeatures: enabledPromptFeaturesAfter,
      categories: summarizeToolCategoriesForModel(ctx),
      toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
      message: disabledSomething
        ? '已按请求卸载对应按需工具分类或插件标记（受保护或未启用的项见 skipped 字段）。'
        : skippedProtectedCategories.length === expandedCategories.length &&
            !requestedPromptFeatures.length
          ? '请求的分类均为默认受保护类别，未卸载任何工具分类；若还需收回插件能力请填写 promptFeatures。'
          : categoriesToDisable.isEmpty && !requestedPromptFeatures.length
            ? '没有可卸载的分类或插件项。'
            : '请求的类别或插件当前本就未启用，无需卸载。',
    }
  },
}

export {
  disableToolCategories,
  enableToolCategories,
  listAvailableTools,
  listInactivePlugins,
  loadToolSchemas,
  viewToolMap,
}
