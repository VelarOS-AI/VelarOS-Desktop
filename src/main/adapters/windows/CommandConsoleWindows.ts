import type { BrowserWindow } from 'electron'

/** 命令台子窗按发起窗口归属，父窗口关闭时撤销登记。 */
export class CommandConsoleWindows {
  private readonly windows = new Map<number, BrowserWindow>()

  public register(ownerId: number, window: BrowserWindow): void {
    this.windows.set(ownerId, window)
    window.once('closed', () => {
      if (this.windows.get(ownerId) === window) this.windows.delete(ownerId)
    })
  }

  public releaseOwner(ownerId: number): void {
    this.windows.delete(ownerId)
  }

  public focus(ownerId: number): boolean {
    const window = this.windows.get(ownerId)
    if (!window || window.isDestroyed()) {
      this.windows.delete(ownerId)
      return false
    }
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    return true
  }
}
