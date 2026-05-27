import { z } from 'zod'

import { AppError } from '@shared/error'
import type { ExecutionTaskPlanStep, ToolExecutionPlanItemStatus } from '@shared/types'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

type UserPlanStatus = Extract<
  ToolExecutionPlanItemStatus,
  'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
>

/** 对模型开放的计划步骤状态，收窄为用户能理解的几种状态。 */
const planStatusSchema = z.enum([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'skipped',
] satisfies [UserPlanStatus, ...UserPlanStatus[]])

const planLifecycleSchema = z.enum(['active', 'completed', 'archived'])

/** update_plan 工具入参。 */
type UpdatePlanInput = {
  /** 本次计划变更的简短说明。 */
  explanation?: LooseOptional<string>
  /** 计划生命周期；完成或用户改变目标时应显式归档。 */
  lifecycle?: 'active' | 'completed' | 'archived'
  /** 当前完整计划列表，而不是增量 patch。 */
  plan: Array<{
    /** 稳定步骤 id；已有步骤可复用。 */
    id?: string
    /** 步骤标题。 */
    step: string
    /** 可选步骤目标。 */
    objective?: string
    /** 当前步骤状态。 */
    status: UserPlanStatus
  }>
}

/** 更新当前 execution 的可见计划。 */
const updatePlan: VelaTool<UpdatePlanInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '更新当前 execution 的可见执行计划。' +
      '仅当任务需要先计划再执行、包含多个具体步骤，或需要更新现有计划进度时使用；' +
      '如果同一轮还要调用实际执行工具，尽量同批发出；' +
      '如果本轮只有计划状态需要同步，也可以单独调用并写入；简单单步任务不要使用。',
  }),
  schema: z.object({
    explanation: z.string().min(1).max(500).optional().describe('本次计划变化的简短说明'),
    lifecycle: planLifecycleSchema
      .optional()
      .describe(
        '计划生命周期；当前任务完成用 completed，用户明确改变目标或废弃旧方案用 archived。'
      ),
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
  isAvailable: (ctx) => !!ctx.codingSession.hasPromptFeatureAccess?.('plan'),
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 计划属于 execution 状态；后台或无 execution 场景不能写计划。
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法更新执行计划。')
    }

    // 先读取旧计划，用于判断这次是否是初始计划。
    const previousPlan = ctx.execution.getCurrentPlan()
    const plan = ctx.execution.updateCurrentPlan(input)
    const lifecycle = resolvePlanLifecycle(input)
    const overview = ctx.system.getOverview()
    const workspaceRoot = ctx.hasWorkspaceRoot() ? toNullable(overview.activeWorkspaceRoot) : null

    await ctx.activeContext.upsertActiveContextArtifact({
      id: 'active-plan',
      kind: 'plan',
      scope: workspaceRoot ? 'workspace' : 'session',
      status: lifecycle === 'archived' ? 'archived' : lifecycle,
      workspaceRoot,
      title: input.explanation?.trim() || '当前执行计划',
      content: formatActivePlanContent(toNullable(input.explanation), plan),
      metadata: {
        source: 'update_plan',
        executionId: ctx.execution.executionId,
        planStepCount: plan.length,
      },
    })

    return {
      updated: true,
      isInitialPlan: previousPlan.length === 0,
      activeContextStatus: lifecycle,
      explanation: toNullable(input.explanation),
      plan,
    }
  },
}

/** 读取当前 execution 的计划和执行建议。 */
const getPlan: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '读取当前 execution 的可见执行计划。' +
      '当你需要确认当前任务步骤、状态或系统推荐下一步时使用。',
  }),
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    // 没有 execution 时没有可读计划，直接暴露明确错误。
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法读取执行计划。')
    }

    // 同时返回任务、推荐动作和执行建议，方便模型恢复当前执行上下文。
    return {
      plan: ctx.execution.getCurrentPlan(),
      task: ctx.execution.getCurrentTask(),
      recommendedAction: ctx.execution.getCurrentRecommendedAction(),
      executionAdvice: ctx.execution.getCurrentExecutionAdvice(),
    }
  },
}

function resolvePlanLifecycle(input: UpdatePlanInput): 'active' | 'completed' | 'archived' {
  if (input.lifecycle === 'completed' || input.lifecycle === 'archived') {
    return input.lifecycle
  }

  const hasSteps = !input.plan.isEmpty
  const allTerminal =
    hasSteps && input.plan.every((step) => step.status === 'completed' || step.status === 'skipped')
  return allTerminal ? 'completed' : 'active'
}

function formatActivePlanContent(
  explanation: Nullable<string>,
  plan: ExecutionTaskPlanStep[]
): string {
  const lines = [
    explanation?.trim() ? `说明：${explanation.trim()}` : null,
    '步骤：',
    ...plan.map((step, index) => {
      const objective =
        step.objective && step.objective !== step.title ? ` - ${step.objective}` : ''
      return `${index + 1}. [${step.status}] ${step.title}${objective}`
    }),
  ]

  return lines.filter((line): line is string => !!line).join('\n')
}

export { getPlan, updatePlan }
