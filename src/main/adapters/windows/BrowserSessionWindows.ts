import type { DesktopBrowserPanel } from '@velaros/ipc'
import type { BrowserWindow, WebContents } from 'electron'

import type { BrowserPageZoomOptions } from '@velaros-ai/capabilities/browser/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'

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
  placement(): Pick<SessionWindowOptions, 'x' | 'y' | 'width' | 'height' | 'minWidth' | 'minHeight'>
}

interface SessionWindow {
  window: BrowserWindow
  contents: Nullable<WebContents>
  page: Promise<Nullable<WebContents>>
  panels: Map<DesktopBrowserPanel, Promise<BrowserWindow>>
}

interface SessionWindowSlot {
  ready: Promise<SessionWindow>
  current: Nullable<SessionWindow>
}

/** 每个会话的独立窗口同时只接入一张 guest；浮层与缩放由 DOM 正常合成。 */
export class BrowserSessionWindows implements BrowserSessionPagesApi {
  private readonly sessions = new Map<string, SessionWindowSlot>()
  private readonly hiddenListeners = new Set<(sessionId: string) => void>()
  private readonly changedListeners = new Set<(sessionId: string, committedUrl?: string) => void>()
  private readonly zoomListeners = new Set<
    (sessionId: string, options: BrowserPageZoomOptions) => void
  >()

  constructor(private readonly options: BrowserSessionWindowsOptions) {}

  /** 模型先使用浏览器时也等待同一张 guest 就绪，不另建后台页面。 */
  public async ensure(sessionId: string): Promise<WebContents> {
    const contents = await (await this.ensureWindow(sessionId)).page
    if (!contents || contents.isDestroyed()) throw new AppError('CLOSED', 'Browser page is closed')
    return contents
  }

  public get(sessionId: string): Nullable<{ webContents: WebContents; visible: boolean }> {
    const current = this.sessions.get(sessionId)?.current
    const contents = current?.contents
    if (!current || current.window.isDestroyed() || !contents || contents.isDestroyed()) return null
    return {
      webContents: contents,
      visible: current.window.isVisible() && !current.window.isMinimized(),
    }
  }

  public async show(sessionId: string, signal?: AbortSignal): Promise<void> {
    const { window } = await this.ensureWindow(sessionId)
    signal?.throwIfAborted()
    showWindow(window)
  }

  public async toggle(sessionId: string): Promise<boolean> {
    const { window } = await this.ensureWindow(sessionId)
    if (window.isVisible() && !window.isMinimized()) {
      window.hide()
      return false
    }
    showWindow(window)
    return true
  }

  /** 面板沿用原独立窗口尺寸；重复点击只唤起原窗口。 */
  public async showPanel(sessionId: string, panel: DesktopBrowserPanel): Promise<void> {
    const current = await this.ensureWindow(sessionId)
    let pending = current.panels.get(panel)
    if (!pending) {
      const opening = Promise.resolve().then(() =>
        this.options.createWindow({
          width: 920,
          height: 640,
          minWidth: 560,
          minHeight: 400,
          title: 'VelarOS',
          showWhenReady: true,
          rendererRoute: `/browser?${new URLSearchParams({ sessionId, panel })}`,
          onCreated: (window) => tagVelarWindow(window, 'browser'),
          onClosed: () => {
            if (current.panels.get(panel) === opening) current.panels.delete(panel)
          },
        })
      )
      current.panels.set(panel, opening)
      pending = opening
    }
    try {
      const window = await pending
      showWindow(window)
    } catch (error) {
      if (current.panels.get(panel) === pending) current.panels.delete(panel)
      throw error
    }
  }

  public async close(sessionId: string): Promise<void> {
    const slot = this.sessions.get(sessionId)
    if (!slot) return
    this.sessions.delete(sessionId)
    const { window, panels } = await slot.ready
    const results = await Promise.allSettled(panels.values())
    for (const result of results)
      if (result.status === 'fulfilled' && !result.value.isDestroyed()) result.value.destroy()
    if (!window.isDestroyed()) window.destroy()
  }

  public async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.close(sessionId)))
  }

  public onHidden(listener: (sessionId: string) => void): () => void {
    this.hiddenListeners.add(listener)
    return () => this.hiddenListeners.delete(listener)
  }

  public onChanged(listener: (sessionId: string, committedUrl?: string) => void): () => void {
    this.changedListeners.add(listener)
    return () => this.changedListeners.delete(listener)
  }

  public onZoomRequested(
    listener: (sessionId: string, options: BrowserPageZoomOptions) => void
  ): () => void {
    this.zoomListeners.add(listener)
    return () => this.zoomListeners.delete(listener)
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
    let page = Promise.withResolvers<Nullable<WebContents>>()
    try {
      await this.options.createWindow({
        ...this.options.placement(),
        title: 'VelarOS',
        titleBarStyle: 'default',
        showWhenReady: false,
        webPreferences: { webviewTag: true, backgroundThrottling: false },
        rendererRoute: `/browser?${new URLSearchParams({ sessionId })}`,
        onCreated: (window) => {
          tagVelarWindow(window, 'browser')
          const current: SessionWindow = {
            window,
            contents: null,
            page: page.promise,
            panels: new Map(),
          }
          slot.current = current
          let attaching = false
          window.webContents.on('will-attach-webview', (event, preferences, params) => {
            if (
              attaching ||
              (current.contents && !current.contents.isDestroyed()) ||
              params.src !== 'about:blank' ||
              params.partition !== SharedBrowserPartition
            ) {
              event.preventDefault()
              return
            }
            attaching = true
            delete preferences.preload
            preferences.nodeIntegration = false
            preferences.contextIsolation = true
            preferences.sandbox = true
            preferences.backgroundThrottling = false
          })
          window.webContents.on('did-attach-webview', (_event, contents) => {
            attaching = false
            current.contents = contents
            this.observeZoom(sessionId, contents)
            // 运行时先处理同一次原生事件，再读取状态；不复制导航或加载状态。
            const changed = (committedUrl?: string): void => {
              queueMicrotask(() => {
                for (const listener of this.changedListeners) listener(sessionId, committedUrl)
              })
            }
            contents.on('did-start-loading', () => changed())
            contents.on('did-stop-loading', () => changed())
            contents.on('did-fail-load', () => changed())
            contents.on('page-title-updated', () => changed())
            contents.on('did-navigate', (_event, url) => changed(url))
            contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
              if (isMainFrame) changed(url)
            })
            contents.once('destroyed', () => {
              if (window.isDestroyed()) return
              current.contents = null
              page = Promise.withResolvers<Nullable<WebContents>>()
              current.page = page.promise
              changed()
            })
            page.resolve(contents)
            changed()
          })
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
          page.resolve(null)
        },
      })
      return slot.current!
    } catch (error) {
      if (this.sessions.get(sessionId) === slot) this.sessions.delete(sessionId)
      page.resolve(null)
      throw error
    }
  }

  private observeZoom(sessionId: string, contents: WebContents): void {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
      const action =
        input.key === '+' || input.key === '=' || input.code === 'NumpadAdd'
          ? 'in'
          : input.key === '-' || input.code === 'NumpadSubtract'
            ? 'out'
            : input.key === '0' || input.code === 'Numpad0'
              ? 'reset'
              : null
      if (!action) return
      event.preventDefault()
      for (const listener of this.zoomListeners) listener(sessionId, { action })
    })
  }
}

function showWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
