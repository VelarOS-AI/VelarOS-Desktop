import { AsyncLocalStorage } from 'node:async_hooks'
import type { ApprovalProvider } from '@velaros/workspace'
import type { ToolExecutionApi } from '@shared/types'

/**
 * WorkspaceApprovalContext
 *
 * Provides per-execution approval and policy injection for workspace kernel
 * instances. Uses AsyncLocalStorage so that concurrent applyEdit calls (from
 * different agent sessions) each carry their own execution context without
 * interfering with each other.
 *
 * Usage:
 *   1. Call `installApprovalProvider(kernel)` once after kernel creation.
 *      This wires a dynamic ApprovalProvider that reads from the store.
 *
 *   2. Wrap any kernel.applyEdit() call with:
 *        withApprovalContext({ execution, abortSignal, autoApproveHighImpactActions }, () =>
 *          kernel.applyEdit(...)
 *        )
 *      The approval provider will pick up the context for this async call chain.
 */

export interface ApprovalExecutionContext {
  execution: ToolExecutionApi | null
  abortSignal: AbortSignal
}

const approvalStore = new AsyncLocalStorage<ApprovalExecutionContext>()

/**
 * Runs `fn` within an async context that carries the given execution context.
 * Any approval.approve() calls triggered inside `fn` (or any await chains
 * started from it) will use this context.
 */
async function withApprovalContext<T>(
  ctx: ApprovalExecutionContext,
  fn: () => Promise<T>,
): Promise<T> {
  return approvalStore.run(ctx, fn)
}

/**
 * Builds the dynamic ApprovalProvider that reads from the AsyncLocalStorage.
 * Install this on kernel.providers.approval once at kernel creation.
 */
function buildDynamicApprovalProvider(): ApprovalProvider {
  return {
    async approve(request) {
      const ctx = approvalStore.getStore()

      // No execution context (background operation, no agent turn active) — allow.
      if (!ctx) return true

      // No execution API (e.g. non-interactive background task) — deny by default.
      if (!ctx.execution) return false

      const riskLabel =
        request.risk === 'high'
          ? '⚠️ High-risk operation'
          : '⚠️ Approval required'

      const pathList = request.paths?.length
        ? '\n' + request.paths.map((p) => `  • ${p}`).join('\n')
        : ''

      const message = [
        `${riskLabel}: ${request.action}`,
        request.reason ? `Reason: ${request.reason}` : '',
        pathList,
      ]
        .filter(Boolean)
        .join('\n')

      const decision = await ctx.execution.awaitConfirmationDecision(message, ctx.abortSignal)
      return decision.approved
    },
  }
}

/**
 * Install the dynamic approval provider on a freshly created workspace kernel.
 * Call this immediately after createVelarosWorkspaceBridge.
 */
function installApprovalProvider(kernel: { providers: { approval?: ApprovalProvider } }): void {
  kernel.providers.approval = buildDynamicApprovalProvider()
}

export { withApprovalContext, installApprovalProvider }
