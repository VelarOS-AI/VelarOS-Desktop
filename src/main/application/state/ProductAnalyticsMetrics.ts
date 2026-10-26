import { emptySnapshot } from '../../domain/rules/AnalyticsRules'
import type { DesktopProductAnalyticsMetricsSnapshot } from '../../domain/types/AnalyticsTypes'

/** 产品统计实例只保存当前进程的待提交增量。 */
export interface ProductAnalyticsMetricsApi {
  setRuntimeIdentity(accountId: Nullable<string>): void
  setEnabled(enabled: boolean): void
  revision(): number
  generation(): Nullable<number>
  markSessionLoaded(sessionId: string): void
  recordSessionSaved(sessionId: string, isNew: boolean): void
  recordRuntime(snapshot: DesktopProductAnalyticsMetricsSnapshot): void
  hasPending(): boolean
  capture(): DesktopProductAnalyticsMetricsSnapshot
  discardPending(): void
}

class ProductAnalyticsMetrics implements ProductAnalyticsMetricsApi {
  readonly #existingSessions = new Set<string>()
  #pending = emptySnapshot()
  #enabled = false
  #generation = 0
  #accountId: Nullable<string> = null

  public setRuntimeIdentity(accountId: Nullable<string>): void {
    if (this.#accountId === accountId) return
    this.#accountId = accountId
    this.#generation++
    this.discardPending()
  }

  public setEnabled(enabled: boolean): void {
    if (this.#enabled === enabled) return
    this.#enabled = enabled
    this.#generation++
    this.discardPending()
  }

  public revision(): number {
    return this.#generation
  }

  public generation(): Nullable<number> {
    return this.#enabled && this.#accountId ? this.#generation : null
  }

  public markSessionLoaded(sessionId: string): void {
    this.#existingSessions.add(sessionId)
  }

  public recordSessionSaved(sessionId: string, isNew: boolean): void {
    // 不读取历史快照；匿名使用期间的运行账不会在登录后被追补上传。
    const existed = this.#existingSessions.has(sessionId)
    this.#existingSessions.add(sessionId)
    if (this.#enabled && this.#accountId && isNew && !existed) this.#pending.conversationCount++
  }

  public recordRuntime(snapshot: DesktopProductAnalyticsMetricsSnapshot): void {
    if (!this.#enabled || !this.#accountId) return
    this.#pending.toolCallCount += snapshot.toolCallCount
    this.#pending.toolSuccessCount += snapshot.toolSuccessCount
    this.#pending.toolFailureCount += snapshot.toolFailureCount
    this.#pending.inputTokens += snapshot.inputTokens
    this.#pending.outputTokens += snapshot.outputTokens
    for (const [name, count] of snapshot.counters)
      this.#pending.counters.set(name, (this.#pending.counters.get(name) ?? 0) + count)
    for (const [name, model] of snapshot.models) {
      const current = this.#pending.models.get(name) ?? {
        ...model,
        calls: 0,
        failures: 0,
        inputTokens: 0,
        outputTokens: 0,
      }
      current.calls += model.calls
      current.failures += model.failures
      current.inputTokens += model.inputTokens
      current.outputTokens += model.outputTokens
      this.#pending.models.set(name, current)
    }
    for (const [name, value] of snapshot.measurements) {
      const current = this.#pending.measurements.get(name) ?? { count: 0, total: 0, maximum: 0 }
      current.count += value.count
      current.total += value.total
      current.maximum = Math.max(current.maximum, value.maximum)
      this.#pending.measurements.set(name, current)
    }
  }

  public hasPending(): boolean {
    return (
      this.#pending.conversationCount > 0 ||
      this.#pending.counters.size > 0 ||
      this.#pending.models.size > 0
    )
  }

  /** 移交整个批次；上传者持有失败批次并用原 eventId 重试，新数据进入下一批。 */
  public capture(): DesktopProductAnalyticsMetricsSnapshot {
    const captured = this.#pending
    this.#pending = emptySnapshot()
    return captured
  }

  public discardPending(): void {
    this.#pending = emptySnapshot()
  }
}

/** 创建由应用装配持有的统计实例。 */
export function createProductAnalyticsMetrics(): ProductAnalyticsMetricsApi {
  return new ProductAnalyticsMetrics()
}
