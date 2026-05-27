import { z } from 'zod'

import { AppError } from '@shared/error'
import type { ExecutionTaskPlanStep, ToolExecutionPlanItemStatus } from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { formatActivePlanContent, planLifecycleSchema, planStatusSchema, resolvePlanLifecycle } from './Plans'
import type { UpdatePlanInput, UserPlanStatus } from './Plans'

/** 更新当前 execution 的可见计划。 */
const updatePlan: VelaTool<UpdatePlanInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '更新当前 execution 的可见执行计划。',
    suitable: ['任务需要多个具体步骤，或需要同步现有计划进度。'],
    forbidden: ['不要为简单单步任务创建计划。'],
    usage: ['传完整 plan 列表，而不是增量 patch；可传 explanation 和 lifecycle。'],
    examples: ['更新进度：update_plan({ plan: [{ step: "实现", status: "in_progress" }] })。'],
    notes: ['同一轮还要执行工具时，尽量同批发出。'],
  }),
  schema: z.object({
    explanation: z.string().min(1).max(500).optional().describe(
      parameterDescription({
        description: '本次计划变化的简短说明。',
      })
    ),
    lifecycle: planLifecycleSchema
      .optional()
      .describe(
        parameterDescription({
          description: '计划生命周期。',
          values: [
            'active：计划仍在执行。',
            'completed：当前任务已完成。',
            'archived：用户改变目标或废弃旧方案。',
          ],
        })
      ),
    plan: z
      .array(
        z.object({
          id: z.string().min(1).max(80).optional().describe(
            parameterDescription({
              description: '稳定步骤 ID。',
              notes: ['已有步骤可复用。'],
            })
          ),
          step: z.string().min(1).max(160).describe(
            parameterDescription({
              description: '步骤标题。',
            })
          ),
          objective: z.string().min(1).max(300).optional().describe(
            parameterDescription({
              description: '可选的步骤目标。',
            })
          ),
          status: planStatusSchema.describe(
            parameterDescription({
              description: '步骤状态。',
              values: [
                'pending：尚未开始。',
                'in_progress：正在执行。',
                'completed：已完成。',
                'failed：执行失败。',
                'skipped：已跳过。',
              ],
            })
          ),
        })
      )
      .min(1)
      .max(12)
      .describe(
        parameterDescription({
          description: '完整的当前计划列表。',
          notes: ['按执行顺序排列。'],
        })
      ),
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
    description: '读取当前 execution 的可见执行计划。',
    suitable: ['需要确认当前任务步骤、状态或系统推荐下一步。'],
    forbidden: ['不要用它修改计划。'],
    usage: ['无需参数。'],
    examples: ['读取计划：get_plan({})。'],
    notes: ['需要 execution 上下文。'],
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
const plansTools = {
  update_plan: updatePlan,
  get_plan: getPlan,
}

export { plansTools }
