import { z } from 'zod'

import {
  DefaultEnabledToolCategories,
  expandWorkspaceBundleInCategoryList,
  ToolCategoryDefinitions,
} from '@velaros/agent-runtime'
import { decideToolCategoryAccess } from '@velaros/agent-runtime'

import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '@shared/constants/promptFeatures'
import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@shared/types'

import type { ToolContext, VelaTool } from '../../ToolTypes'

const viewToolMap: VelaTool<Record<string, never>> = {
  description:
    '按需能力的索引工具：返回 categoryId→toolNames、以及尚未启用的 requestableCategoryIds；不含描述与参数。' +
    '完整字段说明只用本轮工具 schema（加载分类后才有）。整体调用顺序见系统 prompt「Agent 工具执行链路」。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const allCategories = ctx.listToolCategories('all')
    // 全局分类（requiresExplicitEnable === false）始终在 schema 中，无需重复列出。
    const nonGlobalCategories = allCategories.filter(
      (entry) => entry.category.requiresExplicitEnable
    )

    const enabledCategories = nonGlobalCategories.filter((entry) => entry.enabled)
    const requestableCategories = nonGlobalCategories.filter((entry) => !entry.enabled)

    return {
      viewMapHint:
        '本结果不含分类或工具的说明与参数结构；加载所需分类后从本轮工具列表读取完整定义。',
      enabled: enabledCategories.map((entry) => ({
        categoryId: entry.category.id,
        toolNames: entry.tools.map((t) => t.name),
      })),
      requestableCategoryIds: requestableCategories.map((entry) => entry.category.id),
    }
  },
}

/** 只能显式启用需要审批的类别，默认类别不应重复申请。 */
const toolCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter(
      (categoryId) => ToolCategoryDefinitions[categoryId as ToolCategoryId].requiresExplicitEnable
    )
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

/** prompt feature 白名单，避免未知 feature 直接扩展工具权限。 */
const pluginPromptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)

/** enable_tool_categories 的输入 schema。 */
const enableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe(
        '本次对话需要启用的工具分类。需要插件能力时优先填写 promptFeatures。' +
          '进入项目工作区后 workspace-inspect、workspace-edit、workspace-execute 会自动启用；通常不需要再申请 workspace。'
      ),
    promptFeatures: z
      .array(pluginPromptFeatureSchema)
      .max(10)
      .default([])
      .describe(
        '本次对话需要加载的插件或细分能力，例如 office-document、office-spreadsheet、office-presentation、office-pdf-convert、office-pdf-edit、office-latex-pdf、browser、widget；office 表示全量 Office。'
      ),
    reason: z.string().min(1).describe('为什么需要这些能力的简短说明'),
  })
  .superRefine((value, issueCtx) => {
    // categories 和 promptFeatures 至少要申请一个，否则工具调用没有意义。
    if (value.categories.length || value.promptFeatures.length) {
      return
    }

    issueCtx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '至少需要请求一个工具分类或插件。',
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
      .describe(
        '要从本会话卸载的插件能力标记（与 enable_tool_categories 的 promptFeatures 同源）。'
      ),
    reason: z.string().min(1).describe('为什么不再需要这些能力的简短说明'),
  })
  .superRefine((value, issueCtx) => {
    if (value.categories.length || value.promptFeatures.length) {
      return
    }

    issueCtx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '至少需要指定一个工具分类或插件能力才能卸载。',
      path: ['categories'],
    })
  })

type DisableToolCategoriesInput = z.infer<typeof disableToolCategoriesSchema>

/** 用户确认卡片中的工具分类一行；含 workspace 虚拟总开关时用人话描述。 */
function formatCategoryLineForConfirmation(rawCategories: ToolCategoryId[]): string | null {
  if (!rawCategories.length) {
    return null
  }

  const hasWorkspaceBundle = rawCategories.includes('workspace')
  const rest = rawCategories.filter((id) => id !== 'workspace')
  const segments: string[] = []
  if (hasWorkspaceBundle) {
    segments.push('工作区（检索、修改、验证与执行，一键全部）')
  }
  if (rest.length) {
    segments.push(...rest)
  }

  return `工具分类：${segments.join('、')}`
}

