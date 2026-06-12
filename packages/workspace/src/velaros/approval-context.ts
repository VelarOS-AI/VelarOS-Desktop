import { AsyncLocalStorage } from 'node:async_hooks'

import type { ApprovalProvider } from '../types/policy.js'

export interface ApprovalExecutionApi {
  awaitConfirmationDecision: (
    message: string,
    abortSignal: AbortSignal,
    options?: { approvalRisk?: 'low' | 'high'; riskScope?: string }
  ) => Promise<{ approved: boolean }>
}

export interface ApprovalExecutionContext {
  execution: ApprovalExecutionApi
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

      const riskLabel =
        request.risk === 'high' ? '高风险操作' : '需要审批'
      const pathList =
        request.paths && !request.paths.isEmpty
          ? `\n${request.paths.map((path) => `  - ${path}`).join('\n')}`
          : ''

      const message = [
        `${riskLabel}: ${request.action}`,
        request.reason ? `原因：${request.reason}` : '',
        pathList,
      ]
        .filter(Boolean)
        .join('\n')

      const decision = await ctx.execution.awaitConfirmationDecision(message, ctx.abortSignal, {
        approvalRisk: request.risk === 'high' ? 'high' : 'low',
        riskScope:
          request.risk === 'high'
            ? `workspace-approval:${request.risk}:${request.action}`
            : undefined,
      })
      return decision.approved
    },
  }
}

function installApprovalProvider(kernel: { providers: { approval?: ApprovalProvider } }): void {
  kernel.providers.approval = buildDynamicApprovalProvider()
}

export { installApprovalProvider, withApprovalContext }
