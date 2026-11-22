import { join } from 'node:path'

import { is } from '@electron-toolkit/utils'
import { IpcChannel } from '@velaros/ipc'
import { app, BrowserWindow, nativeImage, screen, shell } from 'electron'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { optionalWhen, optionalWhenLazy } from '@velaros-ai/velaros/core/utils/optionalWhen'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import productionAppIconPath from '../../../renderer/public/velaros-icon.png?asset'
import developmentAppIconPath from '../../../renderer/public/velaros-icon-dev.png?asset'
import { resolveBrowserWindowPlacement } from '../../domain/rules/BrowserWindowPlacement'
import {
  type InternalPopoutWindowKind,
  resolveAllowedExternalUrl,
  resolveInternalPopoutWindowKind,
  resolveManagedWindowFrameOptions,
} from '../../domain/rules/WindowPolicy'
import { IpcEndpoint } from '../ipc/IpcEndpoint'

import { BrowserSessionWindows } from './BrowserSessionWindows'
import { CommandConsoleWindows } from './CommandConsoleWindows'
import { pickDirectory } from './native'
import { tagVelarWindow } from './WindowIdentity'

type ManagedWindowOptions = Electron.BrowserWindowConstructorOptions & {
  showWhenReady?: boolean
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
const ApplicationIconPath = app.isPackaged ? productionAppIconPath : developmentAppIconPath
/** 渲染入口把界面挂在 `#root` 上；渲染抛错时 React 会把整棵树卸掉，这里就是空的。 */
const MainWindowRenderedProbe = `(document.querySelector('#root')?.childElementCount ?? 0) > 0`
const MainWindowRenderedPollMs = 100
/** portal 子窗的初始尺寸与下限；标题由 renderer 写进去之前先用这里的。 */
const InternalPopoutWindowSizes: Record<
  InternalPopoutWindowKind,
  Pick<
    Electron.BrowserWindowConstructorOptions,
    'width' | 'height' | 'minWidth' | 'minHeight' | 'title'
  >
> = {
  'command-console': { width: 720, height: 600, minWidth: 480, minHeight: 320, title: 'Console' },
}

class WindowManager extends IpcEndpoint {
  private readonly DEFAULT_VELAROS_WINDOW_SIZE = { width: 1280, height: 820 } as const
  private readonly DEFAULT_MAIN_WINDOW_MIN_SIZE = { minWidth: 288 } as const

  private readonly windowLog = Log.tag('MainWindow')
  /** Desktop 主窗口：聊天、任务、归档与设置。 */
  private mainWindow: Nullable<BrowserWindow> = null
  public readonly browserPages: BrowserSessionWindows
  /** `window.open` 创建的命令台子窗，按发起它的 renderer webContents 归属。 */
  private readonly commandConsoleWindows = new CommandConsoleWindows()
  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  constructor(private readonly options: WindowManagerOptions) {
    super()
    this.browserPages = new BrowserSessionWindows({
      isShuttingDown: options.isShuttingDown,
      createWindow: (windowOptions) => this.createManagedWindow(windowOptions),
      placement: () => {
        const desktop = this.getAliveWindow(this.mainWindow)?.getBounds() ?? null
        const display = desktop ? screen.getDisplayMatching(desktop) : screen.getPrimaryDisplay()
        const others = screen.getAllDisplays().filter(({ id }) => id !== display.id)
        return resolveBrowserWindowPlacement(
          display.workArea,
          desktop,
          others.map(({ workArea }) => workArea)
        )
      },
    })
  }

  /** 注册窗口相关 IPC handler。 */
  protected registerHandlers(): void {
    this.handleResult(IpcChannel.System_PickDirectory, () => pickDirectory())
    this.handleRaw(IpcChannel.App_FocusCommandConsoleWindow, this.handleFocusCommandConsoleWindow)
  }

  /** 注册 app 级窗口事件：快捷键安装与 macOS Dock 激活补窗。 */
  public registerAppHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
  }

  /** 应用仍持有全部服务时保存并关闭主窗口。 */
  public readonly requestMainWindowClose = (): Promise<void> =>
    this.closeWindow(this.getAliveWindow(this.mainWindow))

  private closeWindow(window: Nullable<BrowserWindow>): Promise<void> {
    if (!window || window.isDestroyed()) return Promise.resolve()
    const contents = window.webContents
    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        window.removeListener('closed', closed)
        contents.removeListener('will-prevent-unload', allowUnload)
      }
      const closed = (): void => {
        cleanup()
        resolve()
      }
      const allowUnload = (event: Electron.Event): void => {
        // Electron 在此事件中通过 preventDefault 允许卸载，不取消用户退出。
        event.preventDefault()
      }
      window.once('closed', closed)
      contents.on('will-prevent-unload', allowUnload)
      try {
        window.close()
      } catch (error) {
        cleanup()
        reject(error)
      }
    })
  }

  /** close() 只发起关窗；等待 closed 才能确认 renderer 的 beforeunload 同步落盘已结束。 */
  public readonly closeAllWindows = async (): Promise<void> => {
    await Promise.all(BrowserWindow.getAllWindows().map((window) => this.closeWindow(window)))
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
        onCreated: (window) => {
          tagVelarWindow(window, 'main')
          this.mainWindow = window
          ownerContentsId = window.webContents.id
          this.installMainWindowDiagnostics(window)
          window.on('close', (event) => {
            // macOS 普通关窗仍保留应用；其它平台由同一退出 owner 先收保存回执。
            if (this.options.isShuttingDown() || currentPlatform.isMacOS()) return
            event.preventDefault()
            app.quit()
          })
        },
        onClosed: (window) => {
          if (this.mainWindow === window) {
            this.mainWindow = null
            this.commandConsoleWindows.releaseOwner(ownerContentsId)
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
    window.once('closed', () => onClosed?.(window))
    try {
      if (defaults.useSystemSidebarMaterial) this.applySystemSidebarMaterial(window)
      onCreated?.(window)
      window.on('ready-to-show', () => {
        if (this.options.isShuttingDown()) return
        if (showWhenReady) window.show()
      })
      this.configureExternalNavigation(window)
      await this.loadRendererRoute(window, rendererRoute)
      return window
    } catch (error) {
      // 创建失败也必须走 closed 回收登记，后续调用才能重新创建真正可用的窗口。
      if (!window.isDestroyed()) window.destroy()
      throw error
    }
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

  /** 主窗口可能被用户关闭；需要跳转时先复用现有窗口，否则重新创建。 */
  private async getOrCreateMainWindow(): Promise<BrowserWindow> {
    return this.getAliveWindow(this.mainWindow) ?? this.createMainWindow()
  }

  /** hook 控制面 navigate_page 用的公开导航入口（路由已在 gateway 侧按白名单校验）。 */
  public readonly focusMainWindowAtPagePath = async (pagePath: string): Promise<void> => {
    if (this.options.isShuttingDown()) return
    const window = await this.getOrCreateMainWindow()
    if (this.options.isShuttingDown()) return
    await window.webContents.executeJavaScript(
      `window.location.hash = ${JSON.stringify(pagePath)}`,
      true
    )
    this.openWindow(window)
  }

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
  }

  /** macOS Dock 激活时独立浏览器不能代替主窗口。 */
  private readonly handleAppActivate = (): void => {
    if (this.options.isShuttingDown()) return
    if (!this.getAliveWindow(this.mainWindow)) {
      void this.createMainWindow().catch((error) => {
        this.windowLog.caught('main window recreate failed', error)
      })
    }
  }
}

export { WindowManager }
