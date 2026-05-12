import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import { join } from 'path'
import { electronApp, is } from '@electron-toolkit/utils'
import { IpcChannel } from '@shared/constants/ipc'
import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'
import type { AppOpenWorkbenchWindowRequest } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { createElectronFileLogTransport } from './ElectronFileLogTransport'
import { MainProcessComposition } from './MainProcessComposition'
import { MainProcessServices } from './MainProcessServices'
import { storagePathService } from '../storage/core/PathService'

const log = Log.tag('Main')
const AppDisplayName = 'VelarOS Desktop'

/**
 * Electron 主进程启动器。
 *
 * 这个类是 src/main 的第一条执行主线：
 * 1. 进程刚启动时先配置路径、日志、调试端口和退出信号。
 * 2. Electron app ready 后组装所有后端服务并注册 IPC。
 * 3. 创建主窗口/Workbench 独立窗口，并统一处理窗口安全策略。
 * 4. 退出时反向释放服务、浏览器会话和日志传输。
 */
class MainProcessBootstrap {
  /** 主进程服务聚合器；ready 后创建，退出时统一 dispose。 */
  private mainProcessServices: MainProcessServices | null = null
  /** 默认聊天/设置/Workbench 容器窗口。 */
  private mainWindow: BrowserWindow | null = null
  /** Standalone Workbench 窗口按 projectId 复用，避免同项目打开多个编辑器窗口。 */
  private workbenchWindows = new Map<string, BrowserWindow>()
  /** 自迭代/runtime target 子进程用来监听父进程是否还活着。 */
  private runtimeTargetParentWatchdog: NodeJS.Timeout | null = null
  /** 防止 before-quit、信号和异常路径重复执行 shutdown。 */
  private isQuitting = false
  /** 防止 start() 被重复调用导致 IPC handler / window 重复注册。 */
  private hasStarted = false

  /**
   * 启动主流程。
   *
   * 注意：Electron app ready 之前只能做命令行开关、路径和进程事件绑定；
   * 需要 Electron session/window 的工作必须放在 app.whenReady() 之后。
   */
  async start(): Promise<void> {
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
      this.configureRendererPermissions()
      this.registerReadyHandlers()
      // TODO[主链路-02]: Electron ready 后进入后端正式入口；这里会创建 ExecutionRuntime/AgentRunner，并注册 chat:send 等 IPC handler。
      await this.initializeMainProcessServices()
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

    this.runtimeTargetParentWatchdog = setInterval(() => {
      try {
        process.kill(parentPid, 0)
      } catch {
        log.warn('runtime target parent process is gone; target exiting', { parentPid })
        void this.shutdown(0)
      }
    }, 2_500)
    this.runtimeTargetParentWatchdog.unref?.()
  }

  /** 初始化日志系统，并把 warn+ 级别主进程日志写入本地文件。 */
  private configureMainLogging(): void {
    Log.configure({
      appName: AppDisplayName,
      serviceName: 'main',
      environment: is.dev ? 'development' : 'production',
      platform: 'electron-main',
    })
    const logsDir = storagePathService.getLogsDir()
    app.setAppLogsPath(logsDir)
    const mainLogPath = storagePathService.getMainLogPath()
    Log.tryAddTransport(
      createElectronFileLogTransport({
        filePath: mainLogPath,
        minLevel: 'warn',
        accepts: (record) => record.kind === 'message',
      })
    )
    log.info('file logging enabled', { path: mainLogPath })
  }

