import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { type TimerHost, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import {
  isProductAnalyticsReady,
  pendingConsentDecision,
  sameConsentSelection,
} from '../../domain/rules/AnalyticsRules'
import type { ProductAnalyticsConsentState } from '../../domain/types/AnalyticsTypes'

const ConsentRetryIntervalMs = 10 * 60_000

/** 宿主只注入配置订阅、写回和 Cloud 端口；构造期间不订阅、不发送请求。 */
export interface ProductAnalyticsConsentOptions {
  readState(): ProductAnalyticsConsentState
  updateState(patch: Partial<ProductAnalyticsConsentState>): void
  subscribe(listener: () => void): () => void
  recordConsent(decision: 'allowed' | 'declined', signal: AbortSignal): Promise<void>
  flushAnalytics(): Promise<void>
  timerHost?: Partial<TimerHost>
}

/** 持有选择代次、同步回执与重试；退出封闭准入并等待请求收尾。 */
export interface ProductAnalyticsConsentApi {
  start(): void
  isEnabled(): boolean
  isReady(): boolean
  requireNotice(): void
  synchronize(): Promise<void>
  dispose(): Promise<void>
}

export class ProductAnalyticsConsent implements ProductAnalyticsConsentApi {
  private readonly log = Log.tag('ProductAnalyticsConsent')
  private readonly timers: TimerScope
  private readonly controller = new AbortController()
  private started = false
  private revision = 0
  private observed?: ProductAnalyticsConsentState
  private requested = false
  private unsubscribe?: () => void
  private inFlight?: Promise<void>
  private closing?: Promise<void>

  constructor(private readonly options: ProductAnalyticsConsentOptions) {
    this.timers = new TimerScope({ name: 'ProductAnalyticsConsent', host: options.timerHost })
  }

  public start(): void {
    if (this.started || this.closing) return
    this.started = true
    this.observed = { ...this.options.readState() }
    this.unsubscribe = this.options.subscribe(() => this.onConfigurationChanged())
    this.timers.every(ConsentRetryIntervalMs, () => void this.synchronize(), { unref: true })
    void this.synchronize()
  }

  public isEnabled(): boolean {
    return this.options.readState().productAnalyticsEnabled
  }

  public isReady(): boolean {
    return isProductAnalyticsReady(this.options.readState())
  }

  public requireNotice(): void {
    if (this.closing) return
    const state = this.options.readState()
    if (
      !state.productAnalyticsEnabled ||
      state.productAnalyticsNoticeResolved ||
      state.productAnalyticsNoticeRequired
    )
      return
    this.options.updateState({ productAnalyticsNoticeRequired: true })
  }

  public synchronize(): Promise<void> {
    if (!this.started || this.closing) return Promise.resolve()
    if (this.inFlight) return this.inFlight
    this.requested = true
    this.inFlight = Promise.resolve()
      .then(() => this.synchronizeRequested())
      .catch((error) => {
        if (!this.closing)
          this.log.warn('Failed to synchronize product analytics consent', { error })
      })
      .finally(() => {
        this.inFlight = undefined
        if (this.requested && !this.closing) void this.synchronize()
      })
    return this.inFlight
  }

  public dispose(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    // 先登记退出回执，再发出取消；取消监听器重入也只取得同一回执。
    const failures: unknown[] = []
    for (const release of [() => this.timers.dispose(), () => this.unsubscribe?.()]) {
      try {
        release()
      } catch (error) {
        this.log.warn('Failed to release consent resources', { error })
        failures.push(error)
      }
    }
    this.unsubscribe = undefined
    this.controller.abort()
    void Promise.resolve(this.inFlight)
      .then(() => {
        if (!isEmpty(failures)) throw new AggregateError(failures, 'Consent cleanup failed.')
      })
      .then(completion.resolve, completion.reject)
    return completion.promise
  }

  private onConfigurationChanged(): void {
    if (this.closing) return
    const current = { ...this.options.readState() }
    if (this.observed && sameConsentSelection(this.observed, current)) return
    this.observed = current
    this.revision++
    this.requested = true
    void this.synchronize()
  }

  private async synchronizeRequested(): Promise<void> {
    while (this.requested && !this.closing) {
      this.requested = false
      const revision = this.revision
      const decision = pendingConsentDecision(this.options.readState())
      if (!decision) return
      try {
        await this.options.recordConsent(decision, this.controller.signal)
        if (this.closing) return
        if (
          this.revision !== revision ||
          pendingConsentDecision(this.options.readState()) !== decision
        )
          continue
        this.options.updateState({ productAnalyticsConsentReceiptRecorded: true })
        // 写回会同步通知配置消费者；再次读取当前选择，避免通知期间撤销后仍触发上传。
        if (this.isReady()) await this.options.flushAnalytics()
      } catch (error) {
        if (!this.closing) this.log.warn('Product analytics consent remains pending', { error })
      }
    }
  }
}
