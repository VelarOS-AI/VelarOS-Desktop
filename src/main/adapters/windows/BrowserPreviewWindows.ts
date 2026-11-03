import {
  type AppBrowserPreviewWindowIdentity,
  type AppBrowserPreviewWindowRequest,
  resolveBrowserRuntimeSessionId,
} from '@velaros/ipc'
import { type BrowserWindow, screen } from 'electron'

import { isNonBlankString, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { optionalWhen } from '@velaros-ai/velaros/core/utils/optionalWhen'

import {
  BrowserPreviewWindowMinimumSize,
  computeBrowserPreviewWindowBounds,
} from '../../domain/rules/WindowPolicy'

import { tagVelarWindow } from './WindowIdentity'

interface BrowserPreviewWindowRecord {
  target: AppBrowserPreviewWindowRequest
  window: BrowserWindow
}

interface PreviewManagedWindowOptions extends Electron.BrowserWindowConstructorOptions {
  rendererRoute: string
  showWhenReady?: boolean | (() => boolean)
  onCreated(window: BrowserWindow): void
  onClosed(window: BrowserWindow): void
}

interface BrowserPreviewWindowsOptions {
  isEnabled(): boolean
  createWindow(options: PreviewManagedWindowOptions): Promise<BrowserWindow>
  resolveOwnerWindow(candidate?: LooseOptional<BrowserWindow>): Nullable<BrowserWindow>
}

/** 浏览器观察窗单独持有窗口登记、切换和原生窗口命令。 */
export class BrowserPreviewWindows {
  private readonly log = Log.tag('BrowserPreviewWindows')
  private readonly records = new Map<string, BrowserPreviewWindowRecord>()

  constructor(private readonly options: BrowserPreviewWindowsOptions) {}

  /**
   * 窗口去重键 = 解析后的**浏览器运行时会话 id**，不是 `sessionId + scope` 的二元组。
   *
   * 一张浏览器页面只该有一个观察窗：`{sessionId}` 与 `{sessionId, browserScopeId: sessionId}`
   * 指向同一张页面，二元组键会给它们各开一个窗、各起一条 CDP screencast，而
   * `BrowserScreenshotEngine.previewStreams` 按运行时 id 单例——第二条会被
   * 「该后台浏览器画中画已经在实时同步」直接拒掉，用户得到一个永远转圈的空窗。
   */
  private getBrowserPreviewWindowKey(target: AppBrowserPreviewWindowIdentity): string {
    return resolveBrowserRuntimeSessionId(target)
  }

  private normalizeBrowserPreviewWindowTarget(
    request: LooseOptional<AppBrowserPreviewWindowRequest>
  ): Nullable<AppBrowserPreviewWindowRequest> {
    const sessionId = request?.sessionId?.trim()
    const browserScopeId = request?.browserScopeId?.trim()
    const title = request?.title?.trim().slice(0, 160)
    if (!sessionId || !title || sessionId.length > 200 || (browserScopeId ?? '').length > 200)
      return null

    return {
      sessionId,
      browserScopeId: optionalWhen(isNonBlankString, browserScopeId),
      title,
      locale: request?.locale === 'en-US' ? 'en-US' : 'zh-CN',
    }
  }

  private getBrowserPreviewWindowRoute(target: AppBrowserPreviewWindowRequest): string {
    const searchParams = new URLSearchParams({
      sessionId: target.sessionId,
      title: target.title,
      locale: target.locale,
    })
    if (target.browserScopeId) searchParams.set('browserScopeId', target.browserScopeId)
    return `/browser-preview?${searchParams.toString()}`
  }

  /**
   * 以系统画中画的方式展示独立观察窗：不设置 parent，避免被主窗口裁剪或跟随最小化；
   * macOS 用 showInactive 保持当前工作焦点，用户仍可直接拖动、缩放和切层。
   */
  /** 显示观察窗；activate 为假时不抢焦点（自动开的，用户正在别处干活）。 */
  private presentBrowserPreviewWindow(record: BrowserPreviewWindowRecord, activate: boolean): void {
    if (record.window.isDestroyed()) return
    if (record.window.isMinimized()) record.window.restore()
    if (!record.window.isVisible()) {
      if (!activate || currentPlatform.isMacOS()) record.window.showInactive()
      else record.window.show()
    }
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** 同级画中画用相对层级排序，避免 moveTop 在 macOS floating level 内不生效。 */
  private promoteBrowserPreviewWindow(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const level = currentPlatform.isMacOS() ? 'floating' : 'normal'
    for (const record of this.records.values()) {
      if (record.window.isDestroyed()) continue
      record.window.setAlwaysOnTop(true, level, record.window === window ? 1 : 0)
    }
    window.moveTop()
  }

  private async createBrowserPreviewWindow(
    target: AppBrowserPreviewWindowRequest,
    ownerWindow: Nullable<BrowserWindow>,
    activate: boolean
  ): Promise<BrowserWindow> {
    const key = this.getBrowserPreviewWindowKey(target)
    const display = ownerWindow
      ? screen.getDisplayMatching(ownerWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    // 避开已经开着的画中画：按它们现在的位置（用户拖过的也算）；刚建好还没显示出来的也算，几个同时开时才不叠在一起
    const occupied = [...this.records.values()]
      .filter((record) => !record.window.isDestroyed())
      .map((record) => record.window.getBounds())
    const bounds = computeBrowserPreviewWindowBounds(display.workArea, occupied)

    return this.options.createWindow({
      ...bounds,
      minWidth: BrowserPreviewWindowMinimumSize.width,
      minHeight: BrowserPreviewWindowMinimumSize.height,
      title: target.title,
      frame: false,
      backgroundColor: '#00000000',
      transparent: true,
      alwaysOnTop: true,
      hasShadow: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      resizable: true,
      movable: true,
      focusable: true,
      skipTaskbar: true,
      roundedCorners: true,
      // 不抢焦点时等加载完由 presentBrowserPreviewWindow 用 showInactive 显示
      showWhenReady: () => activate && this.options.isEnabled(),
      rendererRoute: this.getBrowserPreviewWindowRoute(target),
      onCreated: (window) => {
        tagVelarWindow(window, 'browser-preview')
        const record: BrowserPreviewWindowRecord = {
          target,
          window,
        }
        this.records.set(key, record)
        if (currentPlatform.isMacOS()) {
          window.setWindowButtonVisibility(false)
          window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        }
        this.promoteBrowserPreviewWindow(window)
        // 同级 always-on-top 窗口按最近点击重新排序，点击哪个就把哪个提到最前。
        window.on('focus', () => {
          if (window.isDestroyed()) return
          this.promoteBrowserPreviewWindow(window)
        })
      },
      onClosed: (window) => {
        const current = this.records.get(key)
        if (current?.window !== window) return
        this.records.delete(key)
      },
    })
  }

  /**
   * Hooks/自动化使用的幂等显示入口。它只负责拉起原生独立窗口，不切换 lane 运行态；
   * 同一 parent session + instance 已存在时复用，避免重复创建悬浮窗。
   */
  public readonly showBrowserPreviewWindow = async (input: {
    target: AppBrowserPreviewWindowRequest
    ownerWindow?: LooseOptional<BrowserWindow>
    /** 缺省抢焦点；自动开的传 false。 */
    activate?: boolean
  }): Promise<{
    windowId: number
    visible: boolean
    alwaysOnTop: boolean
    movable: boolean
    resizable: boolean
    bounds: Electron.Rectangle
  }> => {
    if (!this.options.isEnabled())
      throw new AppError('FORBIDDEN', 'Browser preview windows are disabled in Settings.')
    const target = this.normalizeBrowserPreviewWindowTarget(input.target)
    if (!target) {
      throw new AppError('VALIDATION', 'Invalid browser picture-in-picture target.')
    }

    const key = this.getBrowserPreviewWindowKey(target)
    let record = this.records.get(key)
    if (!record || record.window.isDestroyed()) {
      const window = await this.createBrowserPreviewWindow(
        target,
        this.options.resolveOwnerWindow(input.ownerWindow),
        input.activate ?? true
      )
      if (!this.options.isEnabled()) {
        if (!window.isDestroyed()) window.close()
        throw new AppError('CANCELLED', 'Browser preview windows were disabled while opening.')
      }
      record = this.records.get(key)
      if (!record || record.window !== window) {
        throw new AppError('INVARIANT', 'Browser picture-in-picture window was not registered.')
      }
    }

    this.presentBrowserPreviewWindow(record, input.activate ?? true)
    this.log.info('browser picture-in-picture window shown', {
      sessionId: target.sessionId,
      browserScopeId: target.browserScopeId,
      windowId: record.window.id,
      bounds: record.window.getBounds(),
    })
    return {
      windowId: record.window.id,
      visible: record.window.isVisible(),
      alwaysOnTop: record.window.isAlwaysOnTop(),
      movable: record.window.isMovable(),
      resizable: record.window.isResizable(),
      bounds: record.window.getBounds(),
    }
  }

  public closeAll(): void {
    for (const record of [...this.records.values()]) {
      if (!record.window.isDestroyed()) record.window.close()
    }
  }

  /** 关掉某个浏览器会话的观察窗；没开着就什么都不做。 */
  public closeFor(sessionId: string): void {
    const record = this.records.get(this.getBrowserPreviewWindowKey({ sessionId }))
    if (record && !record.window.isDestroyed()) record.window.close()
  }

  private findBrowserPreviewWindowByWebContents(
    webContents: Electron.WebContents
  ): Nullable<BrowserPreviewWindowRecord> {
    return toNullable(
      [...this.records.values()].find((record) => record.window.webContents === webContents)
    )
  }

  /** 关闭请求只接受来自已登记观察窗自身的 webContents，避免误关主窗口。 */
  public readonly handleCloseBrowserPreviewWindow = (event: Electron.IpcMainInvokeEvent): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (record && !record.window.isDestroyed()) record.window.close()
  }

  /** 整窗手动拖拽开始时显式激活，确保多个画中画按最后点击顺序叠放。 */
  public readonly handleActivateBrowserPreviewWindow = (event: Electron.IpcMainEvent): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (!record || record.window.isDestroyed()) return
    record.window.focus()
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** renderer 只发送每帧最新位置；主进程直接移动原生窗口，不使用动画。 */
  public readonly handleMoveBrowserPreviewWindow = (
    event: Electron.IpcMainEvent,
    position: { x: number; y: number }
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (
      !record ||
      record.window.isDestroyed() ||
      !Number.isFinite(position?.x) ||
      !Number.isFinite(position?.y)
    )
      return

    record.window.setPosition(Math.round(position.x), Math.round(position.y), false)
  }
}
