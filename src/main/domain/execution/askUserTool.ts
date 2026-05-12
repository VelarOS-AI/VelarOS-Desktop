import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../tools'

/**
 * 内置工具：向用户提问并等待文本回复。
 *
 * 工具一旦被调用就会把 execution 切到 awaiting_input，
 * 通过 ExecutionInteractionCoordinator 暂停在 awaitUserInput 上，直到 renderer 提交 answer 才继续。
 * 标记为非并发安全（isConcurrencySafe: false），避免被并行调度。
 */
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
