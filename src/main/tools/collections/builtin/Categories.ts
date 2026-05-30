import { z } from 'zod'

import {
  getPromptFeatureLabel,
  getPromptFeatureManifest,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import {
  collapseWorkspaceBundleInCategoryList,
  expandWorkspaceBundleInCategoryList,
  isWorkspaceBundleMemberCategory,
  ToolCategoryDefinitions,
} from '@velaros/core/constants/toolCategories'

import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@shared/types'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolContext } from '../../ToolTypes'

export const PluginBackedToolCategoryIds = new Set<ToolCategoryId>(['browser', 'office'])

export function isPluginBackedToolCategory(categoryId: ToolCategoryId): boolean {
  return PluginBackedToolCategoryIds.has(categoryId)
}

export const toolMapCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter((categoryId) => !isWorkspaceBundleMemberCategory(categoryId as ToolCategoryId))
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

export const viewToolMapSchema = z.object({
  categoryIds: z
    .array(toolMapCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description: '只查看这些工具分类。',
        notes: ['为空表示查看所有非插件按需分类。'],
      })
    ),
  toolNamePrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      parameterDescription({
        description: '按工具名前缀过滤。',
        usage: ['适合已知道大致工具名前缀时缩小 manifest。'],
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(80)
    .describe(
      parameterDescription({
        description: '本页最多返回多少个工具名。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor。',
        notes: ['第一页省略。'],
      })
    ),
})

export type ViewToolMapInput = z.input<typeof viewToolMapSchema>

export interface ViewToolMapEntry {
  categoryId: ToolCategoryId
  toolName: string
}

export function parseToolMapCursor(cursor: Nullable<string> | undefined): number {
  if (!cursor) {
    return 0
  }

  const value = Number(cursor)
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

export function groupToolMapEntries(entries: ViewToolMapEntry[]) {
  const groups = new Map<ToolCategoryId, string[]>()
  entries.forEach((entry) => {
    const toolNames = groups.get(entry.categoryId) ?? []
    toolNames.push(entry.toolName)
    groups.set(entry.categoryId, toolNames)
  })

  return [...groups.entries()].map(([categoryId, toolNames]) => ({ categoryId, toolNames }))
}

export const listAvailableToolsSchema = z.object({
  categoryIds: z
    .array(toolMapCategorySchema)
    .max(12)
    .default([])
    .describe(
      parameterDescription({
        description: '只列出这些已启用分类中的当前可见工具。',
        notes: ['为空表示查看所有当前可见分类。'],
      })
    ),
  toolNamePrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      parameterDescription({
        description: '按工具名前缀过滤当前可见工具。',
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(80)
    .describe(
      parameterDescription({
        description: '本页最多返回多少个工具。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor。',
        notes: ['第一页省略。'],
      })
    ),
  includeDescriptions: z
    .boolean()
    .default(true)
    .describe(
      parameterDescription({
        description: '是否返回简短工具说明。',
        usage: ['只需要名称时设为 false 以节省上下文。'],
      })
    ),
})

export type ListAvailableToolsInput = z.input<typeof listAvailableToolsSchema>

export interface AvailableToolEntry {
  categoryId: ToolCategoryId
  label: string
  name: string
  description: string
}

export function groupAvailableToolEntries(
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
      description: optionalWhen(options.includeDescriptions, tool.description),
    })),
  }))
}

export const loadToolSchemasSchema = z.object({
  toolNames: z
    .array(z.string().trim().min(1).max(160))
    .min(1)
    .max(8)
    .describe(
      parameterDescription({
        description: '要在后续模型轮次精确注入 schema 的工具名。',
        usage: ['先从 view_tool_map 或 list_available_tools 返回值中选择。'],
        notes: ['不要猜工具名。'],
      })
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(
      parameterDescription({
        description: '为什么当前任务需要这些具体工具 schema。',
      })
    ),
})

export type LoadToolSchemasInput = z.infer<typeof loadToolSchemasSchema>

/** 只能显式启用需要审批的非插件类别，默认类别不应重复申请。 */
export const toolCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter(
      (categoryId) =>
        ToolCategoryDefinitions[categoryId as ToolCategoryId].requiresExplicitEnable &&
        !isPluginBackedToolCategory(categoryId as ToolCategoryId) &&
        !isWorkspaceBundleMemberCategory(categoryId as ToolCategoryId)
    )
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

/** prompt feature 白名单，避免未知 feature 直接扩展工具权限。 */
export const pluginPromptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)

export const enableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe(
        parameterDescription({
          description: '本次对话需要启用的非插件工具分类。',
          values: [
            'workspace：工作区读、写、执行能力的虚拟总开关。',
            '其他分类：按 ToolCategoryDefinitions 中的非插件按需分类 id 传入。',
          ],
          notes: ['插件能力不要通过本工具启用。'],
        })
      ),
    reason: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '为什么需要这些能力的简短说明。',
        })
      ),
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

