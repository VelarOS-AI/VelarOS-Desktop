import { BrowserSessionToolbarHeight } from '@velaros/ipc'
import { type BrowserWindow, type WebContents, WebContentsView } from 'electron'

import { SharedBrowserPartition } from '@shared/browser/browserPartition'

import type { BrowserSessionPagesApi } from '../../application/services/BrowserService'

import { tagVelarWindow } from './WindowIdentity'

interface SessionWindowOptions extends Electron.BrowserWindowConstructorOptions {
  rendererRoute: string
  showWhenReady: boolean
  onCreated(window: BrowserWindow): void
  onClosed(window: BrowserWindow): void
}

interface BrowserSessionWindowsOptions {
  createWindow(options: SessionWindowOptions): Promise<BrowserWindow>
  isShuttingDown(): boolean
}

interface SessionWindow {
  window: BrowserWindow
  view: WebContentsView
}

interface SessionWindowSlot {
  ready: Promise<SessionWindow>
  current: Nullable<SessionWindow>
}

/** 每个产品会话持有同一张原生网页；窗口关闭只隐藏，资源释放由会话生命周期决定。 */
export class BrowserSessionWindows implements BrowserSessionPagesApi {
  private readonly sessions = new Map<string, SessionWindowSlot>()
  private readonly hiddenListeners = new Set<(sessionId: string) => void>()

  constructor(private readonly options: BrowserSessionWindowsOptions) {}

  public async ensure(sessionId: string): Promise<WebContents> {
    return (await this.ensureWindow(sessionId)).view.webContents
  }

  public get(sessionId: string): Nullable<{ webContents: WebContents; visible: boolean }> {
    const current = this.sessions.get(sessionId)?.current
    if (!current || current.window.isDestroyed() || current.view.webContents.isDestroyed())
      return null
    return {
      webContents: current.view.webContents,
      visible: current.window.isVisible() && !current.window.isMinimized(),
    }
  }

  public async show(sessionId: string): Promise<void> {
    const { window } = await this.ensureWindow(sessionId)
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  public async close(sessionId: string): Promise<void> {
    const slot = this.sessions.get(sessionId)
    if (!slot) return
    this.sessions.delete(sessionId)
    const { window } = await slot.ready
    if (!window.isDestroyed()) window.destroy()
  }

  public async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.close(sessionId)))
  }

  public setCaptureFrozen(sessionId: string, frozen: boolean): void {
    const current = this.sessions.get(sessionId)?.current
    if (current && !current.view.webContents.isDestroyed()) current.view.setVisible(!frozen)
  }

  public onHidden(listener: (sessionId: string) => void): () => void {
    this.hiddenListeners.add(listener)
    return () => this.hiddenListeners.delete(listener)
  }

  private ensureWindow(sessionId: string): Promise<SessionWindow> {
    const existing = this.sessions.get(sessionId)
    if (existing) return existing.ready
    const slot: SessionWindowSlot = {
      current: null,
      ready: Promise.resolve().then(() => this.create(sessionId, slot)),
    }
    this.sessions.set(sessionId, slot)
    return slot.ready
  }

  private async create(sessionId: string, slot: SessionWindowSlot): Promise<SessionWindow> {
    const view = new WebContentsView({
      webPreferences: {
        partition: SharedBrowserPartition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    })
    try {
      const window = await this.options.createWindow({
        width: 1280,
        height: 860,
        minWidth: 560,
        minHeight: 360,
        title: 'VelarOS',
        titleBarStyle: 'default',
        showWhenReady: false,
        rendererRoute: `/browser?${new URLSearchParams({ sessionId })}`,
        onCreated: (window) => {
          tagVelarWindow(window, 'browser')
          slot.current = { window, view }
          window.contentView.addChildView(view)
          const layout = (): void => {
            const [width, height] = window.getContentSize()
            view.setBounds({
              x: 0,
              y: BrowserSessionToolbarHeight,
              width,
              height: Math.max(0, height - BrowserSessionToolbarHeight),
            })
          }
          layout()
          window.on('resize', layout)
          window.on('close', (event) => {
            if (this.options.isShuttingDown()) return
            event.preventDefault()
            window.hide()
          })
          window.on('hide', () => {
            for (const listener of this.hiddenListeners) listener(sessionId)
          })
        },
        onClosed: () => {
          if (this.sessions.get(sessionId) === slot) this.sessions.delete(sessionId)
          slot.current = null
          if (!view.webContents.isDestroyed()) view.webContents.close()
        },
      })
      return { window, view }
    } catch (error) {
      if (this.sessions.get(sessionId) === slot) this.sessions.delete(sessionId)
      if (!view.webContents.isDestroyed()) view.webContents.close()
      throw error
    }
  }
}
