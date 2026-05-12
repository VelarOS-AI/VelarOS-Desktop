import { z } from 'zod'
import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@shared/types'
import type { VelaTool } from '../ToolTypes'
import { expandWorkspaceBundleInCategoryList, ToolCategoryDefinitions } from '../ToolCatalog'
import { decideToolCategoryAccess } from '../utils/ToolAccessPolicy'
import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '../utils/PromptFeatureToolAccess'

/** 查看当前对话可用工具的完整地图，供模型发现能力边界和规划下一步。 */
const viewToolMap: VelaTool<Record<string, never>> = {
  description:
    '查看当前对话可用工具的完整地图，包括已启用分类的工具列表和可申请的按需分类。' +
    '当你不确定有哪些能力可用，或需要了解可申请哪些分类时，使用这个工具。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const allCategories = ctx.listToolCategories('all')
    // 全局分类（requiresExplicitEnable === false）始终在 schema 中，无需重复列出。
    const nonGlobalCategories = allCategories.filter((entry) => entry.category.requiresExplicitEnable)

    const enabledCategories = nonGlobalCategories.filter((entry) => entry.enabled)
    const requestableCategories = nonGlobalCategories.filter((entry) => !entry.enabled)

    return {
      enabledCategories: enabledCategories.map((entry) => ({
        id: entry.category.id,
        label: entry.category.label,
        description: entry.category.description,
        tools: entry.tools.map((t) => ({ name: t.name, description: t.description })),
      })),
      requestableCategories: requestableCategories.map((entry) => ({
        id: entry.category.id,
        label: entry.category.label,
        description: entry.category.description,
      })),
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
          '若需要完整本地工作区能力（读/搜/写事务/跑命令），可传 workspace 一键展开为 workspace-inspect、workspace-edit、workspace-execute。',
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
    '向用户申请加载一个或多个插件，或启用一个或多个工具分类。' +
    '未被用户在加号菜单选择的 Office、Browser Use 或 Widget 插件，其对应工具默认不可用；需要时必须先用 promptFeatures 申请加载。' +
    '本地工作区分「检索 / 修改 / 验证与执行」三类；若任务需要读与写与命令一并进行，可在 categories 中传 workspace 一键申请全部工作区能力。' +
    '用户点击允许后，本工具会自动点亮页面上的对应插件，并让后续步骤直接使用该插件包含的具体工具。',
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
        categories: ctx.listToolCategories('all'),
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
          categories: ctx.listToolCategories('all'),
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
        categories: ctx.listToolCategories('all'),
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
      categories: ctx.listToolCategories('all'),
      message: skippedCategories.length
        ? skippedReasons.has('browser-mode-isolation')
          ? '部分分类未启用：当前角色处于 browser mode，系统控制与普通工作区分类已隔离。'
          : '部分分类未启用：当前还没有激活工作区，请先添加或切换工作区。'
        : '请求的插件或工具分类已为当前对话启用。',
    }
  },
}

export { enableToolCategories, viewToolMap }
