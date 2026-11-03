import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

/** 宿主窗口身份与销毁通知。 */
export interface HookRenderer {
  readonly id: number
  isDestroyed(): boolean
  once(event: 'destroyed', listener: () => void): unknown
  removeListener(event: 'destroyed', listener: () => void): unknown
}

/** 窗口握手与往返探测；注销清空代次，应用关闭永久结束等待。 */
export interface HookBridgeApi {
  readonly isClosed: boolean
  markReady(renderer: HookRenderer): void
  waitFor(renderer: HookRenderer, timeoutMs: number): Promise<boolean>
  waitForPong(renderer: HookRenderer, nonce: string, timeoutMs: number): Promise<boolean>
  resolvePong(senderId: number, nonce: string): void
  forget(senderId: number): void
  reset(): void
  close(): void
}

interface BridgeWaiter {
  renderer: HookRenderer
  settle(alive: boolean): void
}

export class HookBridge implements HookBridgeApi {
  private readonly timers = new TimerScope({ name: 'HookBridge' })
  private readonly ready = new Map<number, { renderer: HookRenderer; release(): void }>()
  private readonly waiters = new Set<BridgeWaiter>()
  private readonly pings = new Map<string, BridgeWaiter>()
  private closed = false

  public get isClosed(): boolean {
    return this.closed
  }

  public markReady(renderer: HookRenderer): void {
    if (this.closed) throw new AppError('UNAVAILABLE', 'Hook bridge is closed.')
    if (renderer.isDestroyed()) return
    const current = this.ready.get(renderer.id)
    if (current?.renderer !== renderer) {
      current?.release()
      const destroyed = (): void => this.forget(renderer.id)
      renderer.once('destroyed', destroyed)
      this.ready.set(renderer.id, {
        renderer,
        release: () => renderer.removeListener('destroyed', destroyed),
      })
    }
    for (const waiter of [...this.waiters]) {
      if (waiter.renderer === renderer) waiter.settle(true)
    }
  }

  public waitFor(renderer: HookRenderer, timeoutMs: number): Promise<boolean> {
    if (this.closed || renderer.isDestroyed()) return Promise.resolve(false)
    if (this.ready.get(renderer.id)?.renderer === renderer) return Promise.resolve(true)
    return this.wait(renderer, timeoutMs, (waiter) => {
      this.waiters.add(waiter)
      return () => this.waiters.delete(waiter)
    })
  }

  public waitForPong(renderer: HookRenderer, nonce: string, timeoutMs: number): Promise<boolean> {
    if (this.closed || renderer.isDestroyed()) return Promise.resolve(false)
    if (this.pings.has(nonce)) throw new AppError('CONFLICT', 'Hook ping nonce is already pending.')
    return this.wait(renderer, timeoutMs, (waiter) => {
      this.pings.set(nonce, waiter)
      return () => this.pings.delete(nonce)
    })
  }

  public resolvePong(senderId: number, nonce: string): void {
    const waiter = this.pings.get(nonce)
    if (waiter?.renderer.id === senderId && !waiter.renderer.isDestroyed()) waiter.settle(true)
  }

  public forget(senderId: number): void {
    this.ready.get(senderId)?.release()
    this.ready.delete(senderId)
    for (const waiter of [...this.waiters, ...this.pings.values()]) {
      if (waiter.renderer.id === senderId) waiter.settle(false)
    }
  }

  public reset(): void {
    for (const item of this.ready.values()) item.release()
    this.ready.clear()
    for (const waiter of [...this.waiters, ...this.pings.values()]) waiter.settle(false)
  }

  public close(): void {
    if (this.closed) return
    this.closed = true
    this.reset()
    this.timers.dispose()
  }

  private wait(
    renderer: HookRenderer,
    timeoutMs: number,
    register: (waiter: BridgeWaiter) => () => void
  ): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false
      const settle = (alive: boolean): void => {
        if (settled) return
        settled = true
        lease.cancel()
        release()
        renderer.removeListener('destroyed', destroyed)
        resolve(alive)
      }
      const destroyed = (): void => settle(false)
      const lease = this.timers.after(timeoutMs, () => settle(false), {
        label: 'hooks.bridge.wait',
      })
      const release = register({ renderer, settle })
      renderer.once('destroyed', destroyed)
    })
  }
}
