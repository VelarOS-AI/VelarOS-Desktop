import { z } from 'zod'
import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'
import type { VelaTool } from '../ToolTypes'
import { ToolCategoryDefinitions } from '../ToolCatalog'
import { decideToolCategoryAccess } from '../utils/ToolAccessPolicy'
import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '../utils/PromptFeatureToolAccess'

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

export { enableToolCategories, listTools }
