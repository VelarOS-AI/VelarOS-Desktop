import type { WebContents } from 'electron'

/**
 * Hook 桥就绪注册表。
 *
 * renderer 在 `onHookSendTask` 订阅挂上后上报 Chat_HookBridgeReady；主进程向某个窗口
 * 投递 hook 任务事件前先 waitFor，避免新开的 Workbench 窗口在水合完成前丢事件
 * （事件是 fire-and-forget，丢了不会重试）。
 */
class VelarHookBridgeReadyRegistry {
  private readonly readyWebContentsIds = new Set<number>()
  private readonly waitersByWebContentsId = new Map<number, Set<() => void>>()

  public markReady(webContentsId: number): void {
    this.readyWebContentsIds.add(webContentsId)
    const waiters = this.waitersByWebContentsId.get(webContentsId)
    if (!waiters) return

    this.waitersByWebContentsId.delete(webContentsId)
    for (const resolve of waiters) resolve()
  }

  /** 等待目标 webContents 的 hook 桥就绪；销毁或超时返回 false。 */
  public async waitFor(webContents: WebContents, timeoutMs: number): Promise<boolean> {
    if (webContents.isDestroyed()) return false
    if (this.readyWebContentsIds.has(webContents.id)) return true

    return new Promise<boolean>((resolve) => {
      const waiters = this.waitersByWebContentsId.get(webContents.id) ?? new Set()
      this.waitersByWebContentsId.set(webContents.id, waiters)

      const settle = (ready: boolean): void => {
        clearTimeout(timer)
        waiters.delete(onReady)
        webContents.removeListener('destroyed', onDestroyed)
        resolve(ready)
      }
      const onReady = (): void => settle(true)
      const onDestroyed = (): void => settle(false)
      const timer = setTimeout(() => settle(false), timeoutMs)

      waiters.add(onReady)
      webContents.once('destroyed', onDestroyed)
    })
  }

  /** 窗口销毁后清理 ready 位，避免 webContentsId 复用带来的假就绪。 */
  public forget(webContentsId: number): void {
    this.readyWebContentsIds.delete(webContentsId)
    this.waitersByWebContentsId.delete(webContentsId)
  }
}

export const velarHookBridgeReady = new VelarHookBridgeReadyRegistry()
