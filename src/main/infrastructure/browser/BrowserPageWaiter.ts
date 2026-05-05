import type { Event as ElectronEvent, WebContents } from 'electron'
import { AppError } from '@shared/error'

const BrowserNavigationAbortErrorCode = -3

class BrowserPageWaiter {
  loadUrl(webContents: WebContents, url: string, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveLoad, rejectLoad) => {
      if (!this.isLiveWebContents(webContents)) {
        rejectLoad(this.createWindowClosedError())
        return
      }

      let timeout: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let cleanedUp = false
      let sawNavigationAbort = false
      const cleanup = (): void => {
        if (cleanedUp) {
          return
        }

        cleanedUp = true
        this.clearTimer(timeout)
        this.safeWebContentsOff(webContents, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(webContents, 'did-fail-load', handleFail)
        this.safeWebContentsOff(webContents, 'did-stop-loading', handleStopLoading)
        this.safeWebContentsOff(webContents, 'destroyed', handleClosed)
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
      const handleStopLoading = (): void => {
        if (sawNavigationAbort) {
          resolveOnce()
        }
      }
      const handleFail = (
        _event: ElectronEvent,
        errorCode: number,
        errorDescription: string,
        _validatedURL?: string,
        isMainFrame?: boolean
      ): void => {
        if (isMainFrame === false) {
          return
        }

        if (this.isNavigationAbort(errorCode)) {
          sawNavigationAbort = true
          return
        }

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
        this.stopLoading(webContents)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器页面加载已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = setTimeout(() => {
        this.stopLoading(webContents)
        rejectOnce(new AppError('TIMEOUT', `浏览器页面加载超时：${url}`))
      }, 30_000)

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        webContents.once('did-stop-loading', handleStopLoading)
        webContents.once('destroyed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
        void webContents.loadURL(url).catch((error) => {
          if (this.isNavigationAbort(error)) {
            sawNavigationAbort = true
            queueMicrotask(resolveOnce)
            return
          }

          rejectOnce(AppError.from(error))
        })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  waitForTargetActionToSettle(webContents: WebContents, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      if (!this.isLiveWebContents(webContents)) {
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
        this.safeWebContentsOff(webContents, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(webContents, 'did-fail-load', handleFail)
        this.safeWebContentsOff(webContents, 'did-navigate-in-page', handleInPageNavigate)
        this.safeWebContentsOff(webContents, 'destroyed', handleClosed)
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

        if (this.isNavigationAbort(errorCode)) {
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
        this.stopLoading(webContents)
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
        webContents.once('destroyed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  waitForNavigationToSettle(webContents: WebContents, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      if (!this.isLiveWebContents(webContents)) {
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
        this.safeWebContentsOff(webContents, 'did-finish-load', handleFinish)
        this.safeWebContentsOff(webContents, 'did-fail-load', handleFail)
        this.safeWebContentsOff(webContents, 'did-navigate-in-page', handleInPageNavigate)
        this.safeWebContentsOff(webContents, 'did-stop-loading', handleStopLoading)
        this.safeWebContentsOff(webContents, 'destroyed', handleClosed)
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

        if (this.isNavigationAbort(errorCode)) {
          return
        }

        rejectOnce(
          new AppError('NETWORK', `浏览器导航失败：${errorDescription || errorCode}`, undefined, {
            url: validatedURL,
            errorCode,
          })
        )
      }
      const handleAbort = (): void => {
        this.stopLoading(webContents)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器导航等待已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = setTimeout(settle, 30_000)
      idleTimeout = setTimeout(() => {
        if (!this.isLiveWebContents(webContents)) {
          rejectOnce(this.createWindowClosedError())
          return
        }

        if (!webContents.isLoading()) {
          settle()
        }
      }, 500)

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        webContents.once('did-navigate-in-page', handleInPageNavigate)
        webContents.once('did-stop-loading', handleStopLoading)
        webContents.once('destroyed', handleClosed)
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

  private isLiveWebContents(webContents: WebContents): boolean {
    try {
      return !webContents.isDestroyed()
    } catch {
      return false
    }
  }

  private safeWebContentsOff(
    webContents: WebContents,
    eventName: string,
    listener: (...args: any[]) => void
  ): void {
    try {
      if (!this.isLiveWebContents(webContents) && eventName !== 'destroyed') {
        return
      }

      webContents.off(eventName as never, listener as never)
    } catch {
      // The native WebContents may already be gone; cleanup must remain best-effort.
    }
  }

  private stopLoading(webContents: WebContents): void {
    try {
      if (this.isLiveWebContents(webContents)) {
        webContents.stop()
      }
    } catch {
      // Ignore native teardown races.
    }
  }

  private createWindowClosedError(): AppError {
    return new AppError('EXECUTION_ABORTED', '浏览器窗口已关闭。')
  }

  private isNavigationAbort(errorCodeOrError: unknown): boolean {
    if (errorCodeOrError === BrowserNavigationAbortErrorCode) {
      return true
    }

    const appError = AppError.from(errorCodeOrError)
    return (
      appError.context.errorCode === BrowserNavigationAbortErrorCode ||
      /\bERR_ABORTED\b|\(-3\)/.test(appError.message)
    )
  }

  /** E1: network idle 等待 — SPA 渲染完成后再操作，避免报到旧 DOM
   * 在 idleMs 内没有新的网络请求，则认为 idle
   */
  waitForNetworkIdle(webContents: WebContents, idleMs = 500): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!this.isLiveWebContents(webContents)) {
        resolve()
        return
      }

      let pendingRequests = 0
      let idleTimer: ReturnType<typeof setTimeout> | null = null

      const scheduleIdle = (): void => {
        if (pendingRequests > 0) return
        idleTimer = setTimeout(() => {
          cleanup()
          resolve()
        }, idleMs)
      }
      const cancelIdle = (): void => {
        if (idleTimer) {
          clearTimeout(idleTimer)
          idleTimer = null
        }
      }
      const onStart = (): void => {
        pendingRequests++
        cancelIdle()
      }
      const onEnd = (): void => {
        pendingRequests = Math.max(0, pendingRequests - 1)
        if (pendingRequests === 0) scheduleIdle()
      }
      function cleanup(): void {
        cancelIdle()
        try {
          webContents?.session?.webRequest?.onBeforeRequest(null as unknown as () => void)
        } catch {
          /* ignore */
        }
        try {
          webContents?.session?.webRequest?.onCompleted(null as unknown as () => void)
        } catch {
          /* ignore */
        }
        try {
          webContents?.session?.webRequest?.onErrorOccurred(null as unknown as () => void)
        } catch {
          /* ignore */
        }
      }

      try {
        webContents.session.webRequest.onBeforeRequest(() => onStart())
        webContents.session.webRequest.onCompleted(() => onEnd())
        webContents.session.webRequest.onErrorOccurred(() => onEnd())
      } catch {
        resolve()
        return
      }
      scheduleIdle()
    })
  }
}

export { BrowserPageWaiter }
