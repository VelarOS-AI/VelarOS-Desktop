import { z } from 'zod'

import { AppError } from '@velaros/core/error'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import {
  assertGoalStepHostEvidenceVerified,
  assertGoalStepVerificationAfterDiffEvidence,
  resolveGoalStepHostEvidence,
} from './Goals'
import type { UpdatePlanInput } from './Plans'
import {
  assertNoUnsignedPlanStepCompletions,
  completePlanSteps,
  formatActivePlanContent,
  planLifecycleSchema,
  planStatusSchema,
  resolvePlanLifecycle,
  toUserPlanSteps,
} from './Plans'

const planStepRefSchema = z.union([z.string().trim().min(1).max(160), z.number().int().positive()])

const planStepEvidenceSchema = z
  .object({
    kind: z.enum(['verification', 'command', 'diff', 'files', 'manual']).describe(
      parameterDescription({
        description: '证据类型。',
        values: [
          'verification：验证命令或验证计划结果。',
          'command：普通命令输出。',
          'diff：文件修改证据。',
          'files：文件读取/检查证据。',
          'manual：人工/模型检查说明；host 不会把它计为 verified。',
        ],
      })
    ),
    summary: z.string().trim().min(1).max(240).describe(
      parameterDescription({
        description: '证据摘要。',
      })
    ),
    command: z.string().trim().min(1).max(500).optional().describe(
      parameterDescription({
        description: 'verification/command 证据对应的完整命令；host 会匹配已成功执行的命令证据。',
      })
    ),
    paths: z.array(z.string().trim().min(1).max(500)).min(1).max(12).optional().describe(
      parameterDescription({
        description: 'diff/files 证据对应的文件路径列表；host 会匹配仍然 fresh 的 file-change/file-read 证据。',
      })
    ),
  })
  .superRefine((input, ctx) => {
    if ((input.kind === 'verification' || input.kind === 'command') && !input.command) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['command'],
        message: 'verification/command evidence requires command.',
      })
    }
    if ((input.kind === 'diff' || input.kind === 'files') && (!input.paths || input.paths.isEmpty)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paths'],
        message: 'diff/files evidence requires paths.',
      })
    }
  })

