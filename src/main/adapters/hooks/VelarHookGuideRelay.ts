/**
 * 动态引导气泡的应答中继：guide_op show 登记气泡，renderer 把用户应答
 * （点选/输入/继续/关闭）经 Onboarding_GuideResult IPC 投回来，
 * guide_op wait_result 长轮询在这里挂起等待。
 *
 * 语义约定：
 * - 同一时刻只有一个活跃气泡（新 show 顶掉旧的，旧 waiter 以 superseded 收尾）；
 * - 应答只消费一次；wait_result 在应答已先到时立即返回（结果缓存到下一次 show）。
 */
import type { VelarHookGuideBubbleResult } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

const DefaultWaitTimeoutMs = 110_000
const MaxWaitTimeoutMs = 300_000
const MinWaitTimeoutMs = 1_000

interface PendingWaiter {
  bubbleId: string
  resolve: (result: Nullable<VelarHookGuideBubbleResult>) => void
}

/** 单活跃引导气泡；每条应答最多消费一次，生命周期由应用持有。 */
export interface VelarHookGuideRelayApi {
  readonly currentBubbleId: Nullable<string>
  register(bubbleId: string): void
  clear(): void
  submitResult(result: VelarHookGuideBubbleResult): boolean
  waitForResult(
    bubbleId: Nullable<string>,
    timeoutMs: LooseOptional<number>
  ): Promise<Nullable<VelarHookGuideBubbleResult>>
  dispose(): void
}

export class VelarHookGuideRelay implements VelarHookGuideRelayApi {
  private closed = false
  private received = false
  private readonly timers = new TimerScope({ name: 'VelarHookGuideRelay' })
  private activeBubbleId: Nullable<string> = null
  private bufferedResult: Nullable<VelarHookGuideBubbleResult> = null
  private waiter: Nullable<PendingWaiter> = null

  /** show 时登记新气泡；旧 waiter 立刻以 null（superseded）返回，旧缓存作废。 */
  public register(bubbleId: string): void {
    this.assertOpen()
    this.received = false
    this.settleWaiter(null)
    this.activeBubbleId = bubbleId
    this.bufferedResult = null
  }

  /** hide/引导结束时清场。 */
  public clear(): void {
    this.settleWaiter(null)
    this.activeBubbleId = null
    this.bufferedResult = null
    this.received = false
  }

  public get currentBubbleId(): Nullable<string> {
    return this.activeBubbleId
  }

  /** renderer 投递用户应答；非活跃气泡的迟到应答直接丢弃。 */
  public submitResult(result: VelarHookGuideBubbleResult): boolean {
    if (this.closed || this.received || result.bubbleId !== this.activeBubbleId) return false
    this.received = true

    if (this.waiter?.bubbleId === result.bubbleId) {
      this.settleWaiter(result)
      return true
    }

    this.bufferedResult = result
    return true
  }

  /** 长轮询等待目标气泡的应答；超时返回 null（调用方自行决定重试/放弃）。 */
  public async waitForResult(
    bubbleId: Nullable<string>,
    timeoutMs: LooseOptional<number>
  ): Promise<Nullable<VelarHookGuideBubbleResult>> {
    this.assertOpen()
    const targetBubbleId = bubbleId ?? this.activeBubbleId
    if (!targetBubbleId) {
      throw new AppError('VALIDATION', 'No active guide bubble to wait for.')
    }

    if (this.bufferedResult?.bubbleId === targetBubbleId) {
      const buffered = this.bufferedResult
      this.bufferedResult = null
      return buffered
    }

    if (targetBubbleId !== this.activeBubbleId || this.received) return null

    // 单 waiter 语义：新的 wait 顶掉旧的（旧的以 null 返回）。
    this.settleWaiter(null)

    const clampedTimeout = Math.min(
      Math.max(timeoutMs ?? DefaultWaitTimeoutMs, MinWaitTimeoutMs),
      MaxWaitTimeoutMs
    )

    return new Promise<Nullable<VelarHookGuideBubbleResult>>((resolve) => {
      const lease = this.timers.after(
        clampedTimeout,
        () => {
          if (this.waiter?.resolve === settle) this.waiter = null
          resolve(null)
        },
        { label: 'guideRelay.waitTimeout' }
      )
      const settle = (result: Nullable<VelarHookGuideBubbleResult>): void => {
        lease.dispose()
        resolve(result)
      }
      this.waiter = { bubbleId: targetBubbleId, resolve: settle }
    })
  }

  public dispose(): void {
    if (this.closed) return
    this.closed = true
    this.clear()
    this.timers.dispose()
  }

  private assertOpen(): void {
    if (this.closed) throw new AppError('UNAVAILABLE', 'Hook guide relay is closed.')
  }

  private settleWaiter(result: Nullable<VelarHookGuideBubbleResult>): void {
    const waiter = this.waiter
    this.waiter = null
    waiter?.resolve(result)
  }
}