/** 构建用户确认文案，明确本次要加载哪些插件/类别以及原因。 */
function formatEnableToolConfirmationMessage(input: {
  rawCategoryRequest: ToolCategoryId[]
  promptFeatures: ChatPromptFeatureId[]
  reason: string
}): string {
  // 插件和类别都可能为空，用 filter 去掉未命中的行。
  const pluginText = input.promptFeatures.length
    ? `插件：${input.promptFeatures.map(getPromptFeatureLabel).join('、')}`
    : null
  const categoryText = formatCategoryLineForConfirmation(input.rawCategoryRequest)

  return [
    '模型请求加载按需能力。',
    pluginText,
    categoryText,
    `原因：${input.reason}`,
    '允许后会自动在页面上点亮对应插件，并在后续步骤中开放相关工具。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
}

/** enable_tool_categories 返回里提示：细则在加载后的 schema；分类索引用 view_tool_map */
const ENABLE_TOOL_CATEGORIES_SCHEMA_HINT =
  '加载成功后，完整描述与参数见本轮工具 schema；按需分类与工具名索引请用 view_tool_map。'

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
    message: '全局自动批准已允许这次按需能力请求。',
    approvedAt,
  }
}

/** 申请启用按需工具类别或插件 feature。 */
const enableToolCategories: VelaTool<EnableToolCategoriesInput> = {
  description:
    '向用户申请按需加载插件（promptFeatures）或工具分类（categories）。获批后，对应工具的完整定义出现在本轮工具列表/schema；不要用本工具返回值当作参数手册。' +
    '流程要点见系统 prompt「Agent 工具执行链路」；加载前可用 view_tool_map 查看可申请分类 id。' +
    '未被用户在加号菜单选择的 Office、Browser Use 或 Widget，须通过 promptFeatures 申请。' +
    '项目 workspace 工具在进入项目工作区后会自动启用，通常不要为 workspace 单独调用本工具。',
  schema: enableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], promptFeatures = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 先规范化 prompt feature，再反推出它们隐含需要的工具类别。
    const requestedPromptFeatures = normalizePromptFeatures(promptFeatures)
    const rawToolCategoryRequest = [
      ...new Set([
        ...categories,
        ...getToolCategoriesForPromptFeatures(requestedPromptFeatures).filter(
          (categoryId) => ToolCategoryDefinitions[categoryId].requiresExplicitEnable
        ),
      ]),
    ]
    const requestedCategories = expandWorkspaceBundleInCategoryList(rawToolCategoryRequest)
    // 如果用户只申请类别，也要补出对应 feature marker，便于前端点亮插件入口。
    const requestedFeatureMarkers = normalizePromptFeatures([
      ...requestedPromptFeatures,
      ...(requestedPromptFeatures.length
        ? []
        : getPromptFeaturesForToolCategories(requestedCategories)),
    ])
    const enabledCategoriesBefore = ctx.codingSession.getEnabledToolCategories()
    const enabledPromptFeaturesBefore = ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    // Office 需要额外 session 批准；细分 Office feature 也视为请求 Office。
    const requestsOfficeApproval =
      requestedCategories.includes('office') || requestedFeatureMarkers.some(isOfficePromptFeature)
    const hasOfficeApproval =
      !requestsOfficeApproval ||
      ctx.codingSession.hasSessionToolCategoryApproval?.('office') === true
    // 若类别和 feature 都已启用，直接返回，避免重复弹确认。
    const alreadyEnabled =
      (!!requestedCategories.length || !!requestedFeatureMarkers.length) &&
      requestedCategories.every((categoryId) => enabledCategoriesBefore.includes(categoryId)) &&
      requestedFeatureMarkers.every((feature) => enabledPromptFeaturesBefore.includes(feature)) &&
      hasOfficeApproval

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
        message:
          '请求的插件或工具分类已为当前对话启用，无需重复加载；请直接调用对应具体工具继续执行。',
      }
    }

    let autoApproved = false
    let capabilityAutoApprovalNotice: CapabilityAutoApprovalNotice | null = null

    // 有 execution 时走统一确认流程，让用户决定是否加载能力。
    if (ctx.execution) {
      const decision = await ctx.execution.awaitConfirmationDecision(
        formatEnableToolConfirmationMessage({
          rawCategoryRequest: rawToolCategoryRequest,
          promptFeatures: requestedPromptFeatures,
          reason,
        }),
        ctx.abortSignal
      )
      autoApproved = decision.autoApproved === true
      capabilityAutoApprovalNotice = autoApproved
        ? buildCapabilityAutoApprovalNotice({
            categories: requestedCategories,
            promptFeatures: requestedPromptFeatures,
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
          message: decision.message || '用户拒绝了插件或工具分类加载请求。',
        }
      }
    } else if (requestsOfficeApproval && !hasOfficeApproval) {
      // 无 execution 时无法弹确认；Office 这类敏感能力必须拒绝。
      return {
        enabled: false,
        approved: false,
        reason,
        skippedCategories: requestedCategories,
        enabledCategories: ctx.codingSession.getEnabledToolCategories(),
        enabledPromptFeatures: ctx.codingSession.getEnabledPromptFeatures?.() ?? [],
        categories: summarizeToolCategoriesForModel(ctx),
        toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
        message: 'Office 插件需要用户批准后才能在当前会话中使用。',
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
    const categoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : getPromptFeaturesForToolCategories(enabledNow)
    // prompt feature 必须满足其所需类别已经成功启用，避免 feature 与工具类别脱节。
    const promptFeaturesToEnable = [
      ...new Set([
        ...requestedPromptFeatures.filter((feature) => {
          const requiredCategories = getToolCategoriesForPromptFeatures([feature]).filter(
            (categoryId) => ToolCategoryDefinitions[categoryId].requiresExplicitEnable
          )
          return requiredCategories.every((categoryId) => enabledNow.includes(categoryId))
        }),
        ...categoryPromptFeatures,
      ]),
    ]
    const enabledPromptFeatures =
      ctx.codingSession.enablePromptFeatures?.(promptFeaturesToEnable, reason) ?? []
    // Office 总类或细分能力成功后记录 session 级批准，后续不再反复申请。
    if (enabledNow.includes('office') || promptFeaturesToEnable.some(isOfficePromptFeature)) {
      ctx.codingSession.grantSessionToolCategoryApproval?.('office', reason)
    }

    return {
      enabled: !!enabledNow.length || !!promptFeaturesToEnable.length,
      approved: true,
      autoApproved,
      capabilityAutoApprovalNotice,
      reason,
      skippedCategories,
      enabledCategories,
      enabledPromptFeatures,
      categories: summarizeToolCategoriesForModel(ctx),
      toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
      message: skippedCategories.length
        ? skippedReasons.has('browser-mode-isolation')
          ? '部分分类未启用：当前角色处于 browser mode，系统控制与普通工作区分类已隔离。'
          : '部分分类未启用：当前还没有激活工作区，请先添加或切换工作区。'
        : '请求的插件或工具分类已为当前对话启用。',
    }
  },
}

