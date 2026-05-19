import { z } from 'zod'

import { AppError } from '@shared/error'

import type { VelaTool } from '../../tools'

/**
 * 内置工具：请求用户对当前动作做出确认。
 *
 * 调用时把 execution 切到 awaiting_confirmation。用户同意时工具返回 approved:true 继续执行；
 * 拒绝则 awaitConfirmation 抛 EXECUTION_DENIED，由 AgentRunner 终止本次执行。
 * 非并发安全：不应该和其他工具同时调度。
 */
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

      await ctx.execution.awaitConfirmation(message, ctx.abortSignal, {
        requireManualApproval: true,
      })
      return { approved: true }
    },
  }
}

export { createRequestConfirmationTool }
