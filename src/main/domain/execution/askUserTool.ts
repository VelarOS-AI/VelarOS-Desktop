import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../tools'

function createAskUserTool(): VelaTool<{ question: string }> {
  return {
    description:
      '向用户提一个问题，并暂停当前 execution，等待用户输入后再继续执行。',
    schema: z.object({
      question: z.string().min(1).describe('需要向用户提出的问题'),
    }),
    permissions: [],
    isConcurrencySafe: () => false,
    execute: async ({ question }, ctx) => {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法向用户提问。')
      }

      const answer = await ctx.execution.awaitUserInput(question, ctx.abortSignal)
      return { answer }
    },
  }
}

export { createAskUserTool }
