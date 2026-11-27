import { Log } from '@velaros-ai/velaros/core'
import type {
  ModelDriver,
  ModelInputEstimate,
  ModelTurnDelta,
  ModelTurnRequest,
} from '@velaros-ai/velaros/model'
import { modelRequestDispatcher } from '@velaros-ai/velaros/model'

import type { ConversationContextCapacity } from '../../domain/rules/ConversationContextCapacity'

import type { ConversationModelQueue } from './ConversationModelQueue'

interface ConversationModelFallback {
  resolve(signal: AbortSignal): Promise<ModelDriver>
  onSuccess(): void
}

const log = Log.tag('ConversationModelDriver')

/** Desktop 的容量试探策略；请求编码和超限后的上下文重组由 Platform 负责。 */
export class ConversationModelDriver implements ModelDriver {
  public readonly dispatchAware = true
  public readonly nativeTools: boolean

  public constructor(
    private driver: ModelDriver,
    public readonly limits: ConversationContextCapacity,
    private readonly queue?: ConversationModelQueue,
    private fallback?: ConversationModelFallback
  ) {
    this.nativeTools = Boolean(driver.nativeTools)
  }

  public get id(): string {
    return this.driver.id
  }

  public estimate(request: ModelTurnRequest): Promise<ModelInputEstimate> {
    return this.driver.estimate(request)
  }

  public async *stream(
    request: ModelTurnRequest,
    signal: AbortSignal,
    beforeDispatch?: () => Promise<void>
  ): AsyncIterable<ModelTurnDelta> {
    const release = await this.queue?.acquire(signal)
    let registration: Promise<void> | undefined
    const register = (): Promise<void> => (registration ??= Promise.resolve().then(beforeDispatch))
    try {
      const driver = this.driver
      const fallback = this.fallback
      const estimate = await driver.estimate(request)
      let hasResponse = false
      let refusal: Extract<ModelTurnDelta, { type: 'error' }> | undefined
      for await (const delta of this.streamModel(driver, request, signal, register, estimate)) {
        if (
          !hasResponse &&
          fallback &&
          this.fallback === fallback &&
          delta.type === 'error' &&
          delta.code === 'provider' &&
          delta.httpStatus === 403
        ) {
          this.fallback = undefined
          refusal = delta
          break
        }
        hasResponse = true
        yield delta
      }
      if (!refusal || !fallback) return

      let alternate: ModelDriver
      let alternateEstimate: ModelInputEstimate
      try {
        signal.throwIfAborted()
        alternate = await fallback.resolve(signal)
        alternateEstimate = await alternate.estimate(request)
      } catch (error) {
        signal.throwIfAborted()
        log.caught('网关备用协议准备失败', error)
        yield refusal
        return
      }
      if (alternateEstimate.tokens > this.limits.inputTokens) {
        yield refusal
        return
      }
      for await (const delta of this.streamModel(
        alternate,
        request,
        signal,
        register,
        alternateEstimate
      )) {
        if (delta.type === 'finish') {
          this.driver = alternate
          try {
            fallback.onSuccess()
          } catch (error) {
            log.caught('无法保存已成功使用的网关协议', error)
          }
        }
        yield delta
      }
    } finally {
      release?.()
    }
  }

  private async *streamModel(
    driver: ModelDriver,
    request: ModelTurnRequest,
    signal: AbortSignal,
    beforeDispatch: () => Promise<void>,
    estimate: ModelInputEstimate
  ): AsyncIterable<ModelTurnDelta> {
    // 超限会让底层估算器清空校准，提前保留这次请求实际使用的估算。
    signal.throwIfAborted()
    for await (const delta of modelRequestDispatcher.stream(
      driver,
      request,
      signal,
      beforeDispatch
    )) {
      // 取消阻止后续内容进入任务，已收到的供应商用量仍交回原请求账本。
      if (delta.type !== 'usage') signal.throwIfAborted()
      if (delta.type === 'error' && this.limits.reject(delta, estimate.tokens))
        // 带明确输入上限的超长提示也进入同一恢复路径，不按瞬时服务故障重放原请求。
        yield { type: 'error', code: 'context-limit', message: delta.message }
      else yield delta
    }
  }
}
