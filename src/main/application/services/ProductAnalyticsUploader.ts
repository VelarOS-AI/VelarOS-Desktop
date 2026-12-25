import { isNotNull, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  MaximumProductAnalyticsSampleSeconds,
  ProductAnalyticsUploadIntervalMs,
} from '../../domain/rules/AccountSession'
import type { DesktopProductAnalyticsMetadata } from '../../domain/types/AccountTypes'
import type { JsonRequestOptions } from '../../infrastructure/HttpClient'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'

interface ProductAnalyticsUploaderOptions {
  tokens: {
    getAnalyticsId?(): Promise<string>
    consumeOfflineActiveSeconds(seconds: number): Promise<void>
    loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>>
    saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void>
  }
  metrics: ProductAnalyticsMetricsApi
  metadata: DesktopProductAnalyticsMetadata
  isActivelyUsed(): boolean
  postActivity(request: Omit<JsonRequestOptions, 'url'>, assertEnabled: () => void): Promise<void>
}

/** 产品改进样本、上传节流和选择变化由一个运行期所有者串行处理。 */
export class ProductAnalyticsUploader {
  private readonly sessionId = crypto.randomUUID()
  private lastActiveSampleAt = Date.now()
  private lastAttemptAt: Nullable<number> = null
  private rateLimitLoaded = false
  private operationTail: Promise<void> = Promise.resolve()
  private pendingActiveSeconds = 0
  private lastWarningAt = 0
  private readonly queue: Omit<JsonRequestOptions, 'url'>[] = []
  private installationId?: string
  private retryAt = 0

  constructor(private readonly options: ProductAnalyticsUploaderOptions) {
    this.observeSwitch()
  }

  private observeSwitch(): void {
    this.options.metrics.signal().addEventListener(
      'abort',
      () => {
        this.queue.length = 0
        this.pendingActiveSeconds = 0
        this.retryAt = 0
        this.lastActiveSampleAt = Date.now()
        this.observeSwitch()
      },
      { once: true }
    )
  }

  public flush(force = false): Promise<void> {
    const operation = this.operationTail.then(() => this.recordActiveUse(force))
    this.operationTail = operation.catch((error: unknown) => {
      Log.tag('product-analytics').warn('产品改进数据队列执行失败', error)
    })
    return operation
  }

  private async recordActiveUse(force: boolean): Promise<void> {
    const now = Date.now()
    const { metrics, tokens } = this.options
    const signal = metrics.signal()
    const elapsedSeconds = Math.floor(
      now - this.lastActiveSampleAt <= 90_000
        ? Math.max(0, (now - this.lastActiveSampleAt) / 1_000)
        : 0
    )
    this.lastActiveSampleAt = now
    if (this.options.isActivelyUsed() && elapsedSeconds >= 1) {
      await this.options.tokens.consumeOfflineActiveSeconds(elapsedSeconds)
      if (!signal.aborted && isNotNull(metrics.generation())) {
        this.pendingActiveSeconds = Math.min(
          7 * 24 * 60 * 60,
          this.pendingActiveSeconds + elapsedSeconds
        )
      }
    }
    if (signal.aborted || !isNotNull(metrics.generation()) || (!force && now < this.retryAt)) return
    if (!this.queue.length && !metrics.hasPending() && this.pendingActiveSeconds < 1) return
    try {
      if (!this.queue.length && !force && !metrics.hasPending() && !(await this.reserveUpload(now)))
        return
      this.installationId ??= (await tokens.getAnalyticsId?.()) ?? crypto.randomUUID()
      if (signal.aborted) return
      const assertEnabled = (): void => signal.throwIfAborted()
      // 重试只发送尚未确认的原事件。新汇总单独切批，避免部分成功后重复累加。
      for (let pass = 0; pass < 2; pass++) {
        if (!this.queue.length && (metrics.hasPending() || this.pendingActiveSeconds > 0))
          this.enqueue(now, this.installationId, signal)
        while (this.queue.length) {
          assertEnabled()
          await this.options.postActivity(this.queue[0]!, assertEnabled)
          assertEnabled()
          this.queue.shift()
        }
        if (!force) break
      }
      this.retryAt = 0
      this.lastAttemptAt = now
      await tokens.saveProductAnalyticsLastAttemptAt(now)
    } catch (error) {
      if (signal.aborted) return
      this.retryAt = now + 60_000
      if (now - this.lastWarningAt >= 15 * 60 * 1_000) {
        this.lastWarningAt = now
        Log.tag('cloud-account').warn(`Desktop 使用状态暂未同步：${AppError.getMessage(error)}`)
      }
    }
  }

  private enqueue(now: number, installationId: string, signal: AbortSignal): void {
    const metrics = this.options.metrics.capture()
    const activeSeconds = Math.min(this.pendingActiveSeconds, MaximumProductAnalyticsSampleSeconds)
    this.pendingActiveSeconds -= activeSeconds
    const base = {
      schemaVersion: 2,
      sessionId: this.sessionId,
      installationId,
      product: 'desktop',
      occurredAt: new Date(now).toISOString(),
      appVersion: this.options.metadata.appVersion,
      arch: this.options.metadata.arch,
      platform: this.options.metadata.platform,
    }
    const totals = {
      activeSeconds,
      conversationCount: metrics.conversationCount,
      toolCallCount: metrics.toolCallCount,
      toolSuccessCount: metrics.toolSuccessCount,
      toolFailureCount: metrics.toolFailureCount,
      inputTokens: metrics.inputTokens,
      outputTokens: metrics.outputTokens,
      peakContextWindowPercent: metrics.measurements.get('context.percent')?.maximum,
      counters: [...metrics.counters].map(([name, count]) => ({ name, count })),
      measurements: [...metrics.measurements].map(([name, measurement]) => ({
        name,
        ...measurement,
      })),
    }
    const parts: Array<{
      id: string
      offset: number
      size: number
      steps: (typeof metrics.traces)[number]['steps']
    }> = []
    let remaining = 128
    const emit = (): void => {
      this.queue.push({
        method: 'POST',
        signal,
        body: {
          ...base,
          eventId: crypto.randomUUID(),
          ...(this.queue.length ? { activeSeconds: 0 } : totals),
          segments: parts.splice(0),
        },
      })
      remaining = 128
    }
    for (const { id, steps } of metrics.traces) {
      for (let offset = 0; offset < steps.length; ) {
        const chunk = steps.slice(offset, offset + remaining)
        parts.push({ id, offset, size: steps.length, steps: chunk })
        offset += chunk.length
        remaining -= chunk.length
        if (!remaining) emit()
      }
    }
    if (parts.length || !this.queue.length) emit()
  }

  private async reserveUpload(now: number): Promise<boolean> {
    if (!this.rateLimitLoaded) {
      this.lastAttemptAt = await this.options.tokens.loadProductAnalyticsLastAttemptAt()
      this.rateLimitLoaded = true
    }
    return !(
      isNotNull(this.lastAttemptAt) && now - this.lastAttemptAt < ProductAnalyticsUploadIntervalMs
    )
  }
}
