import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import { ToolCategoryDefinitions } from '../ToolCatalog'
import { decideToolCategoryAccess } from '../utils/ToolAccessPolicy'
import type {
  ChatPromptFeatureId,
  ToolCategoryId,
  ToolExecutionPlanItemStatus,
} from '@shared/types'
import { createAskUserTool, createRequestConfirmationTool } from '../../domain/execution'
import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '../utils/PromptFeatureToolAccess'

async function openExternalUrl(url: string): Promise<void> {
  const electron = await import('electron')
  const shell = electron.shell ?? (electron.default as typeof electron | undefined)?.shell
  if (!shell) {
    throw new AppError('VALIDATION', '当前运行环境无法打开外部 URL。')
  }

  await shell.openExternal(url)
}

const listTools: VelaTool<Record<string, never>> = {
  description:
    '按功能分类列出当前可用的工具地图。' +
    '当你不确定有哪些能力可用，以及下一步该启用哪些分类时，使用这个工具。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const categories = ctx.listToolCategories('all')
    const enabledCategories = ctx.listToolCategories('enabled').map((entry) => entry.category.id)

    return {
      enabledCategories,
      totalTools: categories.reduce((count, entry) => count + entry.tools.length, 0),
      categories,
    }
  },
}

const toolCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions)
    .filter(
      (categoryId) => ToolCategoryDefinitions[categoryId as ToolCategoryId].requiresExplicitEnable
    )
    .sort() as [ToolCategoryId, ...ToolCategoryId[]]
)
const pluginPromptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)

