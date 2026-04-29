import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import { ToolCategoryDefinitions } from '../ToolCatalog'
import { decideToolCategoryAccess } from '../utils/ToolAccessPolicy'
import type { ToolCategoryId, ToolExecutionPlanItemStatus } from '@shared/types'
import { createAskUserTool, createRequestConfirmationTool } from '../../domain/execution'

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

const enableToolCategories: VelaTool<{ categories: ToolCategoryId[]; reason: string }> = {
  description:
    '为当前对话启用一个或多个工具分类。' +
    '当你查看过工具地图后，确实需要仓库检查、文件修改、命令执行或代理委托能力时，再使用这个工具。',
  schema: z.object({
    categories: z.array(toolCategorySchema).min(1).max(4).describe('本次对话需要启用的工具分类'),
    reason: z.string().min(1).describe('为什么需要这些能力的简短说明'),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const decisions = categories.map((categoryId) => ({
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
    const skippedCategories = categories.filter((categoryId) => !enabledNow.includes(categoryId))
    const skippedReasons = new Set(
      decisions
        .map((entry) => entry.decision.reason)
        .filter((value): value is NonNullable<typeof value> => !!value)
    )
    const enabledCategories = ctx.codingSession.enableToolCategories(enabledNow, reason)

    return {
      enabled: !!enabledNow.length,
      reason,
      skippedCategories,
      enabledCategories,
      categories: ctx.listToolCategories('all'),
      message: skippedCategories.length
        ? skippedReasons.has('browser-mode-isolation')
          ? '部分分类未启用：当前角色处于 browser mode，系统控制与普通工作区分类已隔离。'
          : '部分分类未启用：当前还没有激活工作区，请先添加或切换工作区。'
        : '请求的工具分类已为当前对话启用。',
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

// ─── open_url ─────────────────────────────────────────────────────────────────

const openUrl: VelaTool<{ url: string }> = {
  description: '在系统默认浏览器中打开 URL。',
  schema: z.object({
    url: z.string().url().describe('要打开的 URL'),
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
  open_url: openUrl,
  request_confirmation: createRequestConfirmationTool(),
  ask_user: createAskUserTool(),
}
