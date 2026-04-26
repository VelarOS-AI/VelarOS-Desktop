import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../tools'

function createRequestConfirmationTool(): VelaTool<{ message: string }> {
  return {
    description:
      '向用户请求一次明确确认，并暂停当前 execution；用户批准后继续，拒绝则终止执行。',
    schema: z.object({
      message: z.string().min(1).describe('需要用户确认的内容'),
    }),
    permissions: [],
    isConcurrencySafe: () => false,
    execute: async ({ message }, ctx) => {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求确认。')
      }

      await ctx.execution.awaitConfirmation(message, ctx.abortSignal)
      return { approved: true }
    },
  }
}

export { createRequestConfirmationTool }