const enableToolCategoriesSchema = z
  .object({
    categories: z
      .array(toolCategorySchema)
      .max(4)
      .default([])
      .describe('本次对话需要启用的工具分类。需要插件能力时优先填写 promptFeatures。'),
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

function formatEnableToolConfirmationMessage(input: {
  categories: ToolCategoryId[]
  promptFeatures: ChatPromptFeatureId[]
  reason: string
}): string {
  const pluginText = input.promptFeatures.length
    ? `插件：${input.promptFeatures.map(getPromptFeatureLabel).join('、')}`
    : null
  const categoryText = input.categories.length ? `工具分类：${input.categories.join('、')}` : null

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

const enableToolCategories: VelaTool<EnableToolCategoriesInput> = {
  description:
    '向用户申请加载一个或多个插件，或启用一个或多个工具分类。' +
    '未被用户在加号菜单选择的 Office、Browser Use 或 Widget 插件，其对应工具默认不可用；需要时必须先用 promptFeatures 申请加载。' +
    '用户点击允许后，本工具会自动点亮页面上的对应插件，并让后续步骤直接使用该插件包含的具体工具。',
  schema: enableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], promptFeatures = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const requestedPromptFeatures = normalizePromptFeatures(promptFeatures)
    const requestedCategories = [
      ...new Set([
        ...categories,
        ...getToolCategoriesForPromptFeatures(requestedPromptFeatures).filter(
          (categoryId) => ToolCategoryDefinitions[categoryId].requiresExplicitEnable
        ),
      ]),
    ]
    const requestedFeatureMarkers = normalizePromptFeatures([
      ...requestedPromptFeatures,
      ...(requestedPromptFeatures.length
        ? []
        : getPromptFeaturesForToolCategories(requestedCategories)),
    ])
    const enabledCategoriesBefore = ctx.codingSession.getEnabledToolCategories()
    const enabledPromptFeaturesBefore = ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    const requestsOfficeApproval =
      requestedCategories.includes('office') || requestedFeatureMarkers.some(isOfficePromptFeature)
    const hasOfficeApproval =
      !requestsOfficeApproval ||
      ctx.codingSession.hasSessionToolCategoryApproval?.('office') === true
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

    if (ctx.execution) {
      const decision = await ctx.execution.awaitConfirmationDecision(
        formatEnableToolConfirmationMessage({
          categories: requestedCategories,
          promptFeatures: requestedPromptFeatures,
          reason,
        }),
        ctx.abortSignal
      )

      if (!decision.approved) {
        return {
          enabled: false,
          approved: false,
          reason,
          skippedCategories: requestedCategories,
          enabledCategories: ctx.codingSession.getEnabledToolCategories(),
          enabledPromptFeatures: ctx.codingSession.getEnabledPromptFeatures?.() ?? [],
          categories: ctx.listToolCategories('all'),
          message: decision.message || '用户拒绝了插件或工具分类加载请求。',
        }
      }
    } else if (requestsOfficeApproval && !hasOfficeApproval) {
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
    const skippedReasons = new Set(
      decisions
        .map((entry) => entry.decision.reason)
        .filter((value): value is NonNullable<typeof value> => !!value)
    )
    const enabledCategories = ctx.codingSession.enableToolCategories(enabledNow, reason)
    const categoryPromptFeatures = requestedPromptFeatures.length
      ? []
      : getPromptFeaturesForToolCategories(enabledNow)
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
    if (enabledNow.includes('office') || promptFeaturesToEnable.some(isOfficePromptFeature)) {
      ctx.codingSession.grantSessionToolCategoryApproval?.('office', reason)
    }

    return {
      enabled: !!enabledNow.length || !!promptFeaturesToEnable.length,
      approved: true,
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

// ─── planning ────────────────────────────────────────────────────────────────

type UserPlanStatus = Extract<
  ToolExecutionPlanItemStatus,
  'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
>

const planStatusSchema = z.enum([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'skipped',
] satisfies [UserPlanStatus, ...UserPlanStatus[]])

type UpdatePlanInput = {
  explanation?: string | null
  plan: Array<{
    id?: string
    step: string
    objective?: string
    status: UserPlanStatus
  }>
}

const updatePlan: VelaTool<UpdatePlanInput> = {
  description:
    '更新当前 execution 的可见执行计划。' +
    '仅当任务需要先计划再执行、包含多个具体步骤，或需要更新现有计划进度时使用；' +
    '如果同一轮还要调用实际执行工具，尽量同批发出；' +
    '如果本轮只有计划状态需要同步，也可以单独调用并写入；简单单步任务不要使用。',
  schema: z.object({
    explanation: z.string().min(1).max(500).optional().describe('本次计划变化的简短说明'),
    plan: z
      .array(
        z.object({
          id: z.string().min(1).max(80).optional().describe('稳定步骤 ID；已有步骤可复用'),
          step: z.string().min(1).max(160).describe('步骤标题'),
          objective: z.string().min(1).max(300).optional().describe('可选的步骤目标'),
          status: planStatusSchema.describe('步骤状态'),
        })
      )
      .min(1)
      .max(12)
      .describe('完整的当前计划列表，按执行顺序排列'),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法更新执行计划。')
    }

    const previousPlan = ctx.execution.getCurrentPlan()
    const plan = ctx.execution.updateCurrentPlan(input)
    return {
      updated: true,
      isInitialPlan: previousPlan.length === 0,
      explanation: input.explanation ?? null,
      plan,
    }
  },
}

const getPlan: VelaTool<Record<string, never>> = {
  description:
    '读取当前 execution 的可见执行计划。' +
    '当你需要确认当前任务步骤、状态或系统推荐下一步时使用。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法读取执行计划。')
    }

    return {
      plan: ctx.execution.getCurrentPlan(),
      task: ctx.execution.getCurrentTask(),
      recommendedAction: ctx.execution.getCurrentRecommendedAction(),
      executionAdvice: ctx.execution.getCurrentExecutionAdvice(),
    }
  },
}

function buildSystemToolInstallApplicationMessage(input: {
  label: string
  command: string
  reason: string
  installCommand: string
}): string {
  return [
    '系统工具安装申请',
    '',
    `工具：${input.label}`,
    `缺失命令：${input.command}`,
    `用途：${input.reason}`,
    '',
    '安装命令：',
    input.installCommand,
    '',
    '同意后会立即执行这条命令，并把安装结果回传给模型。',
    '拒绝后模型会尝试其他完成方式；如果没有可行替代，会说明原因并结束本次对话。',
  ].join('\n')
}

const suggestSystemToolInstall: VelaTool<{ command: string; reason: string }> = {
  description:
    '向用户提交一条系统工具安装申请，并暂停等待用户同意或拒绝。' +
    '只有当某个未安装的系统命令明显是当前任务最合适的工具时使用；不要为了普通偏好或可轻松绕开的情况使用。' +
    '申请会展示安装命令和用途；用户同意后直接执行稳定安装命令，并把成功或失败结果回给模型。' +
    '用户拒绝且没有说明时，判断能否用其他方式完成；若不能，向用户说明并结束本次对话。',
  schema: z.object({
    command: z.string().min(1).max(80).describe('缺失但适合当前任务的命令名，例如 rg、python3、uv'),
    reason: z.string().min(1).max(300).describe('为什么这个工具对当前任务很合适'),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ command, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法提交安装申请。')
    }

    const inspection = await ctx.system.inspectEnvironment([command])
    const available = inspection.commands.find((entry) => entry.available)

    if (available) {
      return {
        suggested: false,
        available: true,
        command: available.name,
        path: available.path,
        message: `${available.name} 已经可用，无需安装建议。`,
      }
    }

    const suggestion = ctx.system.createSystemToolInstallSuggestion({
      command,
      reason,
      scope: ctx.hasWorkspaceRoot() ? 'workspace' : 'system',
    })

    if (!suggestion) {
      return {
        suggested: false,
        available: false,
        command,
        message: `当前还没有 ${command} 的自动安装建议定义；请改用 ask_user 和用户确认替代方案。`,
      }
    }

    if (!suggestion.installCommand) {
      return {
        suggested: false,
        available: false,
        command,
        label: suggestion.label,
        message: `当前平台暂没有 ${suggestion.label} 的自动安装命令；请改用 ask_user 和用户确认替代方案。`,
      }
    }

    const decision = await ctx.execution.awaitConfirmationDecision(
      buildSystemToolInstallApplicationMessage({
        label: suggestion.label,
        command: suggestion.command,
        reason,
        installCommand: suggestion.installCommand,
      }),
      ctx.abortSignal
    )

    if (!decision.approved) {
      return {
        suggested: true,
        available: false,
        approved: false,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        rejectionMessage: decision.message,
        message: decision.message?.trim()
          ? `用户拒绝安装该系统工具，并说明：${decision.message.trim()}`
          : '用户拒绝安装该系统工具。请判断是否可以用其他方式完成当前任务；如果不能，请向用户说明原因并结束本次对话。',
      }
    }

    try {
      const installResult = await ctx.system.installSystemTool({
        suggestionId: suggestion.id,
      })

      return {
        suggested: true,
        available: false,
        approved: true,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        installed: installResult.installed,
        path: installResult.path,
        message: installResult.message,
        commandResult: installResult.commandResult,
      }
    } catch (error) {
      const appError = AppError.from(error)
      return {
        suggested: true,
        available: false,
        approved: true,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        installed: false,
        path: null,
        error: appError.message,
        message: `${suggestion.label} 安装失败：${appError.message}`,
      }
    }
  },
}

// ─── open_url ─────────────────────────────────────────────────────────────────

const openUrl: VelaTool<{ url: string }> = {
  description: '在系统默认浏览器中打开 URL。除非用户明确表示用外部浏览器打开，否则禁止使用该方法。',
  schema: z.object({
    url: z.string().url().describe('仅当用户明确表示用外部浏览器打开时，传入要打开的 URL。'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false, // 有副作用（打开外部程序）
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await openExternalUrl(url)
    return { opened: url }
  },
}

// ─── 注册 ─────────────────────────────────────────────────────────────────────

export const builtinTools = {
  list_tools: listTools,
  enable_tool_categories: enableToolCategories,
  update_plan: updatePlan,
  get_plan: getPlan,
  suggest_system_tool_install: suggestSystemToolInstall,
  open_url: openUrl,
  request_confirmation: createRequestConfirmationTool(),
  ask_user: createAskUserTool(),
}
