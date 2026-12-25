import { emptySnapshot } from '../../domain/rules/AnalyticsRules'
import type {
  ProductCounter,
  DesktopProductAnalyticsMetricsSnapshot,
} from '../../domain/types/AnalyticsTypes'

/** 产品统计实例只保存当前进程的待提交增量。 */
export interface ProductAnalyticsMetricsApi {
  signal(): AbortSignal
  setEnabled(enabled: boolean): void
  generation(): Nullable<number>
  markSessionLoaded(sessionId: string): void
  recordSessionSaved(sessionId: string, isNew: boolean): void
  recordProduct(name: ProductCounter): void
  recordRuntime(snapshot: DesktopProductAnalyticsMetricsSnapshot): void
  hasPending(): boolean
  capture(): DesktopProductAnalyticsMetricsSnapshot
  discardPending(): void
}

class ProductAnalyticsMetrics implements ProductAnalyticsMetricsApi {
  readonly #existingSessions = new Set<string>()
  #pending = emptySnapshot()
  #enabled = true
  #generation = 0
  #controller = new AbortController()
  public signal(): AbortSignal {
    return this.#controller.signal
  }

  public setEnabled(enabled: boolean): void {
    if (this.#enabled === enabled) return
    this.#enabled = enabled
    this.#generation++
    const previous = this.#controller
    this.#controller = new AbortController()
    previous.abort()
    this.discardPending()
  }

  public generation(): Nullable<number> {
    return this.#enabled ? this.#generation : null
  }

  public markSessionLoaded(sessionId: string): void {
    this.#existingSessions.add(sessionId)
  }

  public recordSessionSaved(sessionId: string, isNew: boolean): void {
    const existed = this.#existingSessions.has(sessionId)
    this.#existingSessions.add(sessionId)
    if (this.#enabled && isNew && !existed) this.#pending.conversationCount++
  }

  public recordProduct(name: ProductCounter): void {
    if (this.#enabled) this.#pending.counters.set(name, (this.#pending.counters.get(name) ?? 0) + 1)
  }

  public recordRuntime(snapshot: DesktopProductAnalyticsMetricsSnapshot): void {
    if (!this.#enabled) return
    for (const trace of snapshot.traces) this.#pending.traces.push(trace)
    this.#pending.toolCallCount += snapshot.toolCallCount
    this.#pending.toolSuccessCount += snapshot.toolSuccessCount
    this.#pending.toolFailureCount += snapshot.toolFailureCount
    this.#pending.inputTokens += snapshot.inputTokens
    this.#pending.outputTokens += snapshot.outputTokens
    for (const [name, count] of snapshot.counters)
      this.#pending.counters.set(name, (this.#pending.counters.get(name) ?? 0) + count)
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
      this.#pending.traces.length > 0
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

/** 只记录同一开启周期内发起且已返回的产品操作。 */
export type ProductRecorder = (...names: ProductCounter[]) => void
export function productRecorder(metrics?: ProductAnalyticsMetricsApi): ProductRecorder {
  const generation = metrics?.generation() ?? null
  return (...names) => {
    if (!metrics || generation === null || metrics.generation() !== generation) return
    for (const name of names) metrics.recordProduct(name)
  }
}
