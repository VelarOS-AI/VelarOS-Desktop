import { isNotNull, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  DesktopDeviceIdHeader,
  FirstProductAnalyticsReportSeconds,
  MaximumProductAnalyticsSampleSeconds,
  ProductAnalyticsUploadIntervalMs,
} from '../../domain/rules/AccountSession'
import type { DesktopProductAnalyticsMetadata } from '../../domain/types/AccountTypes'
import type { JsonRequestOptions } from '../../infrastructure/HttpClient'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'

interface ProductAnalyticsUploaderOptions {
  tokens: {
    getDeviceId(): Promise<string>
    consumeOfflineActiveSeconds?(seconds: number): Promise<void>
    loadProductAnalyticsLastAttemptAt?(): Promise<Nullable<number>>
    saveProductAnalyticsLastAttemptAt?(timestamp: number): Promise<void>
  }
  metrics: ProductAnalyticsMetricsApi
  metadata: DesktopProductAnalyticsMetadata
  isActivelyUsed(): boolean
  isEnabled(): boolean
  isReady(): boolean
  onNoticeRequired(): void
  accessToken(): Nullable<string>
  postConsent(
    headers: Record<string, string>,
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<void>
  postActivity(request: Omit<JsonRequestOptions, 'url'>, assertConsent: () => void): Promise<void>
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
  private retryBatch?: Omit<JsonRequestOptions, 'url'>
  private retryAt = 0
  private consentGeneration = 0

  constructor(private readonly options: ProductAnalyticsUploaderOptions) {}

  public flush(force = false): Promise<void> {
    const operation = this.operationTail.then(() => this.recordActiveUse(force))
    this.operationTail = operation.catch((error: unknown) => {
      Log.tag('product-analytics').warn('产品改进数据队列执行失败', error)
    })
    return operation
  }

  public async recordConsent(
    decision: 'allowed' | 'declined',
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted()
    const installationId = await this.options.tokens.getDeviceId()
    signal?.throwIfAborted()
    await this.options.postConsent(
      this.headers(installationId),
      {
        eventId: crypto.randomUUID(),
        installationId,
        product: 'desktop',
        decision,
        noticeVersion: 1,
        occurredAt: new Date().toISOString(),
      },
      signal
    )
  }

  private async recordActiveUse(force: boolean): Promise<void> {
    const now = Date.now()
    const generation = this.options.metrics.revision()
    if (generation !== this.consentGeneration) {
      this.retryBatch = undefined
      this.pendingActiveSeconds = 0
      this.consentGeneration = generation
    }
    const elapsedSeconds = Math.floor(
      now - this.lastActiveSampleAt <= 90_000
        ? Math.max(0, (now - this.lastActiveSampleAt) / 1_000)
        : 0
    )
    this.lastActiveSampleAt = now
    if (this.options.isActivelyUsed() && elapsedSeconds >= 1) {
      await this.options.tokens.consumeOfflineActiveSeconds?.(elapsedSeconds)
      if (this.options.isEnabled()) {
        this.pendingActiveSeconds = Math.min(
          7 * 24 * 60 * 60,
          this.pendingActiveSeconds + elapsedSeconds
        )
      }
    }
    if (!this.options.isEnabled()) {
      this.pendingActiveSeconds = 0
      this.retryBatch = undefined
      this.options.metrics.discardPending()
      return
    }
    if (!this.options.isReady()) {
      if (this.pendingActiveSeconds >= FirstProductAnalyticsReportSeconds)
        this.options.onNoticeRequired()
      return
    }
    if (this.pendingActiveSeconds < 1 && !this.retryBatch && !this.options.metrics.hasPending())
      return
    try {
      if (now < this.retryAt) return
      if (!this.retryBatch && !force && !(await this.reserveUpload(now))) return
      const installationId = await this.options.tokens.getDeviceId()
      if (
        !this.options.isEnabled() ||
        !this.options.isReady() ||
        this.options.metrics.revision() !== generation
      )
        return
      if (!this.retryBatch) {
        const activeSeconds = Math.min(
          this.pendingActiveSeconds,
          MaximumProductAnalyticsSampleSeconds
        )
        const metrics = this.options.metrics.capture()
        const request: Omit<JsonRequestOptions, 'url'> = {
          method: 'POST',
          headers: this.headers(installationId),
          body: {
            eventId: crypto.randomUUID(),
            sessionId: this.sessionId,
            installationId,
            product: 'desktop',
            occurredAt: new Date(now).toISOString(),
            activeSeconds,
            appVersion: this.options.metadata.appVersion,
            platform: this.options.metadata.platform,
            arch: this.options.metadata.arch,
            ...(this.options.accessToken()
              ? {
                  conversationCount: metrics.conversationCount,
                  toolCallCount: metrics.toolCallCount,
                  toolSuccessCount: metrics.toolSuccessCount,
                  toolFailureCount: metrics.toolFailureCount,
                  inputTokens: metrics.inputTokens,
                  outputTokens: metrics.outputTokens,
                  models: [...metrics.models.values()].slice(0, 32),
                  counters: [...metrics.counters].map(([name, count]) => ({ name, count })),
                  measurements: [...metrics.measurements].map(([name, metric]) => ({
                    name,
                    ...metric,
                  })),
                }
              : {}),
          },
        }
        this.pendingActiveSeconds -= activeSeconds
        this.retryBatch = request
      }
      const batch = this.retryBatch
      // 重试保留完整事件与发生时间；刷新认证头不改变幂等身份。
      await this.options.postActivity({ ...batch, headers: this.headers(installationId) }, () => {
        if (
          !this.options.isEnabled() ||
          !this.options.isReady() ||
          this.options.metrics.revision() !== generation
        )
          throw new DOMException('Product analytics consent changed.', 'AbortError')
      })
      this.retryBatch = undefined
      this.lastAttemptAt = now
      await this.options.tokens.saveProductAnalyticsLastAttemptAt?.(now)
    } catch (error) {
      this.retryAt = now + 60_000
      if (!this.options.isEnabled() || !this.options.isReady()) return
      if (now - this.lastWarningAt >= 15 * 60 * 1_000) {
        this.lastWarningAt = now
        Log.tag('cloud-account').warn(`Desktop 使用状态暂未同步：${AppError.getMessage(error)}`)
      }
    }
  }

  private headers(installationId: string): Record<string, string> {
    const headers: Record<string, string> = { [DesktopDeviceIdHeader]: installationId }
    const accessToken = this.options.accessToken()
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    return headers
  }

  private async reserveUpload(now: number): Promise<boolean> {
    if (!this.rateLimitLoaded) {
      this.lastAttemptAt = toNullable(
        await this.options.tokens.loadProductAnalyticsLastAttemptAt?.()
      )
      this.rateLimitLoaded = true
    }
    return !(
      isNotNull(this.lastAttemptAt) && now - this.lastAttemptAt < ProductAnalyticsUploadIntervalMs
    )
  }
}
