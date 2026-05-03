import { app, BrowserWindow, ipcMain, session, shell, systemPreferences } from 'electron'
import { join } from 'path'
import { electronApp, is } from '@electron-toolkit/utils'
import { IpcChannel } from '@shared/constants/ipc'
import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'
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
  private selfIterationParentWatchdog: NodeJS.Timeout | null = null
  private isQuitting = false
  private hasStarted = false

  async start(): Promise<void> {
    if (this.hasStarted) return

    this.hasStarted = true
    this.configureSelfIterationTargetDebugging()
    this.configureApplicationPaths()
    this.registerProcessLifecycleHandlers()

    try {
      await app.whenReady()
      this.configureSelfIterationTargetBackgroundMode()
      this.configureMainLogging()
      this.configureApplicationMetadata()
      this.configureMediaPermissions()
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

  private configureSelfIterationTargetDebugging(): void {
    if (process.env['VELAROS_SELF_ITERATION_TARGET'] !== '1') {
      return
    }

    const port = process.env['VELAROS_SELF_ITERATION_REMOTE_DEBUGGING_PORT']?.trim()
    if (!port || !/^\d+$/.test(port)) {
      return
    }

    app.commandLine.appendSwitch('remote-debugging-port', port)
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
    app.commandLine.appendSwitch('remote-allow-origins', `http://127.0.0.1:${port}`)
  }

  private isSelfIterationTargetInstance(): boolean {
    return process.env['VELAROS_SELF_ITERATION_TARGET'] === '1'
  }

  private shouldShowMainWindow(): boolean {
    return (
      !this.isSelfIterationTargetInstance() ||
      process.env['VELAROS_SELF_ITERATION_TARGET_VISIBLE'] === '1'
    )
  }

  private configureSelfIterationTargetBackgroundMode(): void {
    if (!this.isSelfIterationTargetInstance()) {
      return
    }

    this.startSelfIterationParentWatchdog()
    if (!this.shouldShowMainWindow()) {
      app.dock?.hide()
    }
  }

  private startSelfIterationParentWatchdog(): void {
    const parentPid = Number(process.env['VELAROS_SELF_ITERATION_PARENT_PID'])
    if (!Number.isInteger(parentPid) || parentPid <= 0) {
      log.warn('self-iteration target missing parent pid; watchdog disabled')
      return
    }

    this.selfIterationParentWatchdog = setInterval(() => {
      try {
        process.kill(parentPid, 0)
      } catch {
        log.warn('self-iteration parent process is gone; target exiting', { parentPid })
        void this.shutdown(0)
      }
    }, 2_500)
    this.selfIterationParentWatchdog.unref?.()
  }

  private configureMainLogging(): void {
    app.setName(AppDisplayName)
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

  private configureMediaPermissions(): void {
    session.defaultSession.setPermissionCheckHandler(
      (webContents, permission, requestingOrigin, details) => {
        if (permission !== 'media') {
          return false
        }

        return this.canGrantAudioMediaPermission(webContents, {
          isMainFrame: details.isMainFrame,
          mediaType: details.mediaType,
          requestingOrigin,
          requestingUrl: details.requestingUrl,
          securityOrigin: details.securityOrigin,
        })
      }
    )

    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        if (permission !== 'media') {
          callback(false)
          return
        }

        const mediaDetails = details as Electron.MediaAccessPermissionRequest
        const mediaTypes = mediaDetails.mediaTypes ?? []
        const requestsOnlyAudio =
          !mediaTypes.includes('video') && (mediaTypes.length === 0 || mediaTypes.includes('audio'))

        if (
          !requestsOnlyAudio ||
          !this.canGrantAudioMediaPermission(webContents, {
            isMainFrame: mediaDetails.isMainFrame,
            mediaType: 'audio',
            requestingOrigin: mediaDetails.securityOrigin,
            requestingUrl: mediaDetails.requestingUrl,
            securityOrigin: mediaDetails.securityOrigin,
          })
        ) {
          callback(false)
          return
        }

        void this.resolveMicrophoneSystemAccess()
          .then(callback)
          .catch((error) => {
            log.caught('microphone permission resolution failed', error)
            callback(false)
          })
      }
    )
  }

  private canGrantAudioMediaPermission(
    webContents: Electron.WebContents | null,
    details: {
      isMainFrame?: boolean
      mediaType?: 'video' | 'audio' | 'unknown'
      requestingOrigin?: string
      requestingUrl?: string
      securityOrigin?: string
    }
  ): boolean {
    if (!webContents || webContents.isDestroyed() || webContents.getType() !== 'window') {
      return false
    }

    if (details.isMainFrame === false || details.mediaType !== 'audio') {
      return false
    }

    const owner = BrowserWindow.fromWebContents(webContents)
    if (
      !owner ||
      (this.mainWindow && owner !== this.mainWindow && owner.getParentWindow() !== this.mainWindow)
    ) {
      return false
    }

    return [
      details.requestingOrigin,
      details.securityOrigin,
      details.requestingUrl,
      webContents.getURL(),
    ].some((candidate) => this.isTrustedAppRendererUrl(candidate))
  }

  private isTrustedAppRendererUrl(rawUrl?: string): boolean {
    if (!rawUrl) {
      return false
    }

    if (rawUrl === 'about:blank' || rawUrl.startsWith('file://')) {
      return true
    }

    const rendererUrl = process.env['ELECTRON_RENDERER_URL']
    if (!rendererUrl) {
      return false
    }

    try {
      return new URL(rawUrl).origin === new URL(rendererUrl).origin
    } catch {
      return false
    }
  }

  private async resolveMicrophoneSystemAccess(): Promise<boolean> {
    if (process.platform !== 'darwin' && process.platform !== 'win32') {
      return true
    }

    const status = systemPreferences.getMediaAccessStatus('microphone')

    if (status === 'granted') {
      return true
    }

    if (status === 'denied' || status === 'restricted') {
      log.warn('microphone access blocked by operating system', { status })
      return false
    }

    if (process.platform === 'darwin' && status === 'not-determined') {
      return systemPreferences.askForMediaAccess('microphone')
    }

    return status === 'unknown' || process.platform === 'win32'
  }

  private registerReadyHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
    ipcMain.handle(IpcChannel.App_GetVersion, this.handleGetVersion)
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
      skipTaskbar: this.isSelfIterationTargetInstance(),
      paintWhenInitiallyHidden: true,
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        webviewTag: true,
        backgroundThrottling: !this.isSelfIterationTargetInstance(),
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

  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler((details) => {
      if (details.frameName === BrowserChatPopoutWindowFrameName && details.url === 'about:blank') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: window,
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
    if (this.selfIterationParentWatchdog) {
      clearInterval(this.selfIterationParentWatchdog)
      this.selfIterationParentWatchdog = null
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
}

export { MainProcessBootstrap }