  /** 写入平台元信息，主要用于 Windows AppUserModelId 和启动日志。 */
  private configureApplicationMetadata(): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    log.info('app ready', {
      version: app.getVersion(),
      platform: platformCompatibility.getPlatform(),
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
    ipcMain.handle(IpcChannel.App_GetVersion, this.handleGetVersion)
    ipcMain.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    ipcMain.handle(IpcChannel.App_OpenWorkbenchWindow, this.handleOpenWorkbenchWindow)
  }

  /** 创建 ServiceBundle，预热知识/记忆/工具，再注册各模块 IPC。 */
  private async initializeMainProcessServices(): Promise<void> {
    const services = new MainProcessServices(new MainProcessComposition())
    this.mainProcessServices = services

    // TODO[主链路-03]: warmup 准备工具/知识/记忆，registerHandlers 将 renderer 的聊天请求接到主进程执行链路。
    await services.warmup()
    services.registerHandlers()
  }

  /** 创建主窗口；实际显示等待 renderer ready-to-show，避免用户看到白屏。 */
  private async createMainWindow(): Promise<BrowserWindow> {
    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      show: false,
      skipTaskbar: this.isRuntimeTargetInstance(),
      paintWhenInitiallyHidden: true,
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        webviewTag: true,
        backgroundThrottling: !this.isRuntimeTargetInstance(),
      },
    })

    this.mainWindow = window
    this.registerMainWindowLifecycle(window)
    this.configureExternalNavigation(window)
    this.configureEmbeddedWebviews(window)
    await this.loadMainWindowContent(window)

    return window
  }

  /** 维护主窗口引用，并在关闭窗口时释放浏览器会话等窗口相关资源。 */
  private registerMainWindowLifecycle(window: BrowserWindow): void {
    window.on('ready-to-show', () => {
      if (this.shouldShowMainWindow()) {
        window.show()
      }
    })

    window.on('closed', () => {
      if (this.mainWindow === window) {
        this.mainWindow = null
        this.mainProcessServices?.disposeBrowserSessions()
      }
    })
  }

  /** Workbench 独立窗口标题优先使用项目名，没有项目名时使用默认标题。 */
  private getWorkbenchWindowTitle(projectName?: string | null): string {
    const title = typeof projectName === 'string' ? projectName.trim() : ''
    return title || 'VelarOS Workbench'
  }

  /** 为指定项目创建或恢复 standalone Workbench 窗口。 */
  private async createWorkbenchWindow(
    projectId: string,
    projectName?: string | null
  ): Promise<BrowserWindow> {
    const window = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 1040,
      minHeight: 680,
      show: false,
      paintWhenInitiallyHidden: true,
      title: this.getWorkbenchWindowTitle(projectName),
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        webviewTag: true,
        backgroundThrottling: false,
      },
    })

    this.workbenchWindows.set(projectId, window)
    window.on('ready-to-show', () => window.show())
    window.on('closed', () => {
      if (this.workbenchWindows.get(projectId) === window) {
        this.workbenchWindows.delete(projectId)
      }
    })
    this.configureExternalNavigation(window)
    this.configureEmbeddedWebviews(window)
    await this.loadWorkbenchWindowContent(window, projectId)

    return window
  }

  /** 主窗口可能被用户关闭；需要跳转时先复用现有窗口，否则重新创建。 */
  private async getOrCreateMainWindow(): Promise<BrowserWindow> {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow
    }

    return this.createMainWindow()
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
      if (details.frameName === BrowserChatPopoutWindowFrameName && details.url === 'about:blank') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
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
        }
      }

      shell.openExternal(details.url)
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
  private async loadMainWindowContent(window: BrowserWindow): Promise<void> {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      await window.loadURL(process.env['ELECTRON_RENDERER_URL'])
      return
    }

    await window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  /** Standalone Workbench 通过 hash query 携带 projectId，使 renderer 直接进入目标项目。 */
  private async loadWorkbenchWindowContent(
    window: BrowserWindow,
    projectId: string
  ): Promise<void> {
    const searchParams = new URLSearchParams({
      standalone: '1',
      projectId,
    })
    const workbenchHash = `/workbench?${searchParams.toString()}`

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      await window.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#${workbenchHash}`)
      return
    }

    await window.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: workbenchHash,
    })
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
      clearInterval(this.runtimeTargetParentWatchdog)
      this.runtimeTargetParentWatchdog = null
    }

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
    if (!BrowserWindow.getAllWindows().length) {
      void this.createMainWindow().catch((error) => {
        log.caught('main window recreate failed', error)
      })
    }
  }

  /** renderer 查询应用版本的轻量 IPC。 */
  private readonly handleGetVersion = (): string => app.getVersion()

  /** renderer 请求打开聊天页时复用主窗口并切到 /chat。 */
  private readonly handleOpenChatWindow = async (): Promise<void> => {
    await this.focusMainWindowAtHash('/chat')
  }

  /** renderer 请求打开 Workbench：有 projectId 走独立窗口，没有则回主窗口 Workbench 页。 */
  private readonly handleOpenWorkbenchWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request?: AppOpenWorkbenchWindowRequest
  ): Promise<void> => {
    const projectId = typeof request?.projectId === 'string' ? request.projectId.trim() : ''
    const projectName = typeof request?.projectName === 'string' ? request.projectName.trim() : ''

    if (!projectId) {
      await this.focusMainWindowAtHash('/workbench')
      return
    }

    const existingWindow = this.workbenchWindows.get(projectId)
    if (existingWindow && !existingWindow.isDestroyed()) {
      existingWindow.setTitle(this.getWorkbenchWindowTitle(projectName))
      if (existingWindow.isMinimized()) {
        existingWindow.restore()
      }
      existingWindow.focus()
      return
    }

    await this.createWorkbenchWindow(projectId, projectName)
  }
}

export { MainProcessBootstrap }
