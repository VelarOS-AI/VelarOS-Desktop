import { z } from 'zod'

import { AppError } from '@velaros/core/error'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import { directiveTypeSchema } from './ActiveDirectives'
import {
  assertCanBlockGoal,
  assertGoalCanComplete,
  assertGoalStepHostEvidenceVerified,
  assertGoalStepVerificationAfterDiffEvidence,
  assertNoUnsignedGoalStepCompletions,
  buildGoalStateUpsertInput,
  buildGoalTerminalUpsertInput,
  buildGoalUpsertInput,
  completeGoalStep,
  findCurrentGoalArtifact,
  type GoalConstraint,
  type GoalStep,
  type GoalStepEvidenceClaim,
  resolveGoalStepHostEvidence,
  toGoalSnapshot,
} from './Goals'
import { planStatusSchema } from './Plans'

const goalStatusSchema = z.enum(['complete', 'blocked'])
const goalStepEvidenceSchema = z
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
        description: 'verification/command 证据对应的完整命令；host 会匹配本轮或会话账本中已成功执行的命令证据。',
      })
    ),
    paths: z.array(z.string().trim().min(1).max(500)).min(1).max(12).optional().describe(
      parameterDescription({
        description: 'diff/files 证据对应的文件路径列表；host 会匹配本轮或会话账本中仍然 fresh 的 file-change/file-read 证据。',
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

const goalStepSchema = z.object({
  id: z.string().min(1).max(80).optional().describe(
    parameterDescription({
      description: '稳定步骤 ID；已有步骤可复用。',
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

const goalConstraintSchema = z.object({
  id: z.string().min(1).max(120).optional().describe(
    parameterDescription({
      description: '可选稳定 ID；更新同一约束时复用。',
    })
  ),
  title: z.string().min(1).max(160).describe(
    parameterDescription({
      description: '约束标题，简短描述用户固定的规则。',
    })
  ),
  content: z.string().min(1).max(1000).describe(
    parameterDescription({
      description: '后续轮次必须遵守的具体约束内容。',
    })
  ),
  directiveType: directiveTypeSchema.describe(
    parameterDescription({
      description: '约束类型。',
      values: [
        'prohibition：禁令或不允许做的事。',
        'preference：用户偏好。',
        'process：执行流程要求。',
        'requirement：结果或行为需求。',
        'other：无法归类但用户明确要求固定。',
      ],
    })
  ),
  sourceMessageId: z.string().min(1).max(120).optional().describe(
    parameterDescription({
      description: '触发该约束的用户消息 ID；没有时省略。',
    })
  ),
})

const getGoal = defineVelaTool<Record<string, never>>({
  name: 'get_goal',
  role: 'inspect',
  category: 'general',
  summary: '读取当前 session 的目标模式目标状态。',
  suitable: ['目标模式下需要确认目标是否已创建、完成或进入受阻审计。'],
  forbidden: ['不要用它修改目标状态。'],
  usage: ['无需参数。'],
  examples: [{}],
  notes: ['目标模式下收尾前应先确认当前目标状态。'],
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'all',
      kinds: ['requirement'],
    })
    const artifact = findCurrentGoalArtifact(artifacts)
    const goal = artifact ? toGoalSnapshot(artifact) : null

    return {
      status: goal?.status ?? 'none',
      goal,
      minimumBlockedAuditTurns: 3,
    }
  },
})

const createGoal = defineVelaTool<{
  objective: string
  token_budget?: number
  steps?: GoalStep[]
  constraints?: GoalConstraint[]
}>({
  name: 'create_goal',
  role: 'control',
  category: 'general',
  summary: '为目标模式创建一个当前 session 的活动目标。',
  suitable: ['目标模式刚开始且尚未存在活动目标。'],
  forbidden: ['不要在已有活动目标时重复创建；改完成/阻塞状态请用 update_goal。'],
  usage: [
    'objective 写清本次要达成的结果；token_budget 只有用户明确给预算时才传。',
    '目标生命周期步骤写入 steps；如果用户同时要求可见 plan/计划，另行调用 update_plan 维护 execution plan；需要持续遵守的用户约束写入 constraints。',
  ],
  examples: [
    {
      objective: '修复保存失败并跑验证',
      steps: [{ step: '定位保存失败路径', status: 'in_progress' }],
    },
  ],
  notes: ['同一 session 同时只允许一个活动目标。'],
  schema: z.object({
    objective: z.string().trim().min(1).max(2000).describe(
      parameterDescription({
        description: '本次目标模式要达成的具体目标。',
      })
    ),
    token_budget: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        parameterDescription({
          description: '可选 token 预算；只有用户明确要求预算时设置。',
        })
      ),
    steps: z
      .array(goalStepSchema)
      .min(1)
      .max(12)
      .optional()
      .describe(
        parameterDescription({
          description: '目标拆解出的完整生命周期步骤列表；不替代 update_plan 的可见 execution plan。',
        })
      ),
    constraints: z
      .array(goalConstraintSchema)
      .min(1)
      .max(20)
      .optional()
      .describe(
        parameterDescription({
          description: '目标边界内需要持续遵守的完整约束列表；用于替代单独的 active directive 状态。',
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'all',
      kinds: ['requirement'],
    })
    const current = findCurrentGoalArtifact(artifacts)
    if (current && toGoalSnapshot(current).status === 'active') {
      throw new AppError('VALIDATION', 'Active goal already exists. Use get_goal or update_goal.')
    }

    const artifact = await ctx.activeContext.upsertActiveContextArtifact(
      buildGoalUpsertInput({
        objective: input.objective.trim(),
        tokenBudget: input.token_budget,
        steps: input.steps,
        constraints: input.constraints,
        now: Date.now(),
      })
    )
    const goal = toGoalSnapshot(artifact)

    return {
      status: goal.status,
      goal,
    }
  },
})

const updateGoal = defineVelaTool<{
  status?: 'complete' | 'blocked'
  objective?: string
  steps?: GoalStep[]
  complete_step?: string | number
  evidence?: GoalStepEvidenceClaim[]
  constraints?: GoalConstraint[]
}>({
  name: 'update_goal',
  role: 'control',
  category: 'general',
  summary: '更新当前 session 的统一目标状态，或把目标标记为完成/受阻。',
  suitable: [
    '需要同步目标、步骤或约束状态。',
    '目标已实际完成，或同一阻塞条件已经连续审计多轮后仍无法推进。',
  ],
  forbidden: ['不要用它创建目标；不要在第一次卡住时直接标记 blocked。'],
  usage: [
    '不传 status 时只更新 objective/steps/constraints。',
    'complete_step 传步骤 id、标题或 1-based 序号；host 会把该步骤标为 completed，并在没有进行中步骤时推进下一个 pending。',
    '完成验证、命令、文件检查或文件修改步骤时，随 complete_step 传 evidence；host 会记录 command/diff/files evidence 的匹配状态，未匹配不会阻断步骤完成，但引用已观察到的失败命令会被拒绝。',
    'status=complete 仅在目标真正完成时使用；status=blocked 需要满足连续阻塞审计阈值。',
  ],
  examples: [
    { steps: [{ step: '跑验证', status: 'in_progress' }] },
    {
      complete_step: '跑验证',
      evidence: [{ kind: 'verification', summary: '单测通过', command: 'bun test src/foo.test.ts' }],
    },
    { status: 'complete' },
    { status: 'blocked' },
  ],
  notes: ['目标进入终态后，目标模式收尾门才允许本次执行完成。'],
  schema: z
    .object({
      status: goalStatusSchema
        .optional()
        .describe(
          parameterDescription({
            description: '目标终态；不传时仅更新目标状态字段。',
            values: [
              'complete：目标已经真正完成。',
              'blocked：连续阻塞审计达到阈值后仍无法推进。',
            ],
          })
        ),
      objective: z.string().trim().min(1).max(2000).optional().describe(
        parameterDescription({
          description: '可选的新目标描述；省略则保留当前目标。',
        })
      ),
      steps: z
        .array(goalStepSchema)
        .min(1)
        .max(12)
        .optional()
        .describe(
          parameterDescription({
            description: '目标拆解出的完整生命周期步骤列表；不替代 update_plan 的可见 execution plan。',
          })
        ),
      complete_step: z
        .union([z.string().trim().min(1).max(160), z.number().int().positive().max(12)])
        .optional()
        .describe(
          parameterDescription({
            description: '可选：完成一个目标步骤；传步骤 id、标题或 1-based 序号。',
          })
        ),
      evidence: z
        .array(goalStepEvidenceSchema)
        .min(1)
        .max(8)
        .optional()
        .describe(
          parameterDescription({
            description:
              '可选：完成步骤时声明的证据。verification/command 需要 command；diff/files 需要 paths；host 会用本轮 runtime evidence 和会话 evidence ledger 校验。',
          })
        ),
      constraints: z
        .array(goalConstraintSchema)
        .min(1)
        .max(20)
        .optional()
        .describe(
          parameterDescription({
            description: '目标边界内需要持续遵守的完整约束列表；用于替代单独的 active directive 状态。',
          })
        ),
    })
    .refine(
      (input) =>
        !!input.status ||
        !!input.objective ||
        !!input.steps?.length ||
        isPresent(input.complete_step) ||
        !!input.evidence?.length ||
        !!input.constraints?.length,
      {
        message: '至少传 status、objective、steps、complete_step 或 constraints 之一。',
      }
    )
    .refine((input) => !(input.steps?.length && isPresent(input.complete_step)), {
      message: 'complete_step 不能和完整 steps 同时传。',
    })
    .refine((input) => !input.evidence?.length || isPresent(input.complete_step), {
      message: 'evidence 只能和 complete_step 一起传。',
    }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'all',
      kinds: ['requirement'],
    })
    const artifact = findCurrentGoalArtifact(artifacts)
    if (!artifact || toGoalSnapshot(artifact).status !== 'active') {
      throw new AppError('VALIDATION', 'No active goal exists. Use create_goal first.')
    }

    let currentArtifact = artifact
    if (input.steps && isPresent(input.complete_step)) {
      throw new AppError('VALIDATION', 'complete_step cannot be combined with full steps.')
    }
    if (input.steps) {
      assertNoUnsignedGoalStepCompletions(toGoalSnapshot(artifact).steps, input.steps)
    }

    let stepCompletion: Nullable<ReturnType<typeof completeGoalStep>> = null
    const stepHostEvidence = resolveGoalStepHostEvidence({
      claims: input.evidence,
      evidenceLedger: ctx.evidenceLedger,
      runtimeEvidence: ctx.runtimeEvidence?.list(),
    })
    if (isPresent(input.complete_step)) {
      stepCompletion = completeGoalStep(toGoalSnapshot(artifact).steps, input.complete_step)
      assertGoalStepHostEvidenceVerified(stepHostEvidence)
      assertGoalStepVerificationAfterDiffEvidence(stepHostEvidence)
    }

    if (input.objective || input.steps || stepCompletion || input.constraints) {
      currentArtifact = await ctx.activeContext.upsertActiveContextArtifact(
        buildGoalStateUpsertInput({
          artifact,
          objective: input.objective,
          steps: stepCompletion?.steps ?? input.steps,
          constraints: input.constraints,
        })
      )
    }

    const current = toGoalSnapshot(currentArtifact)
    if (input.status === 'complete') {
      assertGoalCanComplete(current)
    }
    if (input.status === 'blocked') {
      assertCanBlockGoal(current)
    }

    const updatedArtifact = input.status
      ? await ctx.activeContext.upsertActiveContextArtifact(
          buildGoalTerminalUpsertInput({
            artifact: currentArtifact,
            status: input.status,
            now: Date.now(),
          })
        )
      : currentArtifact
    const goal = toGoalSnapshot(updatedArtifact)

    return {
      status: goal.status,
      goal,
      completedStep: toNullable(stepCompletion?.completedStep),
      promotedStep: toNullable(stepCompletion?.promotedStep),
      allStepsResolved: toNullable(stepCompletion?.allStepsResolved),
      hostEvidenceStatus: stepHostEvidence.status,
      hostVerifiedEvidenceCount: stepHostEvidence.verifiedCount,
      hostEvidence: stepHostEvidence.matchedEvidence,
      evidenceReceipts: stepHostEvidence.receipts,
      nextAction: stepCompletion
        ? stepCompletion.allStepsResolved
          ? 'All goal steps are resolved. If the objective is truly complete, call update_goal({status:"complete"}).'
          : 'Continue with the active goal step.'
        : null,
      finalTokenUsage: null,
    }
  },
})

const goalTools = {
  get_goal: getGoal,
  create_goal: createGoal,
  update_goal: updateGoal,
}

export { goalTools }
