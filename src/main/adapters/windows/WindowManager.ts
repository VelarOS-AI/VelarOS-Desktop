import { join } from 'node:path'

import { is } from '@electron-toolkit/utils'
import { type AppBrowserPreviewWindowRequest, IpcChannel } from '@velaros/ipc'
import { app, BrowserWindow, nativeImage, shell } from 'electron'

import { isEmpty, isFunction, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { optionalWhen, optionalWhenLazy } from '@velaros-ai/velaros/core/utils/optionalWhen'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import productionAppIconPath from '../../../renderer/public/velaros-icon.png?asset'
import developmentAppIconPath from '../../../renderer/public/velaros-icon-dev.png?asset'
import {
  type InternalPopoutWindowKind,
  resolveAllowedExternalUrl,
  resolveInternalPopoutWindowKind,
  resolveManagedWindowFrameOptions,
} from '../../domain/rules/WindowPolicy'
import { resolveApplicationIconVariant } from '../../utils/application'
import { IpcEndpoint } from '../ipc/IpcEndpoint'

import { BrowserPreviewWindows } from './BrowserPreviewWindows'
import { CommandConsoleWindows } from './CommandConsoleWindows'
import { pickDirectory } from './native'
import { listAppWindows, listBrowserBackgroundWindows, tagVelarWindow } from './WindowIdentity'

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

interface WindowManagerOptions {
  /** 应用服务与数据检查完成后才允许创建业务窗口。 */
  canOpenWindows: () => boolean
  /** 读取进程唯一退出状态，禁止退出期间新建或重新唤醒窗口。 */
  isShuttingDown: () => boolean
  /** 主窗口关闭后的回调，用于释放浏览器会话等资源。 */
  onMainWindowClosed?: () => void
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
/** 渲染入口把界面挂在 `#root` 上；渲染抛错时 React 会把整棵树卸掉，这里就是空的。 */
const MainWindowRenderedProbe = `(document.querySelector('#root')?.childElementCount ?? 0) > 0`
const MainWindowRenderedPollMs = 100
const DevelopmentViewportSizeTolerance = 2
/** portal 子窗的初始尺寸与下限；标题由 renderer 写进去之前先用这里的。 */
const InternalPopoutWindowSizes: Record<
  InternalPopoutWindowKind,
  Pick<
    Electron.BrowserWindowConstructorOptions,
    'width' | 'height' | 'minWidth' | 'minHeight' | 'title'
  >
> = {
  'command-console': { width: 720, height: 600, minWidth: 480, minHeight: 320, title: 'Console' },
  'linked-chat': {
    width: 480,
    height: 720,
    minWidth: 360,
    minHeight: 420,
    title: 'Current session chat',
  },
  'browser-panel': { width: 920, height: 640, minWidth: 560, minHeight: 400, title: 'VelarOS' },
}

class WindowManager extends IpcEndpoint {
  private readonly DEFAULT_VELAROS_WINDOW_SIZE = { width: 1280, height: 820 } as const
  private readonly DEFAULT_MAIN_WINDOW_MIN_SIZE = { minWidth: 288 } as const

  private readonly windowLog = Log.tag('MainWindow')
  /** Desktop 主窗口：聊天、任务、归档与设置。 */
  private mainWindow: Nullable<BrowserWindow> = null
  /** Browser 子 Agent 的观察窗由独立 owner 持有。 */
  private readonly browserPreview: BrowserPreviewWindows
  private browserPreviewEnabled = true
  /** `window.open` 创建的命令台子窗，按发起它的 renderer webContents 归属。 */
  private readonly commandConsoleWindows = new CommandConsoleWindows()
  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  constructor(private readonly options: WindowManagerOptions) {
    super()
    this.browserPreview = new BrowserPreviewWindows({
      isEnabled: () => this.browserPreviewEnabled,
      createWindow: (windowOptions) => this.createManagedWindow(windowOptions),
      resolveOwnerWindow: (candidate) =>
        this.getAliveWindow(candidate) ?? this.getAliveWindow(this.mainWindow),
    })
  }

  public readonly showBrowserPreviewWindow = (input: {
    target: AppBrowserPreviewWindowRequest
    ownerWindow?: LooseOptional<BrowserWindow>
  }): ReturnType<BrowserPreviewWindows['showBrowserPreviewWindow']> =>
    this.browserPreview.showBrowserPreviewWindow(input)

  /** 持久化设置生效后立即关闭浮窗；后续异步创建也受同一开关约束。 */
  public readonly setBrowserPreviewEnabled = (enabled: boolean): void => {
    this.browserPreviewEnabled = enabled
    if (!enabled) this.browserPreview.closeAll()
  }

  /** 浏览器工作区的会话在后台跑：给它开观察窗，不抢焦点；语言跟系统。 */
  public readonly showBackgroundBrowserPreview = async (
    sessionId: string,
    title: string
  ): Promise<void> => {
    if (!this.browserPreviewEnabled) return
    await this.browserPreview.showBrowserPreviewWindow({
      target: {
        sessionId,
        title,
        locale: app.getLocale().toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
      },
      activate: false,
    })
  }

  /** 关掉某个浏览器会话的观察窗。 */
  public readonly closeBrowserPreviewWindow = (sessionId: string): void =>
    this.browserPreview.closeFor(sessionId)

  /** 注册窗口相关 IPC handler。 */
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_PickDirectory, () => pickDirectory())
    this.handleRaw(IpcChannel.App_FocusCommandConsoleWindow, this.handleFocusCommandConsoleWindow)
    this.handleRaw(
      IpcChannel.App_CloseBrowserPreviewWindow,
      this.browserPreview.handleCloseBrowserPreviewWindow
    )
    this.handleEvent(
      IpcChannel.App_ActivateBrowserPreviewWindow,
      this.browserPreview.handleActivateBrowserPreviewWindow
    )
    this.handleEvent(
      IpcChannel.App_MoveBrowserPreviewWindow,
      this.browserPreview.handleMoveBrowserPreviewWindow
    )
  }

  /** 注册 app 级窗口事件：快捷键安装与 macOS Dock 激活补窗。 */
  public registerAppHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
  }

  /** close() 只发起关窗；等待 closed 才能确认 renderer 的 beforeunload 同步落盘已结束。 */
  public readonly closeAllWindows = async (): Promise<void> => {
    await Promise.all(
      BrowserWindow.getAllWindows().map(
        (window) =>
          new Promise<void>((resolve) => {
            if (window.isDestroyed()) {
              resolve()
              return
            }
            window.once('closed', () => resolve())
            window.close()
          })
      )
    )
  }

  /** macOS Dock 图标与窗口共用同一套应用图标资源。 */
  public applyDockIcon(): void {
    app.dock?.setIcon(this.getApplicationIcon())
  }

  /** 创建主窗口；实际显示等待 renderer ready-to-show，避免用户看到白屏。 */
  public async createMainWindow(): Promise<BrowserWindow> {
    // 窗口 closed 之后 webContents 已销毁，命令台的所有者身份要在创建时记下
    let ownerContentsId = 0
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
          ownerContentsId = window.webContents.id
          this.installMainWindowDiagnostics(window)
        },
        onClosed: (window) => {
          if (this.mainWindow === window) {
            this.mainWindow = null
            this.commandConsoleWindows.releaseOwner(ownerContentsId)
            this.browserPreview.closeAll()
            // 非 macOS 上关了主窗口应用就该退出；后台页面也算窗口，留着会拦住退出。
            currentPlatform.handleAllWindowsClosed(() => {
              for (const page of listBrowserBackgroundWindows()) page.destroy()
            })
            this.options.onMainWindowClosed?.()
          }
        },
      },
      { useSystemSidebarMaterial: true }
    )
  }

  /** 只记录进程计量，不抓正文或堆快照，也不在卡顿时自动重载丢失现场。 */
  private installMainWindowDiagnostics(window: BrowserWindow): void {
    const sample = (event: string): void => {
      this.windowLog.info('窗口进程资源采样', {
        event,
        mainMemoryBytes: process.memoryUsage(),
        processes: app.getAppMetrics().map(({ pid, type, memory, cpu }) => ({
          pid,
          type,
          memoryKB: memory,
          cpuPercent: cpu.percentCPUUsage,
        })),
      })
    }
    window.on('unresponsive', () => sample('unresponsive'))
    window.on('responsive', () => sample('responsive'))
    window.webContents.on('render-process-gone', (_event, details) => {
      this.windowLog.error('主窗口渲染进程已退出', {
        reason: details.reason,
        exitCode: details.exitCode,
      })
      sample('render-process-gone')
    })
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
    if (this.options.isShuttingDown())
      throw new AppError('UNAVAILABLE', 'Application is shutting down.')
    if (!this.options.canOpenWindows())
      throw new AppError('UNAVAILABLE', 'Application is starting.')
    const window = new BrowserWindow(this.createWindowOptions(windowOptions, defaults))

    if (defaults.useSystemSidebarMaterial) {
      this.applySystemSidebarMaterial(window)
    }
    this.installDevelopmentViewportRecovery(window)

    onCreated?.(window)
    window.on('ready-to-show', () => {
      if (this.options.isShuttingDown()) return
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
          this.windowLog.warn('recovered stale development renderer viewport', { signature })
        }
        // @arch-guard:suspend code-style/require-error-logging 理由：已用 windowLog.debug 记录；开发期轮询里调试器被占用等失败属预期跳过，不升日志级别。
      } catch (error) {
        if (!window.isDestroyed() && !webContents.isDestroyed()) {
          this.windowLog.debug('development renderer viewport recovery skipped', error)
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

    return {
      show: false,
      paintWhenInitiallyHidden: true,
      icon: this.getApplicationIcon(),
      ...resolveManagedWindowFrameOptions(currentPlatform.getPlatform()),
      ...(currentPlatform.isMacOS() && defaults.useSystemSidebarMaterial
        ? {
            backgroundColor: '#00000000',
            transparent: true,
            vibrancy: 'sidebar' as const,
            visualEffectState: 'active' as const,
          }
        : {}),
      ...windowOptions,
      webPreferences: {
        preload: optionalWhenLazy(includePreload, () =>
          join(import.meta.dirname, '../preload/index.js')
        ),
        backgroundThrottling: false,
        transparent: optionalWhen(
          defaults.useSystemSidebarMaterial && currentPlatform.isMacOS(),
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
    if (!currentPlatform.isMacOS()) return

    window.setBackgroundColor('#00000000')
    window.setWindowButtonVisibility(true)
    window.setVibrancy('sidebar', { animationDuration: 0 })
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
    if (this.options.isShuttingDown()) return
    const window = await this.getOrCreateMainWindow()
    this.openWindow(window)
  }

  /**
   * 主窗口是否真的渲染出了内容。页面加载完成不代表界面出来了：渲染一抛错窗口就是一片空白，
   * 主进程这边什么都看不出来。启动烟测靠它把「窗口开了」和「界面出来了」分开。
   */
  public readonly confirmMainWindowRendered = async (timeoutMs = 10_000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const window = this.getAliveWindow(this.mainWindow)
      if (!window) return false
      try {
        if (await window.webContents.executeJavaScript(MainWindowRenderedProbe, true)) return true
      } catch (error) {
        this.windowLog.caught('main window render probe failed', error)
        return false
      }
      await TimerScope.sleep(MainWindowRenderedPollMs, { label: 'main-window-render-probe' })
    }
    return false
  }

  /** 把主窗口切到指定 hash 路由，并确保窗口可见、聚焦。 */
  private async focusMainWindowAtHash(pagePath: string): Promise<void> {
    if (this.options.isShuttingDown()) return
    const window = await this.getOrCreateMainWindow()
    if (this.options.isShuttingDown()) return

    try {
      await window.webContents.executeJavaScript(
        `window.location.hash = ${JSON.stringify(pagePath)}`,
        true
      )
    } catch (error) {
      this.windowLog.caught('main window page navigation failed', error)
    }

    this.openWindow(window)
  }

  /** 控制新窗口打开策略：只允许受限的内部 portal 弹窗，其余 URL 交给系统浏览器。 */
  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.on('did-create-window', (childWindow, details) => {
      if (resolveInternalPopoutWindowKind(details) !== 'command-console') return

      const ownerWebContentsId = window.webContents.id
      this.commandConsoleWindows.register(ownerWebContentsId, childWindow)
    })

    window.webContents.setWindowOpenHandler((details) => {
      if (this.options.isShuttingDown()) return { action: 'deny' }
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
      else
        this.windowLog.warn('blocked external open with disallowed protocol', { url: details.url })
      return { action: 'deny' }
    })
  }

  /** portal 子窗只负责展示父 renderer 的 React 子树，不加载 preload 或第二套应用运行时。 */
  private getInternalPopoutWindowOptions(
    kind: InternalPopoutWindowKind
  ): Electron.BrowserWindowConstructorOptions {
    const windowOptions = InternalPopoutWindowSizes[kind]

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
        this.windowLog.warn('blocked unexpected embedded browser initial src', { src })
        return
      }

      // about:blank 只是让 Electron 建出页面的占位，不真加载：加载过页面的 webContents 不能再
      // 恢复导航历史，页面交给浏览器运行时接管后，由它恢复上次的前进后退历史或按站点打开。
      delete params.src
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
      join(import.meta.dirname, '../renderer/index.html'),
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
    if (this.options.isShuttingDown() || window.isDestroyed()) return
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
  ): boolean => this.commandConsoleWindows.focus(event.sender.id)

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

  /** macOS Dock 激活但没有窗口时需要重新拉起主窗口；浏览器后台页面不算。 */
  private readonly handleAppActivate = (): void => {
    if (this.options.isShuttingDown()) return
    if (isEmpty(listAppWindows())) {
      void this.createMainWindow().catch((error) => {
        this.windowLog.caught('main window recreate failed', error)
      })
    }
  }
}

export { WindowManager }
