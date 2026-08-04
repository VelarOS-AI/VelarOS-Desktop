import { extname } from 'node:path'

import type { UserActionCard } from '@velaros-ai/agent/protocol'
import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool, type ToolContext } from '../../ToolTypes'

import {
  buildProposalUpsertInput,
  findCurrentProposalArtifact,
  toProposalSnapshot,
} from './Proposals'
import { readActionCardResults } from './UserActionCard'

async function assertProposalDocumentAccessible(
  documentPath: string,
  ctx: ToolContext
): Promise<void> {
  if (extname(documentPath).toLowerCase() !== '.md') {
    throw new AppError('VALIDATION', '方案评审只接受 Markdown 文档（.md）。')
  }

  try {
    if (ctx.browser.isActive()) {
      await ctx.browser.readFile(documentPath, 1, 2, 500)
    } else {
      await ctx.project.readFile(documentPath, 1, 2, 500)
    }
  } catch (error) {
    throw new AppError(
      'VALIDATION',
      `无法读取方案文档，请先创建文件并传入工具返回的真实路径：${AppError.from(error).message}`
    )
  }
}

const getProposal = defineVelaTool<Record<string, never>>({
  name: 'proposal:get',
  role: 'inspect',
  category: 'general',
  summary: '读取当前会话的方案模式状态、文档和最近反馈。',
  suitable: ['方案模式中确认是否已有草稿、是否正在评审或已经完成。'],
  forbidden: ['不要用它修改方案。'],
  usage: ['无需参数。'],
  examples: [{}],
  notes: ['方案批准后状态为 complete。'],
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.proposalMode,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'all',
      kinds: ['plan'],
    })
    const current = findCurrentProposalArtifact(artifacts)
    return {
      status: current ? toProposalSnapshot(current).status : 'none',
      proposal: current ? toProposalSnapshot(current) : null,
    }
  },
})

const proposalReviewSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(parameterDescription({ description: '方案标题。' })),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe(parameterDescription({ description: '卡片上展示的方案摘要和关键取舍。' })),
  document_path: z
    .string()
    .trim()
    .min(1)
    .max(1200)
    .describe(
      parameterDescription({
        description: '已创建的 Markdown 方案文档真实路径；使用产物工具返回的 path。',
      })
    ),
})

const proposalReview = defineVelaTool<z.input<typeof proposalReviewSchema>>({
  name: 'proposal:review',
  role: 'control',
  category: 'general',
  summary: '提交 Markdown 方案给用户批准或退回；批准后完成方案并关闭方案模式。',
  suitable: ['完成信息收集、必要评审和方案文档后，提交最终方案给用户确认。'],
  forbidden: [
    '文档尚未创建或仍有会改变主方向的关键信息缺失时不要调用。',
    '不要用普通确认卡代替此工具，否则方案模式无法完成闭环。',
  ],
  protocol: [
    '先用 interaction:ask_user 收集会改变方案主方向的信息；不影响主方向的细枝末节自行做合理假设。',
    '先创建 .md 文档，再传入产物工具返回的真实 path。',
    '用户退回时按 feedback 修订同一份方案并重新调用；用户批准后当前轮只收尾，不开始执行。',
  ],
  usage: ['title/summary 面向用户；document_path 必须可读取且以 .md 结尾。'],
  examples: [
    {
      title: '统一认证改造方案',
      summary: '收敛到单一会话来源，分两阶段迁移，并保留可回滚路径。',
      document_path: '/workspace/.velaros/artifacts/markdown/auth-proposal.md',
    },
  ],
  notes: ['批准会返回 disabledPromptFeatures=["proposal"]，Renderer 据此自动关闭模式。'],
  schema: proposalReviewSchema,
  permissions: ['fs:read'],
  isAvailable: (ctx) => ctx.proposalMode && !!ctx.execution,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await assertProposalDocumentAccessible(input.document_path, ctx)

    const artifacts = await ctx.activeContext.listActiveContextArtifacts({
      status: 'all',
      kinds: ['plan'],
    })
    const current = findCurrentProposalArtifact(artifacts)
    const reviewing = await ctx.activeContext.upsertActiveContextArtifact(
      buildProposalUpsertInput({
        existing: current,
        title: input.title,
        summary: input.summary,
        documentPath: input.document_path,
        status: 'reviewing',
        now: Date.now(),
      })
    )
    const proposal = toProposalSnapshot(reviewing)
    const cardId = `proposal-review:${proposal.revision}:${Date.now()}`
    const card: UserActionCard = {
      id: cardId,
      title: input.title,
      description: input.summary.slice(0, 240),
      tone: 'info',
      icon: 'plan',
      blocking: true,
      artifact: {
        path: input.document_path,
        label: '查看完整方案',
      },
      actions: [
        {
          kind: 'acknowledge',
          label: '批准方案',
          completedLabel: '方案已批准',
          completedDescription: '方案已完成，方案模式已关闭。',
          icon: 'confirm',
          disableAfterClick: true,
        },
        {
          kind: 'reject',
          label: '退回修改',
          completedLabel: '已退回',
          icon: 'reject',
          disableAfterClick: true,
          input: {
            placeholder: '指出需要调整的方向（可选）',
            required: false,
            maxLength: 1000,
          },
        },
      ],
      createdAt: Date.now(),
    }

    const decision = await ctx.approval.awaitConfirmationDecision(
      `${input.title}\n${input.summary}\n方案文档：${input.document_path}`,
      ctx.abortSignal,
      createManualApprovalOptions({
        userActionCards: [card],
      })
    )
    const result = readActionCardResults(decision.message).find((entry) => entry.cardId === cardId)
    const approved = decision.approved && result?.actionKind === 'acknowledge'

    if (approved) {
      const completed = await ctx.activeContext.upsertActiveContextArtifact(
        buildProposalUpsertInput({
          existing: reviewing,
          title: input.title,
          summary: input.summary,
          documentPath: input.document_path,
          status: 'complete',
          now: Date.now(),
        })
      )
      return {
        approved: true,
        proposalStatus: 'complete',
        proposal: toProposalSnapshot(completed),
        disabledPromptFeatures: ['proposal'],
        message: '用户已批准方案。方案模式已完成；本轮不要开始实施。',
      }
    }

    const feedback = result?.message?.trim() || '用户退回方案，要求继续调整。'
    const rejected = await ctx.activeContext.upsertActiveContextArtifact(
      buildProposalUpsertInput({
        existing: reviewing,
        title: input.title,
        summary: input.summary,
        documentPath: input.document_path,
        status: 'drafting',
        feedback,
        now: Date.now(),
      })
    )
    return {
      approved: false,
      proposalStatus: 'drafting',
      feedback,
      proposal: toProposalSnapshot(rejected),
      message: '用户已退回方案。保持方案模式，按反馈修订后重新提交。',
    }
  },
})

export const proposalTools = {
  'proposal:get': getProposal,
  'proposal:review': proposalReview,
}
