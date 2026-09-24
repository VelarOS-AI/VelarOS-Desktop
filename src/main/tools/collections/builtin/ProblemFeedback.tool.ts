import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`
  if (bytes < 1_024 * 1_024) return `${Math.ceil(bytes / 1_024)} KB`
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`
}

const submitProblemFeedback = defineVelaTool<{ message: string }>({
  name: 'feedback:submit',
  role: 'control',
  category: 'interaction',
  summary: '收集 VelarOS 诊断证据，完成本机脱敏并在用户确认后上传官方问题反馈。',
  suitable: ['用户明确要求向 VelarOS 官方反馈产品故障、异常行为或体验问题。'],
  forbidden: [
    '不要用于普通项目代码缺陷、第三方产品问题或一般建议任务。',
    '不要添加聊天全文、项目文件、截图、密码、Token、Cookie、API Key 或私钥。',
    '不得绕过提交前的文件清单和用户确认。',
  ],
  protocol: [
    'message 写成可独立阅读的问题报告，包含实际表现、预期表现、复现步骤、频率和大致时间。',
    '宿主只收集官方诊断范围并在本机脱敏；工具确认卡展示的是实际待上传包摘要。',
  ],
  usage: ['准备好完整描述后调用一次；用户拒绝或网络失败时不要自动重试。'],
  examples: [
    {
      message:
        '实际表现：点击新建系统工作区后界面一直加载。预期表现：工作区在数秒内打开。复现步骤：从侧边栏点击加号并选择日常任务。今天 14:30 左右连续出现 3 次。',
    },
  ],
  notes: ['这是向外部服务器上传数据的操作，每次调用都必须经过独立的人工确认。'],
  schema: z
    .object({
      message: z
        .string()
        .trim()
        .min(1)
        .max(10_000)
        .describe(parameterDescription({ description: '完整、可复现的问题描述。' })),
    })
    .strip(),
  permissions: ['network'],
  capabilities: {
    effectKind: 'write',
    writeScopes: ['velaros-feedback'],
    concurrency: 'unsafe',
    reason: 'upload user-approved diagnostic evidence to VelarOS Cloud',
  },
  isAvailable: (ctx) => !!ctx.feedback,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const feedback = ctx.feedback
    if (!feedback) return { submitted: false, message: '当前运行时未接入官方问题反馈能力。' }

    const prepared = await feedback.prepare(input.message)
    try {
      ctx.abortSignal.throwIfAborted()
      const decision = await ctx.approval.awaitConfirmationDecision(
        [
          '确认向 VelarOS 官方服务器提交这份问题反馈？',
          '',
          `问题描述（已脱敏）：${prepared.messagePreview}`,
          `证据文件：${prepared.fileNames.join('、')}`,
          `ZIP 体积：${formatBytes(prepared.packageSizeBytes)}`,
          `敏感信息替换：${prepared.redactionCount} 处`,
          `排除文件：${prepared.excludedFileCount} 个`,
          '',
          '证据包不包含聊天历史、账号凭据、截图或项目文件。',
        ].join('\n'),
        ctx.abortSignal,
        createManualApprovalOptions({
          approvalRisk: 'high',
          riskScope: `feedback-submit:${prepared.id}`,
        })
      )
      if (!decision.approved) {
        return {
          submitted: false,
          message: decision.message?.trim()
            ? `用户取消提交，并说明：${decision.message.trim()}`
            : '用户取消了问题反馈提交。',
        }
      }

      ctx.abortSignal.throwIfAborted()
      const result = await feedback.submit(prepared.id)
      return {
        submitted: true,
        feedbackId: result.id,
        message: `问题反馈已提交，反馈编号：${result.id}`,
      }
    } finally {
      feedback.discard(prepared.id)
    }
  },
})

export const feedbackTools = Object.freeze({
  'feedback:submit': submitProblemFeedback,
})
