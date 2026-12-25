import type { StreamStatePayload } from '@velaros/ipc/protocol'

import type { ActTurnTrace } from '@velaros-ai/velaros/contracts'
import { isNull } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { usageTelemetryFromTrace } from '../../domain/rules/ConversationRules'
import type { ConversationWorkspaceHandle } from '../../domain/types/ConversationTypes'

type ConversationUsageTrace = Pick<ConversationWorkspaceHandle, 'trace' | 'traceBranches'>

/** 主线与辅助请求以持久 trace 对账；未知计数继续轮询，不能因支线关闭就记成零。 */
export class ConversationUsageAccounting {
  private readonly startedAt = Date.now()
  private readonly delivered = new Map<string, string>()
  private readonly cursors = new Map<
    string,
    { after: number; closed: boolean; activationId: string }
  >()
  private readonly pending = new Map<string, { sessionId: string; after: number }>()

  public constructor(
    private readonly emit: (
      value: Extract<StreamStatePayload, { kind: 'usage-telemetry' }>
    ) => void,
    private readonly context: () => { provider?: string; model: string },
    private readonly recordBranch?: (trace: ActTurnTrace) => void
  ) {}

  public record(trace: ActTurnTrace, currentRequest = true): void {
    const context = this.context()
    const summary = trace.requestSummary
    const model = summary && !summary.modelTruncated ? summary.model : context.model
    // 独立配置的辅助模型不能被主模型的供应商价格冒名计价。
    const archivedAt = trace.request?.createdAt ? Date.parse(trace.request.createdAt) : Number.NaN
    if (!currentRequest && archivedAt >= this.startedAt) this.recordBranch?.(trace)
    const provider =
      model === context.model && (currentRequest || archivedAt >= this.startedAt)
        ? context.provider
        : undefined
    const identity = `${trace.runId}:${trace.turnId}`
    const fingerprint = JSON.stringify([model, provider, trace.modelAccounting.usage])
    if (this.delivered.get(identity) === fingerprint) return
    this.emit(
      usageTelemetryFromTrace(trace, {
        model,
        provider,
        scope: currentRequest ? 'chat' : 'auxiliary',
        timestamp: Number.isFinite(archivedAt) ? archivedAt : Date.now(),
      })
    )
    this.delivered.set(identity, fingerprint)
  }

  public async project(handle: ConversationUsageTrace, final = false): Promise<void> {
    const branches = await handle.traceBranches()
    const previousPending = [...this.pending]
    for (const branch of branches) {
      const prior = this.cursors.get(branch.sessionId)
      if (prior?.closed && branch.status === 'closed' && prior.activationId === branch.activationId)
        continue
      let after = prior?.after ?? 0
      for (;;) {
        const previousAfter = after
        const page = await handle.trace({
          sessionId: branch.sessionId,
          after,
          limit: 32,
          maxChars: 32_768,
          activityLimit: 1,
        })
        for (const trace of page.turns) {
          this.record(trace, false)
          const key = `${trace.sessionId}:${trace.turnId}`
          if (trace.modelAccounting.usage.coverage !== 'known')
            this.pending.set(key, { sessionId: trace.sessionId, after: trace.request.sequence - 1 })
          else this.pending.delete(key)
          after = Math.max(after, trace.request.sequence)
        }
        this.cursors.set(branch.sessionId, {
          after,
          closed: false,
          activationId: branch.activationId,
        })
        if (isNull(page.nextAfter)) break
        if (page.nextAfter <= previousAfter)
          throw new AppError('PROTOCOL', 'Auxiliary request ledger pagination did not advance')
        after = Math.max(after, page.nextAfter)
      }
      this.cursors.set(branch.sessionId, {
        after,
        closed: branch.status === 'closed',
        activationId: branch.activationId,
      })
    }
    // 常规投影有界轮转；收尾把此前未知的请求各核对一次，支持供应商迟到补账。
    for (const [key, request] of previousPending.slice(0, final ? previousPending.length : 8)) {
      const page = await handle.trace({ ...request, limit: 1, maxChars: 1, activityLimit: 1 })
      const trace = page.turns[0]
      if (!trace || `${trace.sessionId}:${trace.turnId}` !== key) continue
      this.record(trace, false)
      this.pending.delete(key)
      if (trace.modelAccounting.usage.coverage !== 'known') this.pending.set(key, request)
    }
  }
}