export type EnableToolCategoriesInput = z.infer<typeof enableToolCategoriesSchema>

/** disable_tool_categories：与 enable 对称；默认类别不可卸载。 */
export const disableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe(
        parameterDescription({
          description: '要从本会话卸载的工具分类。',
          notes: ['传 workspace 将一并卸载 workspace-inspect、workspace-edit、workspace-execute。'],
        })
      ),
    promptFeatures: z
      .array(pluginPromptFeatureSchema)
      .max(10)
      .default([])
      .describe(
        parameterDescription({
          description: '要从本会话卸载的插件能力标记。',
          notes: ['与聊天插件 prompt feature 同源。'],
        })
      ),
    reason: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '为什么不再需要这些能力的简短说明。',
        })
      ),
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

export type DisableToolCategoriesInput = z.infer<typeof disableToolCategoriesSchema>

export const inactivePluginIntentSchema = z
  .enum(['all', 'browser', 'office', 'document', 'spreadsheet', 'presentation', 'pdf', 'widget'])
  .default('all')

export const listInactivePluginsSchema = z.object({
  intent: inactivePluginIntentSchema.describe(
    parameterDescription({
      description: '按任务意图筛选插件。',
      values: [
        'all：查看全部插件。',
        'browser：浏览器自动化。',
        'office：Office 总能力。',
        'document：Word 文档。',
        'spreadsheet：Excel 表格。',
        'presentation：PowerPoint 演示稿。',
        'pdf：PDF 转换、编辑或 LaTeX PDF。',
        'widget：对话内可视化组件。',
      ],
      notes: ['不确定时用 all。'],
    })
  ),
  pluginIds: z
    .array(pluginPromptFeatureSchema)
    .max(10)
    .default([])
    .describe(
      parameterDescription({
        description: '只查看这些插件 prompt feature。',
        notes: ['为空表示按 intent 查看。'],
      })
    ),
  pluginIdPrefix: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      parameterDescription({
        description: '按插件 id 前缀过滤。',
        notes: ['例如 office-。'],
      })
    ),
  includeEnabled: z
    .boolean()
    .default(false)
    .describe(
      parameterDescription({
        description: '是否同时返回已经开启的插件。',
      })
    ),
  includeDescriptions: z
    .boolean()
    .default(true)
    .describe(
      parameterDescription({
        description: '是否返回插件说明。',
        usage: ['只需要 id/label 时设为 false 以节省上下文。'],
      })
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe(
      parameterDescription({
        description: '本页最多返回多少个插件。',
      })
    ),
  cursor: z
    .string()
    .regex(/^\d+$/)
    .nullable()
    .optional()
    .describe(
      parameterDescription({
        description: '上一页返回的 nextCursor。',
        notes: ['第一页省略。'],
      })
    ),
})

export type InactivePluginIntent = z.infer<typeof inactivePluginIntentSchema>
export type ListInactivePluginsInput = z.input<typeof listInactivePluginsSchema>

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

export const PluginIntentFeatureMap: Record<InactivePluginIntent, ChatPromptFeatureId[]> = {
  all: [...PluginPromptFeatures],
  browser: ['browser'],
  office: ['office'],
  document: ['office-document'],
  spreadsheet: ['office-spreadsheet'],
  presentation: ['office-presentation'],
  pdf: ['office-pdf-convert', 'office-pdf-edit', 'office-latex-pdf'],
  widget: ['widget'],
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

export function selectSuggestedPromptFeatures(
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
export function formatCategoryLineForConfirmation(
  rawCategories: ToolCategoryId[]
): Nullable<string> {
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
export function formatEnableToolConfirmationMessage(input: {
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
export const ENABLE_TOOL_CATEGORIES_SCHEMA_HINT =
  '加载成功后，完整描述与参数见本轮工具 schema；按需分类与工具名索引请用 view_tool_map，可按 categoryIds/toolNamePrefix/limit/cursor 分页。'

/**
 * enable_tool_categories 返回给模型的分类快照：分类 id、启用态、该分类下全部工具名（无描述）。
 */
export function summarizeToolCategoriesForModel(ctx: ToolContext) {
  return ctx.listToolCategories('all').map((entry) => ({
    id: entry.category.id,
    enabled: entry.enabled,
    tools: entry.tools.map((tool) => tool.name),
  }))
}

export function expandWorkspaceCategoryFilter(
  categoryIds: readonly ToolCategoryId[]
): ToolCategoryId[] {
  return expandWorkspaceBundleInCategoryList(categoryIds)
}

export function collapseRequestableCategoryIds(
  categoryIds: readonly ToolCategoryId[]
): ToolCategoryId[] {
  return collapseWorkspaceBundleInCategoryList(categoryIds)
}

export function buildCapabilityAutoApprovalNotice(input: {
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
