import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'path'
import { electronApp, is } from '@electron-toolkit/utils'
import { IpcChannel } from '@shared/constants/ipc'

import { createElectronFileLogTransport } from './ElectronFileLogTransport'
import { MainProcessComposition } from './MainProcessComposition'
import { MainProcessServices } from './MainProcessServices'
import { storagePathService } from '../storage/core/PathService'

const log = Log.tag('Main')

class MainProcessBootstrap {
  private mainProcessServices: MainProcessServices | null = null
  private mainWindow: BrowserWindow | null = null
  private isQuitting = false
  private hasStarted = false

  async start(): Promise<void> {
    if (this.hasStarted) return

    this.hasStarted = true
    this.registerProcessLifecycleHandlers()

    try {
      await app.whenReady()
      this.configureMainLogging()
      this.configureApplicationMetadata()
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
  }

  private configureMainLogging(): void {
    Log.configure({
      appName: 'VelarOS Desktop',
      serviceName: 'main',
      environment: is.dev ? 'development' : 'production',
      platform: 'electron-main',
    })
    app.setAppLogsPath()
    Log.tryAddTransport(
      createElectronFileLogTransport({
        filePath: storagePathService.getMainLogPath(),
      })
    )
  }

  private configureApplicationMetadata(): void {
    electronApp.setAppUserModelId('com.velaros.desktop')
    log.info('app ready', { version: app.getVersion(), platform: process.platform })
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
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
      },
    })

    this.mainWindow = window
    this.registerMainWindowLifecycle(window)
    this.configureExternalNavigation(window)
    await this.loadMainWindowContent(window)

    return window
  }

  private registerMainWindowLifecycle(window: BrowserWindow): void {
    window.on('ready-to-show', () => {
      window.show()
    })

    window.on('closed', () => {
      if (this.mainWindow === window) {
        this.mainWindow = null
      }
    })
  }

  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler((details) => {
      shell.openExternal(details.url)
      return { action: 'deny' }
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
    if (process.platform !== 'darwin') {
      app.quit()
    }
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
