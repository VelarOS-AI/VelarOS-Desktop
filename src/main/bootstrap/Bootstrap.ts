import { join } from 'node:path'

import { electronApp, is } from '@electron-toolkit/utils'
import { app, BrowserWindow, nativeImage, session, shell } from 'electron'

import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'
import { IpcChannel } from '@velaros/ipc'
import { airJellyGatewayClient } from '@velaros/model-runtime'

import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'
import type { AppOpenWorkbenchWindowRequest } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import appIconPath from '../../renderer/public/velaros-icon.png?asset'
import { typedIpc } from '../ipc/TypedIpc'
import { storagePathService } from '../storage/core/PathService'
import {
  DEFAULT_AUX_WINDOW_SIZE,
  DEFAULT_VELAROS_WINDOW_SIZE,
  DEFAULT_WORKSPACE_WINDOW_SIZE,
} from '../window/vscodeDefaultWindowSizes'

import { createBackendLogNotificationTransport } from './BackendLogNotification'
import { MainComposition } from './Composition'
import { createFileLogTransport, resolveMainLogLevel } from './FileLog'
import { MainServices } from './Services'

const log = Log.tag('Main')
const AppDisplayName = 'VelarOS Desktop'

type ManagedWindowOptions = Electron.BrowserWindowConstructorOptions & {
  allowEmbeddedWebviews?: boolean
  showWhenReady?: boolean | (() => boolean)
  rendererRoute?: string
  onCreated?: (window: BrowserWindow) => void
  onClosed?: (window: BrowserWindow) => void
}

type WindowDefaultsOptions = {
  includePreload?: boolean
}

/**
 * Electron 主进程启动器。
 *
 * 这个类是 src/main 的第一条执行主线：
 * 1. 进程刚启动时先配置路径、日志、调试端口和退出信号。
 * 2. Electron app ready 后组装所有后端服务并注册 IPC。
 * 3. 创建主窗口/Workbench 独立窗口，并统一处理窗口安全策略。
 * 4. 退出时反向释放服务、浏览器会话和日志传输。
 */
class MainBootstrap {
  /** 主进程服务聚合器；ready 后创建，退出时统一 dispose。 */
  private mainProcessServices: Nullable<MainServices> = null
  /** 默认聊天/设置/Workbench 容器窗口。 */
  private mainWindow: Nullable<BrowserWindow> = null
  /** Standalone Workbench 窗口按 projectId 复用，避免同项目打开多个编辑器窗口。 */
  private workbenchWindows = new Map<string, BrowserWindow>()
  /** 独立 Light 文件窗口；所有非 Workbench 文件打开都汇入这个窗口的 tab。 */
  private lightWindow: Nullable<BrowserWindow> = null
  /** Light 窗口当前已请求打开的文件列表；renderer 初次加载时用它恢复 tab。 */
  private lightWindowFilePaths: Set<string> = new Set()
  /** 自迭代/runtime target 子进程用来监听父进程是否还活着。 */
  private runtimeTargetParentWatchdog: Nullable<TimerLease> = null
  private readonly timers = new TimerScope({ name: 'MainBootstrap' })
  /** 防止 before-quit、信号和异常路径重复执行 shutdown。 */
  private isQuitting = false
  /** 防止 start() 被重复调用导致 IPC handler / window 重复注册。 */
  private hasStarted = false
  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  /**
   * 启动主流程。
   *
   * 注意：Electron app ready 之前只能做命令行开关、路径和进程事件绑定；
   * 需要 Electron session/window 的工作必须放在 app.whenReady() 之后。
   */
  public async start(): Promise<void> {
    if (this.hasStarted) return

    this.hasStarted = true
    // runtime target 的 remote debugging 端口必须在 Chromium 初始化前写入命令行。
    this.configureRuntimeTargetDebugging()
    this.configureApplicationPaths()
    this.registerProcessLifecycleHandlers()

    try {
      await app.whenReady()
      // app ready 后再进入真正的服务、IPC、窗口创建阶段。
      this.configureRuntimeTargetBackgroundMode()
      this.configureMainLogging()
      this.configureApplicationMetadata()
      this.configureModelRuntimeHost()
      this.configureRendererPermissions()
      this.registerReadyHandlers()
      // TODO[主链路-02]: Electron ready 后进入后端正式入口；这里会创建 ExecutionRuntime/AgentRunner，并注册 chat:send 等 IPC handler。
      await this.initializeMainServices()
      await this.createMainWindow()
    } catch (error) {
      log.caught('main bootstrap failed', error)
      await this.shutdown(1)
    }
  }

