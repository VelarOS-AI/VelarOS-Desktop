import electron from 'electron'
import { AppError } from '@shared/error'
import { BrowserDiagnosticsRecorder } from './BrowserDiagnosticsRecorder'
import { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  DEFAULT_BROWSER_VIEWPORT,
  type BrowserSession,
  type ElectronBrowserRuntimeOptions,
} from './BrowserRuntimeTypes'

interface BrowserSessionManagerOptions {
  diagnostics: BrowserDiagnosticsRecorder
  pageWaiter: BrowserPageWaiter
  normalizeUrl: (rawUrl: string) => string
  callbacks?: ElectronBrowserRuntimeOptions
}

class BrowserSessionManager {
  private readonly sessions = new Map<string, BrowserSession>()
  private readonly diagnostics: BrowserDiagnosticsRecorder
  private readonly pageWaiter: BrowserPageWaiter
  private readonly normalizeUrl: (rawUrl: string) => string
  private readonly log = Log.tag('BrowserSessionManager')
  private callbacks: ElectronBrowserRuntimeOptions

  constructor(options: BrowserSessionManagerOptions) {
    this.diagnostics = options.diagnostics
    this.pageWaiter = options.pageWaiter
    this.normalizeUrl = options.normalizeUrl
    this.callbacks = options.callbacks ?? {}
  }

  setCallbacks(callbacks: ElectronBrowserRuntimeOptions): void {
    this.callbacks = callbacks
  }

  getSession(sessionId: string): BrowserSession | undefined {
    const session = this.sessions.get(sessionId)
    if (!session || session.window.isDestroyed()) {
      return undefined
    }

    return session
  }

  ensureSession(sessionId: string): BrowserSession {
    const existing = this.getSession(sessionId)
    if (existing) {
      return existing
    }

    const window = new electron.BrowserWindow({
      show: false,
      width: DEFAULT_BROWSER_VIEWPORT.width,
      height: DEFAULT_BROWSER_VIEWPORT.height,
      frame: false,
      hasShadow: false,
      roundedCorners: false,
      backgroundColor: '#ffffff',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const session: BrowserSession = {
      window,
      url: null,
      diagnostics: [],
      lastNavigation: null,
      lastNavigationError: null,
    }

    this.bindWindowEvents(sessionId, session)
    this.sessions.set(sessionId, session)
    return session
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }

    this.sessions.delete(sessionId)
    this.closeWindow(session.window)
    this.callbacks.onSessionClosed?.(sessionId)
  }

  dispose(): void {
    const sessions = [...this.sessions.values()]
    this.sessions.clear()

    sessions.forEach((session) => {
      this.closeWindow(session.window)
    })
  }

  syncSessionSiteContext(sessionId: string, rawUrl: string): void {
    const session = this.sessions.get(sessionId)
    if (!session || !rawUrl) {
      return
    }

    let normalizedUrl = rawUrl
    try {
      normalizedUrl = this.normalizeUrl(rawUrl)
    } catch {
      // Keep the raw URL for non-standard but Electron-valid navigations.
    }

    session.url = normalizedUrl

    try {
      this.callbacks.onSessionSiteChange?.(sessionId, normalizedUrl)
    } catch (error) {
      this.log.warn('failed to sync browser site context', {
        sessionId,
        url: normalizedUrl,
        error: AppError.from(error).message,
      })
    }
  }

  notifyPageReady(sessionId: string, rawUrl: string): void {
    if (!rawUrl) {
      return
    }

    let normalizedUrl = rawUrl
    try {
      normalizedUrl = this.normalizeUrl(rawUrl)
    } catch {
      // Keep the raw URL for non-standard but Electron-valid navigations.
    }

    try {
      this.callbacks.onSessionPageReady?.(sessionId, normalizedUrl)
    } catch (error) {
      this.log.warn('failed to notify browser page ready', {
        sessionId,
        url: normalizedUrl,
        error: AppError.from(error).message,
      })
    }
  }

  private bindWindowEvents(sessionId: string, session: BrowserSession): void {
    const { window } = session

    window.webContents.setWindowOpenHandler((details) => {
      try {
        void this.pageWaiter.loadUrl(window, this.normalizeUrl(details.url)).catch((error) => {
          this.log.warn('failed to route browser popup into controlled window', {
            sessionId,
            url: details.url,
            error: AppError.from(error).message,
          })
        })
      } catch (error) {
        this.log.warn('failed to normalize browser popup URL', {
          sessionId,
          url: details.url,
          error: AppError.from(error).message,
        })
      }

      return { action: 'deny' }
    })
    window.webContents.on('did-navigate', (_event, url, httpResponseCode) => {
      this.syncSessionSiteContext(sessionId, url)
      // B2: 记录导航历史
      session.lastNavigation = { url, type: 'load' }
      // B3: HTTP 4xx/5xx 记录为错误
      if (typeof httpResponseCode === 'number' && httpResponseCode >= 400) {
        session.lastNavigationError = { url, errorCode: httpResponseCode, errorDescription: `HTTP ${httpResponseCode}`, failedAt: Date.now() }
      } else {
        session.lastNavigationError = null
      }
    })
    window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      // B3: did-fail-load (-3=ERR_ABORTED 用户取消，忽略)
      if (errorCode !== -3) {
        session.lastNavigationError = {
          url: validatedURL || session.url || '',
          errorCode,
          errorDescription: errorDescription || `error ${errorCode}`,
          failedAt: Date.now(),
        }
      }
    })
    window.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        this.syncSessionSiteContext(sessionId, url)
        this.notifyPageReady(sessionId, url)
      }
    })
    window.webContents.on('did-finish-load', () => {
      const currentUrl = window.webContents.getURL()
      if (currentUrl) {
        this.notifyPageReady(sessionId, currentUrl)
      }
    })
    window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
      this.diagnostics.record(session, {
        kind: 'console',
        level: this.diagnostics.normalizeConsoleLevel(level),
        message,
        url: sourceId || window.webContents.getURL() || null,
        line: typeof line === 'number' ? line : null,
        column: null,
        code: null,
        capturedAt: Date.now(),
      })
    })
    window.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (isMainFrame === false) {
          return
        }

        this.diagnostics.record(session, {
          kind: 'load-error',
          level: 'error',
          message: errorDescription || `load failed with code ${errorCode}`,
          url: validatedURL || window.webContents.getURL() || null,
          line: null,
          column: null,
          code: errorCode,
          capturedAt: Date.now(),
        })
      }
    )
    window.webContents.on('render-process-gone', (_event, details) => {
      this.diagnostics.record(session, {
        kind: 'render-process-gone',
        level: 'error',
        message: details.reason,
        url: window.webContents.getURL() || session.url,
        line: null,
        column: null,
        code: details.exitCode,
        capturedAt: Date.now(),
      })
    })

    window.on('closed', () => {
      if (this.sessions.get(sessionId)?.window === window) {
        this.sessions.delete(sessionId)
        this.callbacks.onSessionClosed?.(sessionId)
      }
    })
  }

  private closeWindow(window: electron.BrowserWindow): void {
    if (!window.isDestroyed()) {
      window.close()
    }
  }
}

export { BrowserSessionManager }
