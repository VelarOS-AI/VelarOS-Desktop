import { join } from 'node:path'

import { is } from '@electron-toolkit/utils'
import {
  BrowserPreviewWindowChromeHeight,
  BrowserPreviewWindowMinimumSize,
  computeBrowserPreviewWindowBounds,
  computeBrowserPreviewWindowMinimumSize,
  fitBrowserPreviewWindowToAspectRatio,
  normalizeBrowserPreviewAspectRatio,
} from '@mods/browser/main/window/BrowserPreviewWindowPlacement'
import { isEmpty, isFunction, isNonBlankString, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { optionalWhen, optionalWhenLazy } from '@velaros-ai/core/utils/optionalWhen'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { app, BrowserWindow, nativeImage, screen, shell } from 'electron'

import { isScheduledTaskSessionId, resolveBrowserRuntimeSessionId } from '@velaros/ipc'
import {
  type AppBrowserPreviewWindowIdentity,
  type AppBrowserPreviewWindowRequest,
  type AppOpenSettingsWindowRequest,
  buildMainSettingsWindowRoute,
  IpcChannel,
} from '@velaros/ipc'

import productionAppIconPath from '../../renderer/public/velaros-icon.png?asset'
import developmentAppIconPath from '../../renderer/public/velaros-icon-dev.png?asset'
import { typedIpc } from '../ipc/TypedIpc'

import { resolveApplicationIconVariant } from './ApplicationIdentity'
import { resolveAllowedExternalUrl } from './ExternalOpenPolicyCore'
import { resolveManagedWindowFrameOptions } from './WindowFramePolicy'
import { tagVelarWindow } from './WindowIdentity'
import {
  type InternalPopoutWindowKind,
  resolveInternalPopoutWindowKind,
} from './WindowOpenPolicyCore'

type ManagedWindowOptions = Electron.BrowserWindowConstructorOptions & {
  allowEmbeddedWebviews?: boolean
  showWhenReady?: boolean | (() => boolean)
  rendererRoute?: string
  onCreated?: (window: BrowserWindow) => void
  onClosed?: (window: BrowserWindow) => void
}

type WindowDefaultsOptions = {
  includePreload?: boolean
  useSystemSidebarMaterial?: boolean
}

interface MainWindowManagerOptions {
  /** 读取进程唯一退出状态，禁止退出期间新建或重新唤醒窗口。 */
  isShuttingDown?: () => boolean
  /** 主窗口关闭后的回调，用于释放浏览器会话等资源。 */
  onMainWindowClosed?: () => void
}

interface BrowserPreviewWindowRecord {
  target: AppBrowserPreviewWindowRequest
  window: BrowserWindow
  aspectRatio: Nullable<number>
}

/**
 * Electron 桌面窗口管理器。
 *
 * 负责 BrowserWindow 的创建、复用、样式、路由导航、快捷键与安全策略；
 * 不承载服务装配、IPC 业务 handler 注册或进程退出逻辑。
 */
const ApplicationIconPath =
  resolveApplicationIconVariant(app.isPackaged) === 'production'
    ? productionAppIconPath
    : developmentAppIconPath
const DevelopmentViewportRecoveryIntervalMs = 1_500
const DevelopmentViewportSizeTolerance = 2

class MainWindowManager {
  private readonly DEFAULT_VELAROS_WINDOW_SIZE = { width: 1280, height: 820 } as const
  private readonly DEFAULT_MAIN_WINDOW_MIN_SIZE = { minWidth: 288 } as const

  private readonly log = Log.tag('MainWindow')
  /** Desktop 主窗口：聊天、任务、归档与设置。 */
  private mainWindow: Nullable<BrowserWindow> = null
  /** Browser 子 Agent 的只读观察窗；每条 lane 独立存在，允许错位叠放和自由切层。 */
  private browserPreviewWindows = new Map<string, BrowserPreviewWindowRecord>()
  /** `window.open` 创建的命令台子窗，按发起它的 renderer webContents 归属。 */
  private commandConsoleWindows = new Map<number, BrowserWindow>()
  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  constructor(private readonly options: MainWindowManagerOptions = {}) {}

  /** 注册窗口相关 IPC handler。 */
  public registerIpcHandlers(): void {
    typedIpc.main.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    typedIpc.main.handle(
      IpcChannel.App_FocusCommandConsoleWindow,
      this.handleFocusCommandConsoleWindow
    )
    typedIpc.main.handle(IpcChannel.App_OpenSettingsWindow, this.handleOpenSettingsWindow)
    typedIpc.main.handle(
      IpcChannel.App_ToggleBrowserPreviewWindow,
      this.handleToggleBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_GetBrowserPreviewWindows,
      this.handleGetBrowserPreviewWindows
    )
    typedIpc.main.handle(
      IpcChannel.App_CloseBrowserPreviewWindow,
      this.handleCloseBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_SetBrowserPreviewAspectRatio,
      this.handleSetBrowserPreviewAspectRatio
    )
    typedIpc.main.on(
      IpcChannel.App_ActivateBrowserPreviewWindow,
      this.handleActivateBrowserPreviewWindow
    )
    typedIpc.main.on(IpcChannel.App_MoveBrowserPreviewWindow, this.handleMoveBrowserPreviewWindow)
  }

  /** 注册 app 级窗口事件：快捷键安装与 macOS Dock 激活补窗。 */
  public registerAppHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
  }

  /** macOS Dock 图标与窗口共用同一套应用图标资源。 */
  public applyDockIcon(): void {
    app.dock?.setIcon(this.getApplicationIcon())
  }

  /** 创建主窗口；实际显示等待 renderer ready-to-show，避免用户看到白屏。 */
  public async createMainWindow(): Promise<BrowserWindow> {
    return this.createManagedWindow(
      {
        ...this.DEFAULT_VELAROS_WINDOW_SIZE,
        ...this.DEFAULT_MAIN_WINDOW_MIN_SIZE,
        webPreferences: {
          webviewTag: true,
        },
        allowEmbeddedWebviews: true,
        onCreated: (window) => {
          tagVelarWindow(window, 'main')
          this.mainWindow = window
        },
        onClosed: (window) => {
          if (this.mainWindow === window) {
            this.mainWindow = null
            this.closeAllBrowserPreviewWindows()
            this.options.onMainWindowClosed?.()
          }
        },
      },
      { useSystemSidebarMaterial: true }
    )
  }

  /** 创建带统一 Desktop 默认项的独立业务窗口。 */
  private async createManagedWindow(
    {
      allowEmbeddedWebviews = false,
      showWhenReady = true,
      rendererRoute,
      onCreated,
      onClosed,
      ...windowOptions
    }: ManagedWindowOptions,
    defaults: WindowDefaultsOptions = {}
  ): Promise<BrowserWindow> {
    if (this.options.isShuttingDown?.())
      throw new AppError('UNAVAILABLE', 'Application is shutting down.')
    const window = new BrowserWindow(this.createWindowOptions(windowOptions, defaults))

    if (defaults.useSystemSidebarMaterial) {
      this.applySystemSidebarMaterial(window)
    }
    this.installDevelopmentViewportRecovery(window)

    onCreated?.(window)
    window.on('ready-to-show', () => {
      if (this.options.isShuttingDown?.()) return
      const shouldShow = isFunction(showWhenReady) ? showWhenReady() : showWhenReady
      if (shouldShow) {
        window.show()
      }
    })
    window.on('closed', () => onClosed?.(window))
    this.configureExternalNavigation(window)
    if (allowEmbeddedWebviews) {
      this.configureEmbeddedWebviews(window)
    }
    await this.loadRendererRoute(window, rendererRoute)

    return window
  }

  /**
   * CDP/Puppeteer 调试客户端断开后可能遗留设备尺寸覆盖。此时 Electron 原生窗口仍是
   * 实际尺寸，而渲染视口被固定在常见的 800x600，导致右侧和底部露出透明背景。
   *
   * 生产环境不开放 DevTools；开发环境保留有意停靠 DevTools 的尺寸变化，但在渲染视口
   * 与原生内容边界持续不一致时修复陈旧覆盖。
   */
  private installDevelopmentViewportRecovery(window: BrowserWindow): void {
    if (!is.dev) return

    const { webContents } = window
    let recovering = false
    let lastRecoveredSignature = ''

    const recover = async (): Promise<void> => {
      if (
        recovering ||
        window.isDestroyed() ||
        webContents.isDestroyed() ||
        webContents.isLoadingMainFrame() ||
        webContents.isDevToolsOpened()
      )
        return

      recovering = true
      try {
        const viewport = (await webContents.executeJavaScript(
          '({ width: window.innerWidth, height: window.innerHeight })',
          true
        )) as { width?: unknown; height?: unknown }
        if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return

        const contentBounds = window.getContentBounds()
        const viewportWidth = Number(viewport.width)
        const viewportHeight = Number(viewport.height)
        const stale =
          Math.abs(viewportWidth - contentBounds.width) > DevelopmentViewportSizeTolerance ||
          Math.abs(viewportHeight - contentBounds.height) > DevelopmentViewportSizeTolerance
        if (!stale) return

        webContents.disableDeviceEmulation()
        let attachedForRecovery = false
        try {
          if (!webContents.debugger.isAttached()) {
            webContents.debugger.attach('1.3')
            attachedForRecovery = true
          }
          if (!attachedForRecovery) return
          await webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
            width: contentBounds.width,
            height: contentBounds.height,
            deviceScaleFactor: 0,
            mobile: false,
          })
          await webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride')
        } finally {
          if (attachedForRecovery && webContents.debugger.isAttached()) {
            webContents.debugger.detach()
          }
        }
        webContents.invalidate()
        const signature = `${viewportWidth}x${viewportHeight}->${contentBounds.width}x${contentBounds.height}`
        if (signature !== lastRecoveredSignature) {
          lastRecoveredSignature = signature
          this.log.warn('recovered stale development renderer viewport', { signature })
        }
      } catch (error) {
        if (!window.isDestroyed() && !webContents.isDestroyed()) {
          this.log.debug('development renderer viewport recovery skipped', error)
        }
      } finally {
        recovering = false
      }
    }

    const scheduleRecovery = (): void => {
      void recover()
    }
    const recoveryTimers = new TimerScope({ name: 'WindowManager.developmentViewportRecovery' })
    recoveryTimers.every(DevelopmentViewportRecoveryIntervalMs, scheduleRecovery, {
      label: 'development-viewport-recovery',
      unref: true,
    })
    window.on('resize', scheduleRecovery)
    window.on('maximize', scheduleRecovery)
    window.on('unmaximize', scheduleRecovery)
    window.on('restore', scheduleRecovery)
    window.on('focus', scheduleRecovery)
    webContents.on('did-finish-load', scheduleRecovery)
    webContents.on('devtools-closed', scheduleRecovery)
    window.once('closed', () => recoveryTimers.dispose())
  }

  private createWindowOptions(
    windowOptions: Electron.BrowserWindowConstructorOptions,
    defaults: WindowDefaultsOptions = {}
  ): Electron.BrowserWindowConstructorOptions {
    const includePreload = defaults.includePreload ?? true
    const platform =
      process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux'
        ? process.platform
        : 'other'

    return {
      show: false,
      paintWhenInitiallyHidden: true,
      icon: this.getApplicationIcon(),
      ...resolveManagedWindowFrameOptions(platform),
      ...(process.platform === 'darwin' && defaults.useSystemSidebarMaterial
        ? {
            backgroundColor: '#00000000',
            transparent: true,
            vibrancy: 'sidebar' as const,
            visualEffectState: 'active' as const,
          }
        : {}),
      ...windowOptions,
      webPreferences: {
        preload: optionalWhenLazy(includePreload, () => join(__dirname, '../preload/index.js')),
        backgroundThrottling: false,
        transparent: optionalWhen(
          defaults.useSystemSidebarMaterial && process.platform === 'darwin',
          true
        ),
        ...(windowOptions.webPreferences ?? {}),
        // 生产包从 BrowserWindow 能力层关闭 DevTools，而不只是隐藏菜单或快捷键。
        devTools: is.dev,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    }
  }

  /** macOS 系统级侧栏材质需要窗口、webContents 和 renderer 三层同时保留透明通道。 */
  private applySystemSidebarMaterial(window: BrowserWindow): void {
    if (process.platform !== 'darwin') return

    window.setBackgroundColor('#00000000')
    window.setWindowButtonVisibility(true)
    window.setVibrancy('sidebar', { animationDuration: 0 })
  }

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
    if (
      !sessionId ||
      !title ||
      isScheduledTaskSessionId(sessionId) ||
      sessionId.length > 200 ||
      (browserScopeId ?? '').length > 200
    )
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

  private getBrowserPreviewWindowIdentities(): AppBrowserPreviewWindowIdentity[] {
    return [...this.browserPreviewWindows.values()].flatMap(({ target, window }) =>
      window.isVisible()
        ? [
            {
              sessionId: target.sessionId,
              browserScopeId: optionalWhen(isNonBlankString, target.browserScopeId),
            },
          ]
        : []
    )
  }

  private notifyBrowserPreviewWindowsChanged(): void {
    const identities = this.getBrowserPreviewWindowIdentities()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      try {
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.App_BrowserPreviewWindowsChanged,
          identities
        )
      } catch (error) {
        this.log.debug('browser preview window state notification skipped', {
          windowId: window.id,
          error: String(error),
        })
      }
    }
  }

  /**
   * 以系统画中画的方式展示独立观察窗：不设置 parent，避免被主窗口裁剪或跟随最小化；
   * macOS 用 showInactive 保持当前工作焦点，用户仍可直接拖动、缩放和切层。
   */
  private presentBrowserPreviewWindow(record: BrowserPreviewWindowRecord): void {
    if (record.window.isDestroyed()) return
    if (record.window.isMinimized()) record.window.restore()
    if (!record.window.isVisible()) {
      if (process.platform === 'darwin') record.window.showInactive()
      else record.window.show()
    }
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** 同级画中画用相对层级排序，避免 moveTop 在 macOS floating level 内不生效。 */
  private promoteBrowserPreviewWindow(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const level = process.platform === 'darwin' ? 'floating' : 'normal'
    for (const record of this.browserPreviewWindows.values()) {
      if (record.window.isDestroyed()) continue
      record.window.setAlwaysOnTop(true, level, record.window === window ? 1 : 0)
    }
    window.moveTop()
  }

  private async createBrowserPreviewWindow(
    target: AppBrowserPreviewWindowRequest,
    ownerWindow: Nullable<BrowserWindow>
  ): Promise<BrowserWindow> {
    const key = this.getBrowserPreviewWindowKey(target)
    const display = ownerWindow
      ? screen.getDisplayMatching(ownerWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const bounds = computeBrowserPreviewWindowBounds(
      display.workArea,
      this.browserPreviewWindows.size
    )

    return this.createManagedWindow({
      ...bounds,
      minWidth: BrowserPreviewWindowMinimumSize.width,
      minHeight: BrowserPreviewWindowMinimumSize.height,
      title: target.title,
      frame: false,
      backgroundColor: '#ffffff',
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
      rendererRoute: this.getBrowserPreviewWindowRoute(target),
      onCreated: (window) => {
        tagVelarWindow(window, 'browser-preview')
        const record: BrowserPreviewWindowRecord = {
          target,
          window,
          aspectRatio: null,
        }
        this.browserPreviewWindows.set(key, record)
        if (process.platform === 'darwin') {
          window.setWindowButtonVisibility(false)
          window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        }
        this.promoteBrowserPreviewWindow(window)
        // 同级 always-on-top 窗口按最近点击重新排序，点击哪个就把哪个提到最前。
        window.on('focus', () => {
          if (window.isDestroyed()) return
          this.promoteBrowserPreviewWindow(window)
        })
        this.notifyBrowserPreviewWindowsChanged()
      },
      onClosed: (window) => {
        const current = this.browserPreviewWindows.get(key)
        if (current?.window !== window) return
        this.browserPreviewWindows.delete(key)
        this.notifyBrowserPreviewWindowsChanged()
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
  }): Promise<{
    windowId: number
    visible: boolean
    alwaysOnTop: boolean
    movable: boolean
    resizable: boolean
    bounds: Electron.Rectangle
  }> => {
    const target = this.normalizeBrowserPreviewWindowTarget(input.target)
    if (!target) {
      throw new AppError('VALIDATION', 'Invalid browser picture-in-picture target.')
    }

    const key = this.getBrowserPreviewWindowKey(target)
    let record = this.browserPreviewWindows.get(key)
    if (!record || record.window.isDestroyed()) {
      const window = await this.createBrowserPreviewWindow(
        target,
        this.getAliveWindow(input.ownerWindow) ?? this.getAliveWindow(this.mainWindow)
      )
      record = this.browserPreviewWindows.get(key)
      if (!record || record.window !== window) {
        throw new AppError('INVARIANT', 'Browser picture-in-picture window was not registered.')
      }
    }

    this.presentBrowserPreviewWindow(record)
    this.notifyBrowserPreviewWindowsChanged()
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

  private closeAllBrowserPreviewWindows(): void {
    for (const record of [...this.browserPreviewWindows.values()]) {
      if (!record.window.isDestroyed()) record.window.close()
    }
  }

  private findBrowserPreviewWindowByWebContents(
    webContents: Electron.WebContents
  ): Nullable<BrowserPreviewWindowRecord> {
    return toNullable(
      [...this.browserPreviewWindows.values()].find(
        (record) => record.window.webContents === webContents
      )
    )
  }

  private getAliveWindow(window?: LooseOptional<BrowserWindow>): Nullable<BrowserWindow> {
    return window && !window.isDestroyed() ? window : null
  }

  /** 统一单例窗口的存活复用逻辑。 */
  private async getOrCreateWindow(
    window: LooseOptional<BrowserWindow>,
    createWindow: () => Promise<BrowserWindow>
  ): Promise<BrowserWindow> {
    return this.getAliveWindow(window) ?? createWindow()
  }

  /** 主窗口可能被用户关闭；需要跳转时先复用现有窗口，否则重新创建。 */
  private async getOrCreateMainWindow(): Promise<BrowserWindow> {
    return this.getOrCreateWindow(this.mainWindow, () => this.createMainWindow())
  }

  /** hook 控制面 navigate_page 用的公开导航入口（路由已在 gateway 侧按白名单校验）。 */
  public readonly focusMainWindowAtPagePath = async (pagePath: string): Promise<void> =>
    this.focusMainWindowAtHash(pagePath)

  /** 单实例锁二次启动时：把已存在的主窗口恢复并前置（无存活窗口则重建）。 */
  public readonly focusMainWindow = async (): Promise<void> => {
    if (this.options.isShuttingDown?.()) return
    const window = await this.getOrCreateMainWindow()
    this.openWindow(window)
  }

  /** 把主窗口切到指定 hash 路由，并确保窗口可见、聚焦。 */
  private async focusMainWindowAtHash(pagePath: string): Promise<void> {
    if (this.options.isShuttingDown?.()) return
    const window = await this.getOrCreateMainWindow()
    if (this.options.isShuttingDown?.()) return

    try {
      await window.webContents.executeJavaScript(
        `window.location.hash = ${JSON.stringify(pagePath)}`,
        true
      )
    } catch (error) {
      this.log.caught('main window page navigation failed', error)
    }

    this.openWindow(window)
  }

  /** 控制新窗口打开策略：只允许受限的内部 portal 弹窗，其余 URL 交给系统浏览器。 */
  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.on('did-create-window', (childWindow, details) => {
      if (resolveInternalPopoutWindowKind(details) !== 'command-console') return

      const ownerWebContentsId = window.webContents.id
      this.commandConsoleWindows.set(ownerWebContentsId, childWindow)
      childWindow.once('closed', () => {
        if (this.commandConsoleWindows.get(ownerWebContentsId) === childWindow) {
          this.commandConsoleWindows.delete(ownerWebContentsId)
        }
      })
    })

    window.webContents.setWindowOpenHandler((details) => {
      if (this.options.isShuttingDown?.()) return { action: 'deny' }
      const internalPopoutKind = resolveInternalPopoutWindowKind(details)

      if (internalPopoutKind)
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.createWindowOptions(
            this.getInternalPopoutWindowOptions(internalPopoutKind),
            { includePreload: false }
          ),
        }

      // 交给系统打开之前必须过协议白名单：openExternal 会唤起任意已注册 scheme。
      const externalUrl = resolveAllowedExternalUrl(details.url)
      if (externalUrl) void shell.openExternal(externalUrl)
      else this.log.warn('blocked external open with disallowed protocol', { url: details.url })
      return { action: 'deny' }
    })
  }

  /** portal 子窗只负责展示父 renderer 的 React 子树，不加载 preload 或第二套应用运行时。 */
  private getInternalPopoutWindowOptions(
    kind: InternalPopoutWindowKind
  ): Electron.BrowserWindowConstructorOptions {
    const windowOptions =
      kind === 'command-console'
        ? {
            width: 720,
            height: 600,
            minWidth: 480,
            minHeight: 320,
            title: 'Console',
          }
        : {
            width: 480,
            height: 720,
            minWidth: 360,
            minHeight: 420,
            title: 'Current session chat',
          }

    return {
      ...windowOptions,
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    }
  }

  /** 收紧 webview 权限，禁止外部页面携带 preload/node 权限进入 renderer。 */
  private configureEmbeddedWebviews(window: BrowserWindow): void {
    window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = params.src
      if (src && src !== 'about:blank') {
        event.preventDefault()
        this.log.warn('blocked unexpected embedded browser initial src', { src })
        return
      }

      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.javascript = true
    })
  }

  /** 开发环境加载 Vite dev server，生产环境加载构建后的 renderer/index.html。 */
  private async loadRendererRoute(window: BrowserWindow, route?: string): Promise<void> {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      const url = route
        ? `${process.env['ELECTRON_RENDERER_URL']}#${route}`
        : process.env['ELECTRON_RENDERER_URL']
      await window.loadURL(url)
      return
    }

    await window.loadFile(
      join(__dirname, '../renderer/index.html'),
      optionalWhenLazy(route, () => ({ hash: route! }))
    )
  }

  /** 使用 electron-vite 托管后的 PNG 作为系统窗口图标。 */
  private getApplicationIcon(): Electron.NativeImage {
    this.applicationIcon ||= nativeImage.createFromPath(ApplicationIconPath)
    return this.applicationIcon
  }

  /** 统一处理窗口快捷键：生产禁用刷新，开发支持 F12 开关 DevTools。 */
  private watchWindowShortcuts(window: BrowserWindow): void {
    const { webContents } = window

    webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return

      if (!is.dev) {
        const isDevToolsShortcut =
          input.code === 'F12' ||
          (input.code === 'KeyI' && ((input.control && input.shift) || (input.meta && input.alt)))
        if (isDevToolsShortcut) {
          event.preventDefault()
          return
        }
        if (input.code === 'KeyR' && (input.control || input.meta)) {
          event.preventDefault()
        }
        return
      }

      if (input.code === 'F12') {
        event.preventDefault()
        if (webContents.isDevToolsOpened()) {
          webContents.closeDevTools()
        } else {
          webContents.openDevTools({ mode: 'right' })
        }
      }
    })
  }

  private openWindow(window: BrowserWindow): void {
    if (this.options.isShuttingDown?.() || window.isDestroyed()) return
    if (window.isMinimized()) {
      window.restore()
    }
    if (!window.isVisible()) {
      window.show()
    }
    window.focus()
  }

  /** 顶栏重复点击命令台时恢复并前置既有子窗；不创建第二份运行时。 */
  private readonly handleFocusCommandConsoleWindow = (
    event: Electron.IpcMainInvokeEvent
  ): boolean => {
    const window = this.commandConsoleWindows.get(event.sender.id)
    if (!window || window.isDestroyed()) return false

    this.openWindow(window)
    return true
  }

  /** 每个新 BrowserWindow 都会安装同一套快捷键规则。 */
  private readonly handleBrowserWindowCreated = (
    _: Electron.Event,
    window: BrowserWindow
  ): void => {
    this.watchWindowShortcuts(window)
    if (!is.dev) {
      // 防御性兜底：即使未来某个窗口绕过统一 options，也不允许生产 DevTools 常驻。
      window.webContents.on('devtools-opened', () => window.webContents.closeDevTools())
    }
  }

  /** macOS Dock 激活但没有窗口时需要重新拉起主窗口。 */
  private readonly handleAppActivate = (): void => {
    if (this.options.isShuttingDown?.()) return
    if (isEmpty(BrowserWindow.getAllWindows())) {
      void this.createMainWindow().catch((error) => {
        this.log.caught('main window recreate failed', error)
      })
    }
  }

  /** 侧边栏按钮按 lane 独立切换原生画中画窗口；多个 lane 可以同时存在。 */
  private readonly handleToggleBrowserPreviewWindow = async (
    event: Electron.IpcMainInvokeEvent,
    request: AppBrowserPreviewWindowRequest
  ): Promise<boolean> => {
    const target = this.normalizeBrowserPreviewWindowTarget(request)
    if (!target) return false

    const key = this.getBrowserPreviewWindowKey(target)
    const existing = this.browserPreviewWindows.get(key)
    if (existing && !existing.window.isDestroyed()) {
      if (existing.window.isVisible()) {
        existing.window.hide()
        this.notifyBrowserPreviewWindowsChanged()
        return false
      }

      this.presentBrowserPreviewWindow(existing)
      this.notifyBrowserPreviewWindowsChanged()
      return true
    }

    const ownerWindow = BrowserWindow.fromWebContents(event.sender)
    try {
      await this.showBrowserPreviewWindow({ target, ownerWindow })
      return true
    } catch (error) {
      const incomplete = this.browserPreviewWindows.get(key)
      if (incomplete && !incomplete.window.isDestroyed()) incomplete.window.close()
      this.log.caught('browser preview window creation failed', error)
      throw error
    }
  }

  private readonly handleGetBrowserPreviewWindows = (): AppBrowserPreviewWindowIdentity[] =>
    this.getBrowserPreviewWindowIdentities()

  /** 关闭请求只接受来自已登记观察窗自身的 webContents，避免误关主窗口。 */
  private readonly handleCloseBrowserPreviewWindow = (event: Electron.IpcMainInvokeEvent): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (record && !record.window.isDestroyed()) record.window.close()
  }

  /** 首帧返回真实 viewport 后锁定原生 resize 比例，chrome 高度不计入网页比例。 */
  private readonly handleSetBrowserPreviewAspectRatio = (
    event: Electron.IpcMainInvokeEvent,
    requestedAspectRatio: number
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (!record || !Number.isFinite(requestedAspectRatio)) return

    const aspectRatio = normalizeBrowserPreviewAspectRatio(requestedAspectRatio)
    if (record.aspectRatio && Math.abs(record.aspectRatio - aspectRatio) < 0.005) return
    record.aspectRatio = aspectRatio

    const currentBounds = record.window.getBounds()
    const display = screen.getDisplayMatching(currentBounds)
    const minimumSize = computeBrowserPreviewWindowMinimumSize({
      workArea: display.workArea,
      aspectRatio,
    })
    const nextBounds = fitBrowserPreviewWindowToAspectRatio({
      bounds: currentBounds,
      workArea: display.workArea,
      aspectRatio,
    })
    record.window.setMinimumSize(minimumSize.width, minimumSize.height)
    record.window.setAspectRatio(aspectRatio, {
      width: 0,
      height: BrowserPreviewWindowChromeHeight,
    })
    record.window.setBounds(nextBounds, process.platform === 'darwin')
  }

  /** 整窗手动拖拽开始时显式激活，确保多个画中画按最后点击顺序叠放。 */
  private readonly handleActivateBrowserPreviewWindow = (event: Electron.IpcMainEvent): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (!record || record.window.isDestroyed()) return
    record.window.focus()
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** renderer 只发送每帧最新位置；主进程直接移动原生窗口，不使用动画。 */
  private readonly handleMoveBrowserPreviewWindow = (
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

  /** renderer 请求打开聊天页时复用主窗口并切到 /chat。 */
  private readonly handleOpenChatWindow = async (): Promise<void> => {
    await this.focusMainWindowAtHash('/chat')
  }

  /** renderer 请求打开主窗口设置页，支持设置页内部 deep link。 */
  private readonly handleOpenSettingsWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request?: AppOpenSettingsWindowRequest
  ): Promise<void> => {
    await this.focusMainWindowAtHash(
      buildMainSettingsWindowRoute({
        tab: request?.tab,
        focus: request?.focus,
        request: request?.request ?? Date.now(),
      })
    )
  }
}

export { MainWindowManager }
