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

class MainProcessBootstrap {
  private mainProcessServices: MainProcessServices | null = null
  private mainWindow: BrowserWindow | null = null
  private workbenchWindows = new Map<string, BrowserWindow>()
  private runtimeTargetParentWatchdog: NodeJS.Timeout | null = null
  private isQuitting = false
  private hasStarted = false

  async start(): Promise<void> {
    if (this.hasStarted) return

    this.hasStarted = true
    this.configureRuntimeTargetDebugging()
    this.configureApplicationPaths()
    this.registerProcessLifecycleHandlers()

    try {
      await app.whenReady()
      this.configureRuntimeTargetBackgroundMode()
      this.configureMainLogging()
      this.configureApplicationMetadata()
      this.configureRendererPermissions()
      this.registerReadyHandlers()
      await this.initializeMainProcessServices()
      await this.createMainWindow()
    } catch (error) {
      log.caught('main bootstrap failed', error)
      await this.shutdown(1)
    }
  }

  private registerProcessLifecycleHandlers(): void {
    app.on('before-quit', this.handleBeforeQuit)
    app.on('window-all-closed', this.handleWindowAllClosed)
    process.once('SIGINT', this.handleTerminationSignal)
    process.once('SIGTERM', this.handleTerminationSignal)
    process.once('SIGHUP', this.handleTerminationSignal)
  }

  private configureApplicationPaths(): void {
    app.setName(AppDisplayName)
    app.setPath('userData', storagePathService.getElectronUserDataDir())
  }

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

  private isRuntimeTargetInstance(): boolean {
    return (
      process.env['VELAROS_SELF_ITERATION_TARGET'] === '1' ||
      process.env['VELAROS_RUNTIME_TARGET'] === '1'
    )
  }

  private shouldShowMainWindow(): boolean {
    return (
      !this.isRuntimeTargetInstance() ||
      process.env['VELAROS_SELF_ITERATION_TARGET_VISIBLE'] === '1' ||
      process.env['VELAROS_RUNTIME_TARGET_VISIBLE'] === '1'
    )
  }

  private configureRuntimeTargetBackgroundMode(): void {
    if (!this.isRuntimeTargetInstance()) {
      return
    }

    this.startRuntimeTargetParentWatchdog()
    if (!this.shouldShowMainWindow()) {
      app.dock?.hide()
    }
  }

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

  private configureApplicationMetadata(): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    log.info('app ready', {
      version: app.getVersion(),
      platform: platformCompatibility.getPlatform(),
    })
  }

  private configureRendererPermissions(): void {
    session.defaultSession.setPermissionCheckHandler(() => true)
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(true)
    })
  }

  private registerReadyHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
    ipcMain.handle(IpcChannel.App_GetVersion, this.handleGetVersion)
    ipcMain.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    ipcMain.handle(IpcChannel.App_OpenWorkbenchWindow, this.handleOpenWorkbenchWindow)
  }

  private async initializeMainProcessServices(): Promise<void> {
    const services = new MainProcessServices(new MainProcessComposition())
    this.mainProcessServices = services

    await services.warmup()
    services.registerHandlers()
  }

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

  private getWorkbenchWindowTitle(projectName?: string | null): string {
    const title = typeof projectName === 'string' ? projectName.trim() : ''
    return title || 'VelarOS Workbench'
  }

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

  private async getOrCreateMainWindow(): Promise<BrowserWindow> {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow
    }

    return this.createMainWindow()
  }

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

  private configureEmbeddedWebviews(window: BrowserWindow): void {
    window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = typeof params.src === 'string' ? params.src : ''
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

  private async loadMainWindowContent(window: BrowserWindow): Promise<void> {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      await window.loadURL(process.env['ELECTRON_RENDERER_URL'])
      return
    }

    await window.loadFile(join(__dirname, '../renderer/index.html'))
  }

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

  private async shutdown(exitCode: number): Promise<void> {
    if (this.isQuitting) return

    this.isQuitting = true
    if (this.runtimeTargetParentWatchdog) {
      clearInterval(this.runtimeTargetParentWatchdog)
      this.runtimeTargetParentWatchdog = null
    }

    try {
      this.mainProcessServices?.dispose()
    } catch (error) {
      log.caught('main services dispose failed', error)
    }

    try {
      await Log.dispose()
    } finally {
      app.exit(exitCode)
    }
  }

  private readonly handleBeforeQuit = (event: Electron.Event): void => {
    if (this.isQuitting) return

    event.preventDefault()
    void this.shutdown(0)
  }

  private readonly handleWindowAllClosed = (): void => {
    platformCompatibility.handleAllWindowsClosed(() => app.quit())
  }

  private readonly handleTerminationSignal = (): void => {
    void this.shutdown(0)
  }

  private readonly handleBrowserWindowCreated = (
    _: Electron.Event,
    window: BrowserWindow
  ): void => {
    this.watchWindowShortcuts(window)
  }

  private readonly handleAppActivate = (): void => {
    if (!BrowserWindow.getAllWindows().length) {
      void this.createMainWindow().catch((error) => {
        log.caught('main window recreate failed', error)
      })
    }
  }

  private readonly handleGetVersion = (): string => app.getVersion()

  private readonly handleOpenChatWindow = async (): Promise<void> => {
    await this.focusMainWindowAtHash('/chat')
  }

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
