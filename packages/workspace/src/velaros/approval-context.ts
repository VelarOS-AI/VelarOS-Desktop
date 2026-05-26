import { AsyncLocalStorage } from 'node:async_hooks'

import type { ApprovalProvider } from '../types/policy.js'

export interface ApprovalExecutionApi {
  awaitConfirmationDecision: (
    message: string,
    abortSignal: AbortSignal,
    options?: { approvalRisk?: 'low' | 'high' }
  ) => Promise<{ approved: boolean }>
}

export interface ApprovalExecutionContext {
  execution: ApprovalExecutionApi | null
  abortSignal: AbortSignal
}

const approvalStore = new AsyncLocalStorage<ApprovalExecutionContext>()

async function withApprovalContext<T>(
  ctx: ApprovalExecutionContext,
  fn: () => Promise<T>
): Promise<T> {
  return approvalStore.run(ctx, fn)
}

function buildDynamicApprovalProvider(): ApprovalProvider {
  return {
    async approve(request) {
      const ctx = approvalStore.getStore()

      if (!ctx) return true
      if (!ctx.execution) return false

      const riskLabel =
        request.risk === 'high' ? 'High-risk operation' : 'Approval required'
      const pathList =
        request.paths && request.paths.length > 0
          ? `\n${request.paths.map((path) => `  - ${path}`).join('\n')}`
          : ''

      const message = [
        `${riskLabel}: ${request.action}`,
        request.reason ? `Reason: ${request.reason}` : '',
        pathList,
      ]
        .filter(Boolean)
        .join('\n')

      const decision = await ctx.execution.awaitConfirmationDecision(message, ctx.abortSignal, {
        approvalRisk: request.risk === 'high' ? 'high' : 'low',
      })
      return decision.approved
    },
  }
}

function installApprovalProvider(kernel: { providers: { approval?: ApprovalProvider } }): void {
  kernel.providers.approval = buildDynamicApprovalProvider()
}

export { installApprovalProvider, withApprovalContext }