  /** 绑定应用和进程级生命周期事件，所有退出入口最后都会收敛到 shutdown()。 */
  private registerProcessLifecycleHandlers(): void {
    app.on('before-quit', this.handleBeforeQuit)
    app.on('window-all-closed', this.handleWindowAllClosed)
    process.once('SIGINT', this.handleTerminationSignal)
    process.once('SIGTERM', this.handleTerminationSignal)
    process.once('SIGHUP', this.handleTerminationSignal)
  }

  /** 固定应用显示名和 userData 目录，避免 Electron 默认写到不可控位置。 */
  private configureApplicationPaths(): void {
    app.setName(AppDisplayName)
    app.setPath('userData', storagePathService.getElectronUserDataDir())
  }

  /** runtime target 是被主程序拉起的受控实例，需要按环境变量开启 CDP 调试端口。 */
  private configureRuntimeTargetDebugging(): void {
    if (!this.isRuntimeTargetInstance()) {
      return
    }

    const port = (
      process.env['VELAROS_SELF_ITERATION_REMOTE_DEBUGGING_PORT'] ||
      process.env['VELAROS_RUNTIME_TARGET_REMOTE_DEBUGGING_PORT']
    )?.trim()
    if (!port || !/^\d+$/.test(port)) {
      return
    }

    app.commandLine.appendSwitch('remote-debugging-port', port)
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
    app.commandLine.appendSwitch('remote-allow-origins', `http://127.0.0.1:${port}`)
  }

  /** 判断当前进程是不是自迭代或 runtime target 子实例。 */
  private isRuntimeTargetInstance(): boolean {
    return (
      process.env['VELAROS_SELF_ITERATION_TARGET'] === '1' ||
      process.env['VELAROS_RUNTIME_TARGET'] === '1'
    )
  }

  /** 子实例默认在后台运行，只有显式要求可见时才显示窗口。 */
  private shouldShowMainWindow(): boolean {
    return (
      !this.isRuntimeTargetInstance() ||
      process.env['VELAROS_SELF_ITERATION_TARGET_VISIBLE'] === '1' ||
      process.env['VELAROS_RUNTIME_TARGET_VISIBLE'] === '1'
    )
  }

  /** 给 runtime target 安装父进程看门狗，并在隐藏模式下收起 Dock。 */
  private configureRuntimeTargetBackgroundMode(): void {
    if (!this.isRuntimeTargetInstance()) {
      return
    }

    this.startRuntimeTargetParentWatchdog()
    if (!this.shouldShowMainWindow()) {
      app.dock?.hide()
    }
  }

  /** 父进程消失时自动退出子实例，防止后台残留进程继续占用端口/文件。 */
  private startRuntimeTargetParentWatchdog(): void {
    const parentPid = Number(
      process.env['VELAROS_SELF_ITERATION_PARENT_PID'] ||
        process.env['VELAROS_RUNTIME_TARGET_PARENT_PID']
    )
    if (!Number.isInteger(parentPid) || parentPid <= 0) {
      log.warn('runtime target missing parent pid; watchdog disabled')
      return
    }

    this.runtimeTargetParentWatchdog = this.timers.every(
      2_500,
      () => {
        try {
          process.kill(parentPid, 0)
        } catch {
          log.warn('runtime target parent process is gone; target exiting', { parentPid })
          void this.shutdown(0)
        }
      },
      { unref: true }
    )
  }

  /** 初始化日志系统：开发模式全量落文件，生产模式只保留高风险日志。 */
  private configureMainLogging(): void {
    const logLevel = resolveMainLogLevel(is.dev)
    Log.configure({
      appName: AppDisplayName,
      serviceName: 'main',
      environment: is.dev ? 'development' : 'production',
      platform: 'electron-main',
      level: logLevel,
    })
    const logsDir = storagePathService.getLogsDir()
    app.setAppLogsPath(logsDir)
    const mainLogPath = storagePathService.getMainLogPath()
    Log.tryAddTransport(
      createFileLogTransport({
        filePath: mainLogPath,
        minLevel: logLevel,
        accepts: (record) => record.kind === 'message',
      })
    )
    if (is.dev) {
      Log.tryAddTransport(createBackendLogNotificationTransport())
    }
    log.info('file logging enabled', { path: mainLogPath, level: logLevel })
  }

