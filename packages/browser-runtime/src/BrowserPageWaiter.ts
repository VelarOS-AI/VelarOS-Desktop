import type { Event as ElectronEvent, WebContents } from 'electron'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

/** Electron 导航被取消时的错误码。 */
const BrowserNavigationAbortErrorCode = -3
const log = logRuntime.tag('BrowserPageWaiter')

/**
 * 浏览器页面等待器。
 *
 * 封装 WebContents 的加载、导航 settle、动作后等待和 network idle 等待，
 * 统一处理窗口关闭、abortSignal、超时和 ERR_ABORTED。
 */
class BrowserPageWaiter {
  /** 加载指定 URL，直到 did-finish-load 或可接受的 abort/stop。 */
  public loadUrl(webContents: WebContents, url: string, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveLoad, rejectLoad) => {
      if (!this.isLiveWebContents(webContents)) {
        rejectLoad(this.createWindowClosedError())
        return
      }

      const timers = new TimerScope({ name: 'BrowserPageWaiter.loadUrl' })
      let timeout: TimerLease | null = null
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
        timers.dispose()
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
          // loadURL 被新导航打断时 Electron 会报 -3；如果随后停止加载，视为已稳定。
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
          // 子资源失败不代表页面导航失败。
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
        // 外部取消时主动停止加载，避免继续占用会话。
        this.stopLoading(webContents)
        rejectOnce(new AppError('EXECUTION_ABORTED', '浏览器页面加载已取消。'))
      }
      const handleClosed = (): void => {
        rejectOnce(this.createWindowClosedError())
      }
      timeout = timers.after(30_000, () => {
        this.stopLoading(webContents)
        rejectOnce(new AppError('TIMEOUT', `浏览器页面加载超时：${url}`))
      })

      try {
        webContents.once('did-finish-load', handleFinish)
        webContents.once('did-fail-load', handleFail)
        webContents.once('did-stop-loading', handleStopLoading)
        webContents.once('destroyed', handleClosed)
        abortSignal?.addEventListener('abort', handleAbort, { once: true })
        void webContents.loadURL(url).catch((error) => {
          if (this.isNavigationAbort(error)) {
            sawNavigationAbort = true
            return
          }

          rejectOnce(AppError.from(error))
        })
      } catch (error) {
        rejectOnce(AppError.from(error))
      }
    })
  }

  /** 点击/填充等动作后等待页面可能发生的导航或短暂稳定窗口。 */
  public waitForTargetActionToSettle(webContents: WebContents, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      if (!this.isLiveWebContents(webContents)) {
        rejectWait(this.createWindowClosedError())
        return
      }

      const timers = new TimerScope({ name: 'BrowserPageWaiter.targetActionSettle' })
      let timeout: TimerLease | null = null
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
        timers.dispose()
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
          // SPA 路由变化通常只触发 did-navigate-in-page。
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
      // 不是每个点击都会导航；短暂等待后默认认为动作已完成。
      timeout = timers.after(1_200, settle)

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

  /** 等待普通导航稳定。 */
  public waitForNavigationToSettle(webContents: WebContents, abortSignal?: AbortSignal): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      if (!this.isLiveWebContents(webContents)) {
        rejectWait(this.createWindowClosedError())
        return
      }

      const timers = new TimerScope({ name: 'BrowserPageWaiter.navigationSettle' })
      let timeout: TimerLease | null = null
      let idleTimeout: TimerLease | null = null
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
        timers.dispose()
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
      timeout = timers.after(30_000, settle)
      idleTimeout = timers.after(500, () => {
        if (!this.isLiveWebContents(webContents)) {
          rejectOnce(this.createWindowClosedError())
          return
        }

        if (!webContents.isLoading()) {
          // 如果绑定事件前页面已经完成加载，用 idle 检查兜底。
          settle()
        }
      })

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

  /** 清理定时器。 */
  private clearTimer(timer: TimerLease | null): void {
    timer?.cancel()
  }

  /** 判断 WebContents 是否仍可访问。 */
  private isLiveWebContents(webContents: WebContents): boolean {
    try {
      return !webContents.isDestroyed()
    } catch (error) {
      log.debug('failed to inspect WebContents liveness', { error })
      return false
    }
  }

  /** 安全解绑 WebContents 事件。 */
  private safeWebContentsOff(
    webContents: WebContents,
    eventName: string,
    listener: (...args: any[]) => void
  ): void {
    try {
      if (!this.isLiveWebContents(webContents) && eventName !== 'destroyed') {
        return
      }

      webContents.off(eventName as never, listener)
    } catch (error) {
      log.debug('failed to remove WebContents listener during cleanup', {
        eventName,
        error,
      })
      // The native WebContents may already be gone; cleanup must remain best-effort.
    }
  }

  /** 尽力停止页面加载。 */
  private stopLoading(webContents: WebContents): void {
    try {
      if (this.isLiveWebContents(webContents)) {
        webContents.stop()
      }
    } catch (error) {
      log.debug('failed to stop WebContents loading during cleanup', { error })
      // Ignore native teardown races.
    }
  }

  /** 构造窗口关闭错误。 */
  private createWindowClosedError(): AppError {
    return new AppError('EXECUTION_ABORTED', '浏览器窗口已关闭。')
  }

  /** 判断错误是否是 Electron 导航取消。 */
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
  public waitForNetworkIdle(webContents: WebContents, idleMs = 500): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!this.isLiveWebContents(webContents)) {
        resolve()
        return
      }

      let pendingRequests = 0
      const timers = new TimerScope({ name: 'BrowserPageWaiter.networkIdle' })
      let idleTimer: TimerLease | null = null

      const scheduleIdle = (): void => {
        if (pendingRequests > 0) return
        // 没有请求持续 idleMs 后认为网络空闲。
        idleTimer = timers.after(idleMs, () => {
          cleanup()
          resolve()
        })
      }
      const cancelIdle = (): void => {
        idleTimer?.cancel()
        idleTimer = null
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
        timers.dispose()
        try {
          webContents?.session?.webRequest?.onBeforeRequest(null as unknown as () => void)
        } catch (error) {
          log.debug('failed to clear network-idle onBeforeRequest hook', { error })
          /* ignore */
        }
        try {
          webContents?.session?.webRequest?.onCompleted(null as unknown as () => void)
        } catch (error) {
          log.debug('failed to clear network-idle onCompleted hook', { error })
          /* ignore */
        }
        try {
          webContents?.session?.webRequest?.onErrorOccurred(null as unknown as () => void)
        } catch (error) {
          log.debug('failed to clear network-idle onErrorOccurred hook', { error })
          /* ignore */
        }
      }

      try {
        webContents.session.webRequest.onBeforeRequest(() => onStart())
        webContents.session.webRequest.onCompleted(() => onEnd())
        webContents.session.webRequest.onErrorOccurred(() => onEnd())
      } catch (error) {
        log.debug('failed to install network-idle webRequest hooks', { error })
        resolve()
        return
      }
      scheduleIdle()
    })
  }
}

export { BrowserPageWaiter }