/** 卸载已加载的按需工具分类或 promptFeatures（默认类别会被跳过并在 skippedProtectedCategories 中列出）。 */
const disableToolCategories: VelaTool<DisableToolCategoriesInput> = {
  description:
    '收回本会话已通过 enable_tool_categories 加载的按需分类或插件标记；卸载后对应工具从本轮工具列表移除。' +
    'general 等默认类别不可卸载（见 skippedProtectedCategories）。传 workspace 可一次性收回读/搜/写/命令相关工作区能力。' +
    '流程见系统 prompt「Agent 工具执行链路」。',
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

    if (categoriesRemoved.length) {
      ctx.codingSession.disableToolCategories(categoriesRemoved, reason)
    }
    const enabledPromptFeaturesAfter =
      requestedPromptFeatures.length && ctx.codingSession.disablePromptFeatures
        ? ctx.codingSession.disablePromptFeatures(requestedPromptFeatures, reason)
        : (ctx.codingSession.getEnabledPromptFeatures?.() ?? [])

    const disabledSomething = categoriesRemoved.length > 0 || featuresRemoved.length > 0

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
          : !categoriesToDisable.length && !requestedPromptFeatures.length
            ? '没有可卸载的分类或插件项。'
            : '请求的类别或插件当前本就未启用，无需卸载。',
    }
  },
}

export { disableToolCategories, enableToolCategories, viewToolMap }
