import type { WebContents } from 'electron'

/**
 * Hook 桥就绪注册表。
 *
 * renderer 在 `onHookSendTask` 订阅挂上后上报 Chat_HookBridgeReady；主进程向某个窗口
 * 投递 hook 任务事件前先 waitFor，避免新开的 Workbench 窗口在水合完成前丢事件
 * （事件是 fire-and-forget，丢了不会重试）。
 */
export class VelarHookBridgeReadyRegistry {
  private readonly readyWebContentsIds = new Set<number>()
  private readonly waitersByWebContentsId = new Map<number, Set<(ready: boolean) => void>>()

  public markReady(webContentsId: number): void {
    this.readyWebContentsIds.add(webContentsId)
    const waiters = this.waitersByWebContentsId.get(webContentsId)
    if (!waiters) return

    this.waitersByWebContentsId.delete(webContentsId)
    for (const resolve of waiters) resolve(true)
  }

  /** 等待目标 webContents 的 hook 桥就绪；销毁或超时返回 false。 */
  public async waitFor(webContents: WebContents, timeoutMs: number): Promise<boolean> {
    if (webContents.isDestroyed()) return false
    if (this.readyWebContentsIds.has(webContents.id)) return true

    return new Promise<boolean>((resolve) => {
      const waiters = this.waitersByWebContentsId.get(webContents.id) ?? new Set()
      this.waitersByWebContentsId.set(webContents.id, waiters)

      let settled = false
      const settle = (ready: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        waiters.delete(onReady)
        webContents.removeListener('destroyed', onDestroyed)
        resolve(ready)
      }
      const onReady = (ready: boolean): void => settle(ready)
      const onDestroyed = (): void => settle(false)
      const timer = setTimeout(() => settle(false), timeoutMs)

      waiters.add(onReady)
      webContents.once('destroyed', onDestroyed)
    })
  }

  /** 窗口销毁后清理 ready 位，避免 webContentsId 复用带来的假就绪。 */
  public forget(webContentsId: number): void {
    this.readyWebContentsIds.delete(webContentsId)
    const waiters = this.waitersByWebContentsId.get(webContentsId)
    this.waitersByWebContentsId.delete(webContentsId)
    for (const resolve of waiters ?? []) resolve(false)
  }

  /** 登录失效时清掉旧 renderer 的就绪代次，重登录必须重新挂载 Hook listener 后再上报。 */
  public reset(): void {
    this.readyWebContentsIds.clear()
    const waiters = [...this.waitersByWebContentsId.values()].flatMap((entries) => [...entries])
    this.waitersByWebContentsId.clear()
    for (const resolve of waiters) resolve(false)
  }
}

export const velarHookBridgeReady = new VelarHookBridgeReadyRegistry()

/**
 * Hook 桥活性 ping/pong 注册表。
 *
 * ready 是一次性锁存：renderer 订阅挂上后上报，HMR/整页重载把监听杀掉时不清位，
 * 会留下「假就绪」。bridge_ping 走真实往返——主进程发 Chat_HookBridgePing(nonce)，
 * renderer 桥收到后回 Chat_HookBridgePong(nonce)，等到 pong 才算活。
 */
export class VelarHookBridgePingRegistry {
  private readonly waitersByNonce = new Map<string, (alive: boolean) => void>()

  /** 登记 nonce 并等待 pong；超时返回 false。 */
  public async waitForPong(nonce: string, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.waitersByNonce.delete(nonce)
        resolve(false)
      }, timeoutMs)
      this.waitersByNonce.set(nonce, (alive) => {
        clearTimeout(timer)
        this.waitersByNonce.delete(nonce)
        resolve(alive)
      })
    })
  }

  /** renderer 回报 pong。未知 nonce（已超时/重复回报）静默忽略。 */
  public resolvePong(nonce: string): void {
    this.waitersByNonce.get(nonce)?.(true)
  }
}

export const velarHookBridgePing = new VelarHookBridgePingRegistry()
