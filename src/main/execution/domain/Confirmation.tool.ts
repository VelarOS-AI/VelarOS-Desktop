import { z } from 'zod'

import { AppError } from '@shared/error'

import type { VelaTool } from '../../tools'
import {
  renderParameterDescription as parameterDescription,
  renderToolDescription,
} from '../../tools/ToolDescription'

const requestConfirmationTool: VelaTool<{ message: string }> = {
  description: renderToolDescription({
    description: '向用户请求一次明确确认。',
    suitable: ['执行高风险、长期运行或需要人工授权的动作前。'],
    forbidden: ['不要用于普通说明或不需要用户决策的信息提示。'],
    usage: ['传 message 描述待确认动作；工具会暂停当前 execution。'],
    examples: ['请求确认即将运行可能写文件的命令。'],
    notes: ['用户批准后继续，拒绝时终止本次 execution。'],
  }),
  schema: z.object({
    message: z.string().min(1).describe(
      parameterDescription({
        description: '需要用户确认的内容。',
        usage: ['说明即将执行的动作、原因和影响范围。'],
      })
    ),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ message }, ctx) => {
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求确认。')
    }

    await ctx.execution.awaitConfirmation(message, ctx.abortSignal, {
      requireManualApproval: true,
    })
    return { approved: true }
  },
}

const confirmationTools = {
  request_confirmation: requestConfirmationTool,
}

export { confirmationTools }
