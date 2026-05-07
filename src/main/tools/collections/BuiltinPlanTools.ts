import { z } from 'zod'
import { AppError } from '@shared/error'
import type { ToolExecutionPlanItemStatus } from '@shared/types'
import type { VelaTool } from '../ToolTypes'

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

export { getPlan, updatePlan }