  /** 写入平台元信息，主要用于 Windows AppUserModelId 和启动日志。 */
  private configureApplicationMetadata(): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    app.dock?.setIcon(this.getApplicationIcon())
    log.info('app ready', {
      version: app.getVersion(),
      platform: platformCompatibility.getPlatform(),
    })
  }

  /** 给发布包注入 Desktop 宿主能力，避免 model-runtime 直接依赖 Electron。 */
  private configureModelRuntimeHost(): void {
    airJellyGatewayClient.configureHost({
      openExternal: (url) => shell.openExternal(url),
      getUserDataPath: () => app.getPath('userData'),
      getAppVersion: () => app.getVersion(),
    })
  }

  /** 当前桌面应用对内嵌浏览器/麦克风等能力采取信任本地 UI 的宽松策略。 */
  private configureRendererPermissions(): void {
    session.defaultSession.setPermissionCheckHandler(() => true)
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(true)
    })
  }

  /** app ready 后注册窗口级回调和跨进程 IPC 入口。 */
  private registerReadyHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
    typedIpc.main.handle(IpcChannel.App_GetVersion, this.handleGetVersion)
    typedIpc.main.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    typedIpc.main.handle(IpcChannel.App_OpenWorkbenchWindow, this.handleOpenWorkbenchWindow)
    typedIpc.main.handle(IpcChannel.App_GetLightOpenFiles, this.handleGetLightOpenFiles)
  }

  /** 创建 ServiceBundle，预热知识/记忆/工具，再注册各模块 IPC。 */
  private async initializeMainServices(): Promise<void> {
    const services = new MainServices(
      new MainComposition({
        openLightPath: this.openLightPath,
      })
    )
    this.mainProcessServices = services

    // TODO[主链路-03]: warmup 准备工具/知识/记忆，registerHandlers 将 renderer 的聊天请求接到主进程执行链路。
    await services.warmup()
    services.registerHandlers()
  }

  /** 创建主窗口；实际显示等待 renderer ready-to-show，避免用户看到白屏。 */
  private async createMainWindow(): Promise<BrowserWindow> {
    return this.createManagedWindow({
      ...DEFAULT_VELAROS_WINDOW_SIZE,
      skipTaskbar: this.isRuntimeTargetInstance(),
      webPreferences: {
        webviewTag: true,
        backgroundThrottling: !this.isRuntimeTargetInstance(),
      },
      allowEmbeddedWebviews: true,
      showWhenReady: () => this.shouldShowMainWindow(),
      onCreated: (window) => {
        this.mainWindow = window
      },
      onClosed: (window) => {
        if (this.mainWindow === window) {
          this.mainWindow = null
          this.mainProcessServices?.disposeBrowserSessions()
        }
      },
    })
  }

  /** Workbench 独立窗口标题优先使用项目名，没有项目名时使用默认标题。 */
  private getWorkbenchWindowTitle(projectName?: LooseOptional<string>): string {
    return projectName || 'VelarOS Workbench'
  }

  /** 创建带统一 Desktop 默认项的独立业务窗口。 */
  private async createManagedWindow({
    allowEmbeddedWebviews = false,
    showWhenReady = true,
    rendererRoute,
    onCreated,
    onClosed,
    ...windowOptions
  }: ManagedWindowOptions): Promise<BrowserWindow> {
    const window = new BrowserWindow(this.createWindowOptions(windowOptions))

    onCreated?.(window)
    window.on('ready-to-show', () => {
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

  private createWindowOptions(
    windowOptions: Electron.BrowserWindowConstructorOptions,
    defaults: WindowDefaultsOptions = {}
  ): Electron.BrowserWindowConstructorOptions {
    const includePreload = defaults.includePreload ?? true

    return {
      show: false,
      paintWhenInitiallyHidden: true,
      icon: this.getApplicationIcon(),
      titleBarStyle: 'hiddenInset',
      ...windowOptions,
      webPreferences: {
        preload: toOptional(includePreload ? join(__dirname, '../preload/index.js') : undefined),
        sandbox: false,
        backgroundThrottling: false,
        ...(windowOptions.webPreferences ?? {}),
      },
    }
  }

  /** 为指定项目创建 standalone Workbench 窗口。 */
  private async createWorkbenchWindow(
    projectId: string,
    projectName?: LooseOptional<string>
  ): Promise<BrowserWindow> {
    const rendererRoute = this.getWorkbenchRendererRoute(projectId)

    return this.createManagedWindow({
      ...DEFAULT_WORKSPACE_WINDOW_SIZE,
      minWidth: 1040,
      minHeight: 680,
      title: this.getWorkbenchWindowTitle(projectName),
      webPreferences: {
        webviewTag: true,
      },
      allowEmbeddedWebviews: true,
      rendererRoute,
      onCreated: (window) => this.workbenchWindows.set(projectId, window),
      onClosed: () => this.workbenchWindows.delete(projectId),
    })
  }

  /** 创建独立 Light 文件窗口。 */
  private async createLightWindow(): Promise<BrowserWindow> {
    return this.createManagedWindow({
      ...DEFAULT_AUX_WINDOW_SIZE,
      minWidth: 720,
      minHeight: 480,
      title: 'VelarOS Light',
      webPreferences: {
        webviewTag: false,
      },
      rendererRoute: '/light',
      onCreated: (window) => {
        this.lightWindow = window
      },
      onClosed: (window) => {
        if (this.lightWindow === window) {
          this.lightWindow = null
          this.lightWindowFilePaths.clear()
        }
      },
    })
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

  /** Light 文件窗口按应用维度复用，后续文件都追加为 tab。 */
  private async getOrCreateLightWindow(): Promise<BrowserWindow> {
    return this.getOrCreateWindow(this.lightWindow, () => this.createLightWindow())
  }

  private async getOrCreateWorkbenchWindow(
    projectId: string,
    projectName?: LooseOptional<string>
  ): Promise<BrowserWindow> {
    const window = this.getAliveWindow(this.workbenchWindows.get(projectId))
    if (window) {
      window.setTitle(this.getWorkbenchWindowTitle(projectName))
      return window
    }

    return this.createWorkbenchWindow(projectId, projectName)
  }

  /** 把主窗口切到指定 hash 路由，并确保窗口可见、聚焦。 */
  private async focusMainWindowAtHash(pagePath: string): Promise<void> {
    const window = await this.getOrCreateMainWindow()

    try {
      await window.webContents.executeJavaScript(
        `window.location.hash = ${JSON.stringify(pagePath)}`,
        true
      )
    } catch (error) {
      log.caught('main window page navigation failed', error)
    }

    if (window.isMinimized()) {
      window.restore()
    }
    if (!window.isVisible() && this.shouldShowMainWindow()) {
      window.show()
    }
    window.focus()
  }

  /** 控制新窗口打开策略：只允许内部聊天弹窗，其余 URL 交给系统浏览器。 */
  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler((details) => {
      const isChatPopout =
        details.frameName === BrowserChatPopoutWindowFrameName && details.url === 'about:blank'

      if (isChatPopout) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.createWindowOptions(
            {
              width: 480,
              height: 720,
              minWidth: 360,
              minHeight: 420,
              show: true,
              title: 'Current session chat',
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                backgroundThrottling: false,
              },
            },
            { includePreload: false }
          ),
        }
      }

      void shell.openExternal(details.url)
      return { action: 'deny' }
    })
  }

  /** 收紧 webview 权限，禁止外部页面携带 preload/node 权限进入 renderer。 */
  private configureEmbeddedWebviews(window: BrowserWindow): void {
    window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = params.src
      if (src && src !== 'about:blank') {
        event.preventDefault()
        log.warn('blocked unexpected embedded browser initial src', { src })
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
      route ? { hash: route } : undefined
    )
  }

  /** 使用 electron-vite 托管后的 PNG 作为系统窗口图标。 */
  private getApplicationIcon(): Electron.NativeImage {
    this.applicationIcon ||= nativeImage.createFromPath(appIconPath)
    return this.applicationIcon
  }

  /** Standalone Workbench 通过 hash query 携带 projectId，使 renderer 直接进入目标项目。 */
  private getWorkbenchRendererRoute(projectId: string): string {
    const searchParams = new URLSearchParams({
      standalone: '1',
      projectId,
    })

    return `/workbench?${searchParams.toString()}`
  }

  /** 统一处理窗口快捷键：生产禁用刷新，开发支持 F12 开关 DevTools。 */
  private watchWindowShortcuts(window: BrowserWindow): void {
    const { webContents } = window

    webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return

      if (!is.dev) {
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

  /** 主进程唯一退出通道：先停看门狗，再释放服务，最后 flush 日志并退出。 */
  private async shutdown(exitCode: number): Promise<void> {
    if (this.isQuitting) return

    this.isQuitting = true
    if (this.runtimeTargetParentWatchdog) {
      this.runtimeTargetParentWatchdog.cancel()
      this.runtimeTargetParentWatchdog = null
    }
    this.timers.dispose()

    try {
      await (this.mainProcessServices?.disposeAsync() ?? Promise.resolve())
    } catch (error) {
      log.caught('main services dispose failed', error)
    }

    try {
      await Log.dispose()
    } finally {
      // app.exit() 是硬退出，会立即 SIGKILL renderer 进程，导致：
      //   1. renderer 的 beforeunload 不触发
      //   2. Chromium localStorage 的异步 flush 被中断，磁盘上是旧数据
      //   3. 重启后 chat 回复丢失
      // exitCode=0 时改用 app.quit()：触发完整 graceful shutdown 序列
      //   (before-quit → window close → beforeunload → renderer gracefully exits
      //    → Chromium flush storage to disk → will-quit → quit)
      // 非零 exitCode（启动失败等异常路径）保留 app.exit() 快速退出。
      if (exitCode === 0) {
        app.quit()
      } else {
        app.exit(exitCode)
      }
    }
  }

  /** Electron 正常退出事件会被拦截，统一走 async shutdown 清理流程。 */
  private readonly handleBeforeQuit = (event: Electron.Event): void => {
    if (this.isQuitting) return

    event.preventDefault()
    void this.shutdown(0)
  }

  /** 不同平台窗口全关后的行为不同，交给平台兼容层处理。 */
  private readonly handleWindowAllClosed = (): void => {
    platformCompatibility.handleAllWindowsClosed(() => app.quit())
  }

  /** SIGINT/SIGTERM/SIGHUP 都视作正常终止请求。 */
  private readonly handleTerminationSignal = (): void => {
    void this.shutdown(0)
  }

  /** 每个新 BrowserWindow 都会安装同一套快捷键规则。 */
  private readonly handleBrowserWindowCreated = (
    _: Electron.Event,
    window: BrowserWindow
  ): void => {
    this.watchWindowShortcuts(window)
  }

  /** macOS Dock 激活但没有窗口时需要重新拉起主窗口。 */
  private readonly handleAppActivate = (): void => {
    if (BrowserWindow.getAllWindows().isEmpty) {
      void this.createMainWindow().catch((error) => {
        log.caught('main window recreate failed', error)
      })
    }
  }

  /** renderer 查询应用版本的轻量 IPC。 */
  private readonly handleGetVersion = (): string => app.getVersion()

  /** Light renderer 初次挂载时拉取主进程已收集的打开文件列表。 */
  private readonly handleGetLightOpenFiles = (): string[] => [...this.lightWindowFilePaths]

  /** renderer 请求打开聊天页时复用主窗口并切到 /chat。 */
  private readonly handleOpenChatWindow = async (): Promise<void> => {
    await this.focusMainWindowAtHash('/chat')
  }

  private openWindow(window: BrowserWindow): void {
    if (window.isMinimized()) {
      window.restore()
    }
    window.focus()
  }

  /** 系统 openPath 默认落到独立 Light 窗口；已存在则追加/激活同一窗口的 tab。 */
  private readonly openLightPath = async (path: string): Promise<void> => {
    this.lightWindowFilePaths.add(path)

    const window = await this.getOrCreateLightWindow()
    this.openWindow(window)

    if (this.getAliveWindow(this.lightWindow) && !window.webContents.isLoadingMainFrame()) {
      typedIpc.renderer.send(window.webContents, IpcChannel.App_LightOpenFile, path)
    }
  }

  /** renderer 请求打开 Workbench：有 projectId 走独立窗口，没有则回主窗口 Workbench 页。 */
  private readonly handleOpenWorkbenchWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request?: LooseOptional<AppOpenWorkbenchWindowRequest>
  ): Promise<void> => {
    const projectId = request?.projectId
    const projectName = request?.projectName

    if (!projectId) {
      await this.focusMainWindowAtHash('/workbench')
      return
    }

    const window = await this.getOrCreateWorkbenchWindow(projectId, projectName)
    this.openWindow(window)
  }
}

export { MainBootstrap }
