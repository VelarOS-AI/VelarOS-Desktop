import { SharedBrowserWebviewPartition } from '@shared/browser/browserWebviewPartition'
import { BrowserWindow, type WebContents } from 'electron'

import type { BrowserBackgroundPagesApi } from '../../application/services/BrowserService'
import { tagVelarWindow } from './WindowIdentity'

/** 后台页面的窗口尺寸：按常见桌面宽度排版，模型看到的布局与界面里的一致。 */
const BackgroundPageSize = { width: 1280, height: 800 } as const

/**
 * 浏览器会话的后台页面：界面没挂着这个会话的网页、这一轮运行又要用网页时，主进程开一个不显示的窗口。
 *
 * 与界面的 webview 同一个分区（登录态共用）、同样的沙箱设置；不节流，隐藏着也照常渲染，截图和点击都能用。
 * 不进任务栏，也不算应用窗口（见 `listAppWindows`）。一个会话最多一个，关窗口就是释放；用 destroy 关，
 * 页面的 beforeunload 拦不住。
 */
export class BrowserBackgroundPages implements BrowserBackgroundPagesApi {
  private readonly windows = new Map<string, BrowserWindow>()

  public open(sessionId: string): WebContents {
    const existing = this.windows.get(sessionId)
    if (existing && !existing.isDestroyed()) return existing.webContents

    const window = new BrowserWindow({
      ...BackgroundPageSize,
      show: false,
      skipTaskbar: true,
      webPreferences: {
        partition: SharedBrowserWebviewPartition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true,
        backgroundThrottling: false,
      },
    })
    tagVelarWindow(window, 'browser-background')
    this.windows.set(sessionId, window)
    window.on('closed', () => {
      if (this.windows.get(sessionId) === window) this.windows.delete(sessionId)
    })
    return window.webContents
  }

  public close(sessionId: string): void {
    const window = this.windows.get(sessionId)
    this.windows.delete(sessionId)
    if (window && !window.isDestroyed()) window.destroy()
  }

  public closeAll(): void {
    for (const sessionId of [...this.windows.keys()]) this.close(sessionId)
  }
}
