import electron from 'electron'
import { AppError } from '@shared/error'

class BrowserPageWaiter {
  loadUrl(
    window: electron.BrowserWindow,
    url: string,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveLoad, rejectLoad) => {
      const cleanup = () => {
        clearTimeout(timeout)
        window.webContents.off('did-finish-load', handleFinish)
        window.webContents.off('did-fail-load', handleFail)
        abortSignal?.removeEventListener('abort', handleAbort)
      }
      const handleFinish = () => {
        cleanup()
        resolveLoad()
      }
      const handleFail = (
        _event: Electron.Event,
        errorCode: number,
        errorDescription: string
      ) => {
        cleanup()
        rejectLoad(
          new AppError(
            'NETWORK',
            `浏览器页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url, errorCode }
          )
        )
      }
      const handleAbort = () => {
        cleanup()
        window.webContents.stop()
        rejectLoad(new AppError('EXECUTION_ABORTED', '浏览器页面加载已取消。'))
      }
      const timeout = setTimeout(() => {
        cleanup()
        window.webContents.stop()
        rejectLoad(new AppError('TIMEOUT', `浏览器页面加载超时：${url}`))
      }, 30_000)

      window.webContents.once('did-finish-load', handleFinish)
      window.webContents.once('did-fail-load', handleFail)
      abortSignal?.addEventListener('abort', handleAbort, { once: true })
      window.loadURL(url).catch((error) => {
        cleanup()
        rejectLoad(AppError.from(error))
      })
    })
  }

  waitForTargetActionToSettle(
    window: electron.BrowserWindow,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      const cleanup = () => {
        clearTimeout(timeout)
        window.webContents.off('did-finish-load', handleFinish)
        window.webContents.off('did-fail-load', handleFail)
        window.webContents.off('did-navigate-in-page', handleInPageNavigate)
        abortSignal?.removeEventListener('abort', handleAbort)
      }
      const settle = () => {
        cleanup()
        resolveWait()
      }
      const handleFinish = () => {
        settle()
      }
      const handleFail = (
        _event: Electron.Event,
        errorCode: number,
        errorDescription: string,
        validatedURL?: string,
        isMainFrame?: boolean
      ) => {
        if (isMainFrame === false) {
          return
        }

        cleanup()
        rejectWait(
          new AppError(
            'NETWORK',
            `浏览器动作后的页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url: validatedURL, errorCode }
          )
        )
      }
      const handleInPageNavigate = (_event: Electron.Event, _url: string, isMainFrame: boolean) => {
        if (isMainFrame) {
          settle()
        }
      }
      const handleAbort = () => {
        cleanup()
        window.webContents.stop()
        rejectWait(new AppError('EXECUTION_ABORTED', '浏览器动作等待已取消。'))
      }
      const timeout = setTimeout(settle, 1_200)

      window.webContents.once('did-finish-load', handleFinish)
      window.webContents.once('did-fail-load', handleFail)
      window.webContents.once('did-navigate-in-page', handleInPageNavigate)
      abortSignal?.addEventListener('abort', handleAbort, { once: true })
    })
  }

  waitForNavigationToSettle(
    window: electron.BrowserWindow,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      const cleanup = () => {
        clearTimeout(timeout)
        clearTimeout(idleTimeout)
        window.webContents.off('did-finish-load', handleFinish)
        window.webContents.off('did-fail-load', handleFail)
        window.webContents.off('did-navigate-in-page', handleInPageNavigate)
        window.webContents.off('did-stop-loading', handleStopLoading)
        abortSignal?.removeEventListener('abort', handleAbort)
      }
      const settle = () => {
        cleanup()
        resolveWait()
      }
      const handleFinish = () => {
        settle()
      }
      const handleStopLoading = () => {
        settle()
      }
      const handleInPageNavigate = (_event: Electron.Event, _url: string, isMainFrame: boolean) => {
        if (isMainFrame) {
          settle()
        }
      }
      const handleFail = (
        _event: Electron.Event,
        errorCode: number,
        errorDescription: string,
        validatedURL?: string,
        isMainFrame?: boolean
      ) => {
        if (isMainFrame === false) {
          return
        }

        cleanup()
        rejectWait(
          new AppError(
            'NETWORK',
            `浏览器导航失败：${errorDescription || errorCode}`,
            undefined,
            { url: validatedURL, errorCode }
          )
        )
      }
      const handleAbort = () => {
        cleanup()
        window.webContents.stop()
        rejectWait(new AppError('EXECUTION_ABORTED', '浏览器导航等待已取消。'))
      }
      const timeout = setTimeout(settle, 30_000)
      const idleTimeout = setTimeout(() => {
        if (!window.webContents.isLoading()) {
          settle()
        }
      }, 500)

      window.webContents.once('did-finish-load', handleFinish)
      window.webContents.once('did-fail-load', handleFail)
      window.webContents.once('did-navigate-in-page', handleInPageNavigate)
      window.webContents.once('did-stop-loading', handleStopLoading)
      abortSignal?.addEventListener('abort', handleAbort, { once: true })
    })
  }
}

export { BrowserPageWaiter }
