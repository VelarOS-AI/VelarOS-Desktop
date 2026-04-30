import type {
  BrowserWindow,
  Event as ElectronEvent,
  WebContents,
} from 'electron'
import { AppError } from '@shared/error'

class BrowserPageWaiter {
  loadUrl(
    window: BrowserWindow,
    url: string,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveLoad, rejectLoad) => {
      const webContents = this.getLiveWebContents(window)
      if (!webContents) {
        rejectLoad(this.createWindowClosedError())
        return
      }

      let timeout: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let cleanedUp = false
      const cleanup = (): void => {
        if (cleanedUp) {
          return
        }

        cleanedUp = true
        this.clearTimer(timeout)
        this.safeWebContentsOff(window, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(window, 'did-fail-load', handleFail)
        this.safeWindowOff(window, 'closed', handleClosed)
        abortSignal?.removeEventListener('abort', handleAbort)
      }

      const resolveOnce = (): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        resolveLoad()
      }

      const rejectOnce = (error: unknown): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        rejectLoad(error)
      }

      const handleFinish = (): void => {
        resolveOnce()
      }
      const handleFail = (
        _event: ElectronEvent,
        errorCode: number,
        errorDescription: string
      ): void => {
        rejectOnce(
          new AppError(
            'NETWORK',
            `浏览器页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url, errorCode }
          )
        )
      }
      const handleAbort = (): void => {
        this.stopLoading(window)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器页面加载已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = setTimeout(() => {
        this.stopLoading(window)
        rejectOnce(new AppError('TIMEOUT', `浏览器页面加载超时：${url}`))
      }, 30_000)

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        window.once('closed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
        void window.loadURL(url).catch((error) => {
          rejectOnce(AppError.from(error))
        })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  waitForTargetActionToSettle(
    window: BrowserWindow,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      const webContents = this.getLiveWebContents(window)
      if (!webContents) {
        rejectWait(this.createWindowClosedError())
        return
      }

      let timeout: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let cleanedUp = false
      const cleanup = (): void => {
        if (cleanedUp) {
          return
        }

        cleanedUp = true
        this.clearTimer(timeout)
        this.safeWebContentsOff(window, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(window, 'did-fail-load', handleFail)
        this.safeWebContentsOff(window, 'did-navigate-in-page', handleInPageNavigate)
        this.safeWindowOff(window, 'closed', handleClosed)
        abortSignal?.removeEventListener('abort', handleAbort)
      }

      const settle = (): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        resolveWait()
      }

      const rejectOnce = (error: unknown): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        rejectWait(error)
      }

      const handleFinish = (): void => {
        settle()
      }
      const handleFail = (
        _event: ElectronEvent,
        errorCode: number,
        errorDescription: string,
        validatedURL?: string,
        isMainFrame?: boolean
      ): void => {
        if (isMainFrame === false) {
          return
        }

        rejectOnce(
          new AppError(
            'NETWORK',
            `浏览器动作后的页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url: validatedURL, errorCode }
          )
        )
      }
      const handleInPageNavigate = (
        _event: ElectronEvent,
        _url: string,
        isMainFrame: boolean
      ): void => {
        if (isMainFrame) {
          settle()
        }
      }
      const handleAbort = (): void => {
        this.stopLoading(window)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器动作等待已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = setTimeout(settle, 1_200)

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        webContents.once('did-navigate-in-page', handleInPageNavigate)
        window.once('closed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  waitForNavigationToSettle(
    window: BrowserWindow,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      const webContents = this.getLiveWebContents(window)
      if (!webContents) {
        rejectWait(this.createWindowClosedError())
        return
      }

      let timeout: ReturnType<typeof setTimeout> | null = null
      let idleTimeout: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let cleanedUp = false
      const cleanup = (): void => {
        if (cleanedUp) {
          return
        }

        cleanedUp = true
        this.clearTimer(timeout)
        this.clearTimer(idleTimeout)
        this.safeWebContentsOff(window, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(window, 'did-fail-load', handleFail)
        this.safeWebContentsOff(window, 'did-navigate-in-page', handleInPageNavigate)
        this.safeWebContentsOff(window, 'did-stop-loading', handleStopLoading)
        this.safeWindowOff(window, 'closed', handleClosed)
        abortSignal?.removeEventListener('abort', handleAbort)
      }

      const settle = (): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        resolveWait()
      }

      const rejectOnce = (error: unknown): void => {
        if (settled) {
          return
        }

        settled = true
        cleanup()
        rejectWait(error)
      }

      const handleFinish = (): void => {
        settle()
      }
      const handleStopLoading = (): void => {
        settle()
      }
      const handleInPageNavigate = (
        _event: ElectronEvent,
        _url: string,
        isMainFrame: boolean
      ): void => {
        if (isMainFrame) {
          settle()
        }
      }
      const handleFail = (
        _event: ElectronEvent,
        errorCode: number,
        errorDescription: string,
        validatedURL?: string,
        isMainFrame?: boolean
      ): void => {
        if (isMainFrame === false) {
          return
        }

        rejectOnce(
          new AppError(
            'NETWORK',
            `浏览器导航失败：${errorDescription || errorCode}`,
            undefined,
            { url: validatedURL, errorCode }
          )
        )
      }
      const handleAbort = (): void => {
        this.stopLoading(window)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器导航等待已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = setTimeout(settle, 30_000)
      idleTimeout = setTimeout(() => {
        const currentWebContents = this.getLiveWebContents(window)
        if (!currentWebContents) {
          rejectOnce(this.createWindowClosedError())
          return
        }

        if (!currentWebContents.isLoading()) {
          settle()
        }
      }, 500)

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        webContents.once('did-navigate-in-page', handleInPageNavigate)
        webContents.once('did-stop-loading', handleStopLoading)
        window.once('closed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  private clearTimer(timer: ReturnType<typeof setTimeout> | null): void {
    if (timer) {
      clearTimeout(timer)
    }
  }

  private getLiveWebContents(window: BrowserWindow): WebContents | null {
    try {
      if (window.isDestroyed()) {
        return null
      }

      const webContents = window.webContents
      return webContents.isDestroyed() ? null : webContents
    } catch {
      return null
    }
  }

  private safeWindowOff(
    window: BrowserWindow,
    eventName: 'closed',
    listener: () => void
  ): void {
    try {
      window.off(eventName, listener)
    } catch {
      // The native BrowserWindow may already be gone; cleanup must remain best-effort.
    }
  }

  private safeWebContentsOff(
    window: BrowserWindow,
    eventName: string,
    listener: (...args: any[]) => void
  ): void {
    try {
      const webContents = this.getLiveWebContents(window) as
        | { off: (eventName: string, listener: (...args: any[]) => void) => void }
        | null
      webContents?.off(eventName, listener)
    } catch {
      // The native WebContents may already be gone; cleanup must remain best-effort.
    }
  }

  private stopLoading(window: BrowserWindow): void {
    try {
      this.getLiveWebContents(window)?.stop()
    } catch {
      // Ignore native teardown races.
    }
  }

  private createWindowClosedError(): AppError {
    return new AppError('EXECUTION_ABORTED', '浏览器窗口已关闭。')
  }

  /** E1: network idle 等待 — SPA 渲染完成后再操作，避免报到旧 DOM
   * 在 idleMs 内没有新的网络请求，则认为 idle
   */
  waitForNetworkIdle(
    window: BrowserWindow,
    idleMs = 500
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      const wc = this.getLiveWebContents(window)
      if (!wc) { resolve(); return }

      let pendingRequests = 0
      let idleTimer: ReturnType<typeof setTimeout> | null = null

      const scheduleIdle = (): void => {
        if (pendingRequests > 0) return
        idleTimer = setTimeout(() => { cleanup(); resolve() }, idleMs)
      }
      const cancelIdle = (): void => {
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
      }
      const onStart = (): void => { pendingRequests++; cancelIdle() }
      const onEnd = (): void => {
        pendingRequests = Math.max(0, pendingRequests - 1)
        if (pendingRequests === 0) scheduleIdle()
      }
      function cleanup(): void {
        cancelIdle()
        try { wc?.session?.webRequest?.onBeforeRequest(null as unknown as () => void) } catch { /* ignore */ }
        try { wc?.session?.webRequest?.onCompleted(null as unknown as () => void) } catch { /* ignore */ }
        try { wc?.session?.webRequest?.onErrorOccurred(null as unknown as () => void) } catch { /* ignore */ }
      }

      try {
        wc.session.webRequest.onBeforeRequest(() => onStart())
        wc.session.webRequest.onCompleted(() => onEnd())
        wc.session.webRequest.onErrorOccurred(() => onEnd())
      } catch {
        resolve(); return
      }
      scheduleIdle()
    })
  }
}

export { BrowserPageWaiter }