/** 更新当前 execution 的可见计划。 */
const updatePlan = defineVelaTool<UpdatePlanInput>({
  name: 'update_plan',
  role: 'control',
  category: 'general',
  summary: '更新当前 execution 的可见执行计划。',
  suitable: ['任务需要多个具体步骤，或需要同步现有计划进度。'],
  forbidden: ['不要为简单单步任务创建计划。'],
  usage: [
    '传完整 plan 列表，而不是增量 patch；可传 explanation 和 lifecycle。',
    '完成一个或多个步骤传 complete_step + evidence；complete_step 可为单个步骤引用或步骤引用数组；host 会校验证据、标记步骤 completed，并在没有进行中步骤时推进下一个 pending。',
  ],
  examples: [
    { plan: [{ step: "实现", status: "in_progress" }] },
    { complete_step: '实现', evidence: [{ kind: 'manual', summary: '已人工核对实现路径' }] },
    {
      complete_step: ['实现', '验证'],
      evidence: [{ kind: 'manual', summary: '已人工核对两个步骤完成' }],
    },
  ],
  notes: ['同一轮还要执行工具时，尽量同批发出。'],
  schema: z
    .object({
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
        .optional()
        .describe(
          parameterDescription({
            description: '完整的当前计划列表。',
            notes: ['按执行顺序排列。'],
          })
        ),
      complete_step: z
        .union([planStepRefSchema, z.array(planStepRefSchema).min(1).max(12)])
        .optional()
        .describe(
          parameterDescription({
            description: '要标记完成的一个或多个步骤 id、标题或 1-based 序号。',
          })
        ),
      evidence: z
        .array(planStepEvidenceSchema)
        .min(1)
        .max(8)
        .optional()
        .describe(
          parameterDescription({
            description:
              '完成步骤时声明的证据。verification/command 需要 command；diff/files 需要 paths；host 会用 runtime evidence 和 evidence ledger 校验。',
          })
        ),
    })
    .refine((input) => !!input.plan?.length || isPresent(input.complete_step), {
      message: '至少传 plan 或 complete_step 之一。',
    })
    .refine((input) => !(input.plan?.length && isPresent(input.complete_step)), {
      message: 'complete_step 不能和完整 plan 同时传。',
    })
    .refine((input) => !input.evidence?.length || isPresent(input.complete_step), {
      message: 'evidence 只能和 complete_step 一起传。',
    })
    .refine((input) => !isPresent(input.complete_step) || !!input.evidence?.length, {
      message: 'complete_step requires evidence.',
    }),
  permissions: [],
  isAvailable: (ctx) => ctx.codingSession.hasPromptFeatureAccess('plan'),
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const execution = ctx.execution!
    if (input.plan?.length && isPresent(input.complete_step)) {
      throw new AppError('VALIDATION', 'complete_step cannot be combined with full plan.')
    }
    if (input.evidence?.length && !isPresent(input.complete_step)) {
      throw new AppError('VALIDATION', 'evidence can only be used with complete_step.')
    }
    if (isPresent(input.complete_step) && !input.evidence?.length) {
      throw new AppError('VALIDATION', 'complete_step requires evidence.')
    }

    // 先读取旧计划，用于判断这次是否是初始计划。
    const previousPlan = execution.getCurrentPlan()
    const previousUserPlan = toUserPlanSteps(previousPlan)
    const stepHostEvidence = resolveGoalStepHostEvidence({
      claims: input.evidence,
      evidenceLedger: ctx.evidenceLedger,
      runtimeEvidence: ctx.runtimeEvidence?.list(),
    })
    const stepCompletion = isPresent(input.complete_step)
      ? completePlanSteps(previousUserPlan, input.complete_step)
      : null
    if (stepCompletion) {
      assertGoalStepHostEvidenceVerified(stepHostEvidence)
      assertGoalStepVerificationAfterDiffEvidence(stepHostEvidence)
    }
    const updateInput = stepCompletion
      ? {
          explanation: input.explanation,
          lifecycle: input.lifecycle,
          plan: stepCompletion.plan,
        }
      : input

    if (!updateInput.plan?.length) {
      throw new AppError('VALIDATION', 'update_plan requires plan or complete_step.')
    }
    const updateWithPlan = {
      explanation: updateInput.explanation,
      lifecycle: updateInput.lifecycle,
      plan: updateInput.plan,
    }
    if (!stepCompletion) {
      assertNoUnsignedPlanStepCompletions(previousUserPlan, updateWithPlan.plan)
    }

    const plan = execution.updateCurrentPlan(updateWithPlan)
    const lifecycle = resolvePlanLifecycle(updateWithPlan)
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
        executionId: execution.executionId,
        planStepCount: plan.length,
      },
    })

    return {
      updated: true,
      isInitialPlan: previousPlan.length === 0,
      activeContextStatus: lifecycle,
      explanation: toNullable(input.explanation),
      plan,
      completedStep: toNullable(stepCompletion?.completedStep),
      completedSteps: stepCompletion?.completedSteps ?? [],
      promotedStep: toNullable(stepCompletion?.promotedStep),
      allStepsResolved: toNullable(stepCompletion?.allStepsResolved),
      hostEvidenceStatus: stepHostEvidence.status,
      hostVerifiedEvidenceCount: stepHostEvidence.verifiedCount,
      hostEvidence: stepHostEvidence.matchedEvidence,
      evidenceReceipts: stepHostEvidence.receipts,
    }
  },
})

/** 读取当前 execution 的计划和执行建议。 */
const getPlan = defineVelaTool<Record<string, never>>({
  name: 'get_plan',
  role: 'inspect',
  category: 'general',
  summary: '读取当前 execution 的可见执行计划。',
  suitable: ['需要确认当前任务步骤、状态或系统推荐下一步。'],
  forbidden: ['不要用它修改计划。'],
  usage: ['无需参数。'],
  examples: [{}],
  notes: ['需要 execution 上下文。'],
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const execution = ctx.execution!

    // 同时返回任务、推荐动作和执行建议，方便模型恢复当前执行上下文。
    return {
      plan: execution.getCurrentPlan(),
      task: execution.getCurrentTask(),
      recommendedAction: execution.getCurrentRecommendedAction(),
      executionAdvice: execution.getCurrentExecutionAdvice(),
    }
  },
})
const plansTools = {
  update_plan: updatePlan,
  get_plan: getPlan,
}

export { plansTools }
