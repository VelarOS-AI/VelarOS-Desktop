import type electron from 'electron'
import { AppError } from '@shared/error'
import type { BrowserNavigationHistoryRestore } from '@shared/types'
import { BrowserDiagnosticsRecorder } from './BrowserDiagnosticsRecorder'
import { BrowserPageWaiter } from './BrowserPageWaiter'
import { type BrowserSession, type ElectronBrowserRuntimeOptions } from './BrowserRuntimeTypes'

interface BrowserSessionManagerOptions {
  diagnostics: BrowserDiagnosticsRecorder
  pageWaiter: BrowserPageWaiter
  normalizeUrl: (rawUrl: string) => string
  callbacks?: ElectronBrowserRuntimeOptions
}

class BrowserSessionManager {
  private readonly sessions = new Map<string, BrowserSession>()
  private readonly failedMainFrameNavigations = new Map<
    string,
    {
      url: string
      ignoreNextFinish: boolean
    }
  >()
  private readonly attachWaiters = new Map<
    string,
    Array<{
      resolve: (session: BrowserSession) => void
      reject: (error: AppError) => void
      timeout: ReturnType<typeof setTimeout>
    }>
  >()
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
    if (!session || session.webContents.isDestroyed()) {
      return undefined
    }

    return session
  }

  waitForSession(sessionId: string, timeoutMs = 5_000): Promise<BrowserSession> {
    const existing = this.getSession(sessionId)
    if (existing) {
      return Promise.resolve(existing)
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const waiters = this.attachWaiters.get(sessionId) ?? []
        const remainingWaiters = waiters.filter((waiter) => waiter.resolve !== resolve)
        if (remainingWaiters.length) {
          this.attachWaiters.set(sessionId, remainingWaiters)
        } else {
          this.attachWaiters.delete(sessionId)
        }
        reject(
          new AppError(
            'VALIDATION',
            '内嵌浏览器页面还没有准备好，请等页面区域出现后再执行浏览器操作。'
          )
        )
      }, timeoutMs)

      const waiters = this.attachWaiters.get(sessionId) ?? []
      waiters.push({ resolve, reject, timeout })
      this.attachWaiters.set(sessionId, waiters)
    })
  }

  attachWebContents(sessionId: string, webContents: electron.WebContents): BrowserSession {
    const existing = this.getSession(sessionId)
    if (existing?.webContents === webContents) {
      existing.visible = true
      return existing
    }

    const currentUrl = webContents.getURL()
    const sessionUrl = currentUrl && !this.isPlaceholderUrl(currentUrl) ? currentUrl : existing?.url
    const session: BrowserSession = existing
      ? {
          ...existing,
          webContents,
          visible: true,
          url: sessionUrl ?? existing.url,
        }
      : {
          webContents,
          visible: true,
          url: sessionUrl ?? null,
          diagnostics: [],
          lastNavigation: null,
          lastNavigationError: null,
        }

    this.sessions.set(sessionId, session)
    this.bindWebContentsEvents(sessionId, session, webContents)
    this.resolveAttachWaiters(sessionId, session)

    return session
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }

    this.sessions.delete(sessionId)
    this.failedMainFrameNavigations.delete(sessionId)
    void this.clearWebContents(session.webContents)
    this.rejectAttachWaiters(
      sessionId,
      new AppError('VALIDATION', '浏览器页面会话已关闭。')
    )
    this.callbacks.onSessionClosed?.(sessionId)
  }

  dispose(): void {
    const sessions = [...this.sessions.values()]
    this.sessions.clear()
    this.failedMainFrameNavigations.clear()
    this.attachWaiters.forEach((waiters) => {
      waiters.forEach((waiter) => {
        clearTimeout(waiter.timeout)
        waiter.reject(new AppError('VALIDATION', '浏览器页面运行时已释放。'))
      })
    })
    this.attachWaiters.clear()

    sessions.forEach((session) => {
      void this.clearWebContents(session.webContents)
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

    const previousUrl = session.url
    session.url = normalizedUrl

    if (previousUrl === normalizedUrl) {
      return
    }

    try {
      this.callbacks.onSessionSiteChange?.(
        sessionId,
        normalizedUrl,
        this.getNavigationHistorySnapshot(session)
      )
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

  private bindWebContentsEvents(
    sessionId: string,
    session: BrowserSession,
    webContents: electron.WebContents
  ): void {
    const isCurrentWebContents = (): boolean =>
      this.sessions.get(sessionId)?.webContents === webContents

    webContents.setWindowOpenHandler((details) => {
      try {
        void this.pageWaiter.loadUrl(webContents, this.normalizeUrl(details.url)).catch((error) => {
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
    webContents.on('dom-ready', () => {
      if (!isCurrentWebContents()) {
        return
      }

      void this.installSameViewNavigationBridge(sessionId, webContents)
    })
    webContents.on('did-start-navigation', (_event, url, _isInPlace, isMainFrame) => {
      if (!isCurrentWebContents() || isMainFrame === false) {
        return
      }

      this.clearFailedNavigationIfDifferent(sessionId, url)
    })
    webContents.on('did-navigate', (_event, url, httpResponseCode) => {
      if (!isCurrentWebContents()) {
        return
      }
      if (this.isPlaceholderUrl(url)) {
        return
      }

      // B2: 记录导航历史
      session.lastNavigation = { url, type: 'load' }
      // B3: HTTP 4xx/5xx 记录为错误
      if (typeof httpResponseCode === 'number' && httpResponseCode >= 400) {
        session.lastNavigationError = {
          url,
          errorCode: httpResponseCode,
          errorDescription: `HTTP ${httpResponseCode}`,
          failedAt: Date.now(),
        }
      } else {
        session.lastNavigationError = null
      }
    })
    webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isCurrentWebContents()) {
          return
        }

        // B3: did-fail-load (-3=ERR_ABORTED 用户取消，忽略)
        if (errorCode !== -3) {
          session.lastNavigationError = {
            url: validatedURL || session.url || '',
            errorCode,
            errorDescription: errorDescription || `error ${errorCode}`,
            failedAt: Date.now(),
          }
        }

        if (isMainFrame === false) {
          return
        }

        if (errorCode !== -3) {
          this.rememberFailedMainFrameNavigation(sessionId, validatedURL || session.url || '')
        }

        this.diagnostics.record(session, {
          kind: 'load-error',
          level: 'error',
          message: errorDescription || `load failed with code ${errorCode}`,
          url: validatedURL || webContents.getURL() || null,
          line: null,
          column: null,
          code: errorCode,
          capturedAt: Date.now(),
        })
      }
    )
    webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isCurrentWebContents()) {
        return
      }
      if (this.isPlaceholderUrl(url)) {
        return
      }

      if (isMainFrame) {
        if (this.isFailedMainFrameNavigation(sessionId, url)) {
          return
        }

        this.syncSessionSiteContext(sessionId, url)
        this.notifyPageReady(sessionId, url)
      }
    })
    webContents.on('did-finish-load', () => {
      if (!isCurrentWebContents()) {
        return
      }

      const currentUrl = webContents.getURL()
      if (currentUrl && !this.isPlaceholderUrl(currentUrl)) {
        if (this.isFailedMainFrameNavigation(sessionId, currentUrl, { consumeFinish: true })) {
          return
        }

        this.syncSessionSiteContext(sessionId, currentUrl)
        this.notifyPageReady(sessionId, currentUrl)
      }
    })
    webContents.on('console-message', (details) => {
      if (!isCurrentWebContents()) {
        return
      }

      this.diagnostics.record(session, {
        kind: 'console',
        level: this.diagnostics.normalizeConsoleLevel(details.level),
        message: details.message,
        url: details.sourceId || webContents.getURL() || null,
        line: typeof details.lineNumber === 'number' ? details.lineNumber : null,
        column: null,
        code: null,
        capturedAt: Date.now(),
      })
    })
    webContents.on('render-process-gone', (_event, details) => {
      if (!isCurrentWebContents()) {
        return
      }

      this.diagnostics.record(session, {
        kind: 'render-process-gone',
        level: 'error',
        message: details.reason,
        url: webContents.getURL() || session.url,
        line: null,
        column: null,
        code: details.exitCode,
        capturedAt: Date.now(),
      })
    })
    webContents.on('destroyed', () => {
      if (isCurrentWebContents()) {
        this.sessions.delete(sessionId)
        this.failedMainFrameNavigations.delete(sessionId)
      }
    })
  }

  private rememberFailedMainFrameNavigation(sessionId: string, rawUrl: string): void {
    if (!rawUrl) {
      return
    }

    this.failedMainFrameNavigations.set(sessionId, {
      url: this.normalizeComparableUrl(rawUrl),
      ignoreNextFinish: true,
    })
  }

  private isFailedMainFrameNavigation(
    sessionId: string,
    rawUrl: string,
    options: { consumeFinish?: boolean } = {}
  ): boolean {
    const failedNavigation = this.failedMainFrameNavigations.get(sessionId)
    if (!failedNavigation) {
      return false
    }

    const currentUrl = this.normalizeComparableUrl(rawUrl)
    if (failedNavigation.url === currentUrl) {
      return true
    }

    if (options.consumeFinish && failedNavigation.ignoreNextFinish) {
      this.failedMainFrameNavigations.delete(sessionId)
      return true
    }

    this.failedMainFrameNavigations.delete(sessionId)
    return false
  }

  private clearFailedNavigationIfDifferent(sessionId: string, rawUrl: string): void {
    const failedNavigation = this.failedMainFrameNavigations.get(sessionId)
    if (!failedNavigation) {
      return
    }

    if (failedNavigation.url !== this.normalizeComparableUrl(rawUrl)) {
      this.failedMainFrameNavigations.delete(sessionId)
    }
  }

  private normalizeComparableUrl(rawUrl: string): string {
    try {
      return this.normalizeUrl(rawUrl)
    } catch {
      return rawUrl
    }
  }

  private getNavigationHistorySnapshot(session: BrowserSession): BrowserNavigationHistoryRestore | null {
    try {
      if (session.webContents.isDestroyed()) {
        return null
      }

      const rawEntries = session.webContents.navigationHistory.getAllEntries()
      const activeIndex = session.webContents.navigationHistory.getActiveIndex()
      const entries: BrowserNavigationHistoryRestore['entries'] = []
      let normalizedIndex = -1

      rawEntries.forEach((entry, index) => {
        if (!entry.url || this.isPlaceholderUrl(entry.url)) {
          return
        }

        let url = entry.url
        try {
          url = this.normalizeUrl(entry.url)
        } catch {
          // Keep Electron's URL if it is valid for the webview but outside our normalizer.
        }

        if (index === activeIndex) {
          normalizedIndex = entries.length
        }

        entries.push({
          url,
          title: entry.title || null,
          pageState: typeof entry.pageState === 'string' ? entry.pageState : null,
        })
      })

      if (!entries.length) {
        return null
      }

      return {
        entries,
        index: normalizedIndex >= 0 ? normalizedIndex : entries.length - 1,
      }
    } catch {
      return null
    }
  }

  private resolveAttachWaiters(sessionId: string, session: BrowserSession): void {
    const waiters = this.attachWaiters.get(sessionId)
    if (!waiters?.length) {
      return
    }

    this.attachWaiters.delete(sessionId)
    waiters.forEach((waiter) => {
      clearTimeout(waiter.timeout)
      waiter.resolve(session)
    })
  }

  private rejectAttachWaiters(sessionId: string, error: AppError): void {
    const waiters = this.attachWaiters.get(sessionId)
    if (!waiters?.length) {
      return
    }

    this.attachWaiters.delete(sessionId)
    waiters.forEach((waiter) => {
      clearTimeout(waiter.timeout)
      waiter.reject(error)
    })
  }

  private async clearWebContents(webContents: electron.WebContents): Promise<void> {
    try {
      if (!webContents.isDestroyed()) {
        await webContents.loadURL('about:blank')
      }
    } catch {
      // The embedded webview may already be tearing down with its React owner.
    }
  }

  private async installSameViewNavigationBridge(
    sessionId: string,
    webContents: electron.WebContents
  ): Promise<void> {
    try {
      if (webContents.isDestroyed()) {
        return
      }

      await webContents.executeJavaScript(this.buildSameViewNavigationBridgeScript(), true)
    } catch (error) {
      this.log.warn('failed to install browser same-view navigation bridge', {
        sessionId,
        url: webContents.isDestroyed() ? null : webContents.getURL(),
        error: AppError.from(error).message,
      })
    }
  }

  private buildSameViewNavigationBridgeScript(): string {
    return `(() => {
  const bridgeKey = '__velaros_same_view_navigation_bridge__';
  if (window[bridgeKey]) return true;
  Object.defineProperty(window, bridgeKey, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false
  });

  const resolveNavigableUrl = (rawUrl) => {
    if (!rawUrl) return null;
    const value = String(rawUrl).trim();
    if (!value || value.toLowerCase().startsWith('javascript:')) return null;
    try {
      const url = new URL(value, window.location.href);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch {
      return null;
    }
  };

  const shouldRouteInCurrentView = (rawUrl, rawTarget) => {
    const url = resolveNavigableUrl(rawUrl);
    if (!url) return null;
    const target = String(rawTarget || '').trim().toLowerCase();
    return target === '_blank' || target === '_new' || target === 'blank' ? url : null;
  };

  const routeInCurrentView = (url) => {
    window.location.assign(url);
  };

  document.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const target = event.target;
    const anchor = target && typeof target.closest === 'function'
      ? target.closest('a[href]')
      : null;
    if (!anchor || anchor.hasAttribute('download')) return;

    const baseTarget = document.querySelector('base[target]')?.getAttribute('target') || '';
    const nextUrl = shouldRouteInCurrentView(
      anchor.getAttribute('href') || anchor.href,
      anchor.getAttribute('target') || baseTarget
    );
    if (!nextUrl) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    routeInCurrentView(nextUrl);
  }, true);

  const nativeWindowOpen = window.open.bind(window);
  window.open = (url, target, features) => {
    const nextUrl = shouldRouteInCurrentView(url, target || '_blank');
    if (nextUrl) {
      routeInCurrentView(nextUrl);
      return null;
    }

    return nativeWindowOpen(url, target, features);
  };

  return true;
})()`
  }

  private isPlaceholderUrl(url: string | null | undefined): boolean {
    return url === 'about:blank' || url === 'about:srcdoc'
  }
}

export { BrowserSessionManager }
