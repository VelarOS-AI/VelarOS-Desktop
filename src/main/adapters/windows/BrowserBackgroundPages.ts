import { app, BrowserWindow, type WebContents } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { SharedBrowserWebviewPartition } from '@shared/browser/browserWebviewPartition'

import type {
  BackgroundPageListener,
  BrowserBackgroundPagesApi,
} from '../../application/services/BrowserService'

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
  private readonly log = Log.tag('BrowserBackgroundPages')
  private readonly windows = new Map<string, BrowserWindow>()
  private readonly listeners = new Set<BackgroundPageListener>()

  public open(sessionId: string): WebContents {
    const existing = this.windows.get(sessionId)
    if (existing && !existing.isDestroyed()) return existing.webContents

    const window = new BrowserWindow({
      ...BackgroundPageSize,
      show: false,
      skipTaskbar: true,
      webPreferences: {
        partition: SharedBrowserWebviewPartition,
        devTools: !app.isPackaged,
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
      // 这个会话已经换上了新开的页面就不算关
      if (!this.windows.has(sessionId)) this.notify(sessionId, false)
    })
    this.notify(sessionId, true)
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

  public onChanged(listener: BackgroundPageListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 逐个通知；一个监听者出错不影响别的，也不影响页面本身。 */
  private notify(sessionId: string, open: boolean): void {
    for (const listener of this.listeners) {
      try {
        listener(sessionId, open)
      } catch (error) {
        this.log.warn('后台页面开关通知失败', {
          sessionId,
          open,
          error: AppError.getMessage(error),
        })
      }
    }
  }
}
