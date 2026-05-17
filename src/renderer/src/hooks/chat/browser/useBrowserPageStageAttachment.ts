import { type MutableRefObject, type RefObject,useCallback, useRef } from 'react'
import { rendererIpc } from '@/ipc'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { BrowserNavigationHistoryRestore } from '@shared/types'
import type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'
import type { BrowserPageDisplayState } from '@hooks/chat/browser/useBrowserPageStageLoadingDelays'
import { useLatest } from '@hooks/generic'

const log = Log.tag('browser-page-stage-attachment')

export interface UseBrowserPageStageAttachmentOptions {
  sessionId: string
  hasBrowserContext: boolean
  webviewRef: RefObject<BrowserWebviewElement | null>
  navigationHistory: BrowserNavigationHistoryRestore | undefined
  setPageState: (state: BrowserPageDisplayState) => void
  setPresentationError: (message: string | null) => void
  beginPagePresenting: () => void
  endPagePresenting: () => void
}

export interface BrowserPageStageAttachment {
  browserUrlRef: MutableRefObject<string | null>
  pendingAttachKeyRef: MutableRefObject<string | null>
  lastAttachKeyRef: MutableRefObject<string | null>
  clearAttachRetry: () => void
  attachBrowserPage: () => Promise<boolean>
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
}

export function useBrowserPageStageAttachment({
  sessionId,
  hasBrowserContext,
  webviewRef,
  navigationHistory,
  setPageState,
  setPresentationError,
  beginPagePresenting,
  endPagePresenting,
}: UseBrowserPageStageAttachmentOptions): BrowserPageStageAttachment {
  const sessionIdRef = useLatest(sessionId)
  const navigationHistoryLatest = useLatest(navigationHistory)

  const attachRetryTimerRef = useRef<number | null>(null)
  const attachRetryAttemptsRef = useRef(0)
  const pendingAttachKeyRef = useRef<string | null>(null)
  const lastAttachKeyRef = useRef<string | null>(null)
  const browserUrlRef = useRef<string | null>(null)

  const clearAttachRetry = useCallback((): void => {
    if (attachRetryTimerRef.current === null) {
      return
    }

    window.clearTimeout(attachRetryTimerRef.current)
    attachRetryTimerRef.current = null
  }, [])

  const attachBrowserPage = useCallback(async (): Promise<boolean> => {
    const targetSessionId = sessionId

    if (!hasBrowserContext) {
      return true
    }

    let webContentsId: number | undefined
    try {
      const candidateWebContentsId = webviewRef.current?.getWebContentsId()
      webContentsId =
        typeof candidateWebContentsId === 'number' && candidateWebContentsId > 0
          ? candidateWebContentsId
          : undefined
    } catch (error) {
      log.debug('读取 webview webContentsId 失败，等待下一次浏览器挂载', {
        sessionId: targetSessionId,
        error: String(error),
      })
      webContentsId = undefined
    }
    if (!webContentsId) {
      return false
    }

    const attachKey = [targetSessionId, webContentsId, browserUrlRef.current ?? ''].join(':')

    if (pendingAttachKeyRef.current === attachKey || lastAttachKeyRef.current === attachKey) {
      return true
    }

    try {
      pendingAttachKeyRef.current = attachKey
      const state = Result.unwrap(
        await rendererIpc.attachBrowserPage(
          targetSessionId,
          webContentsId,
          navigationHistoryLatest.current,
        )
      )

      if (sessionIdRef.current !== targetSessionId) {
        return true
      }

      lastAttachKeyRef.current = attachKey
      attachRetryAttemptsRef.current = 0
      setPageState({
        canGoBack: state.canGoBack,
        canGoForward: state.canGoForward,
        url: state.url,
        title: state.title,
      })
      setPresentationError(null)
    } catch (err) {
      if (sessionIdRef.current === targetSessionId) {
        setPresentationError(AppError.from(err).message)
      }
    } finally {
      if (pendingAttachKeyRef.current === attachKey) {
        pendingAttachKeyRef.current = null
      }
    }

    return true
  }, [
    hasBrowserContext,
    navigationHistoryLatest,
    sessionId,
    sessionIdRef,
    setPageState,
    setPresentationError,
    webviewRef,
  ])

  const requestAttachBrowserPage = useCallback(
    (options: { showLoading?: boolean } = {}): void => {
      if (!hasBrowserContext) {
        return
      }

      if (options.showLoading === true) {
        beginPagePresenting()
      }

      if (attachRetryTimerRef.current !== null) {
        return
      }

      const runAttach = async (): Promise<void> => {
        attachRetryTimerRef.current = null
        const didAttach = await attachBrowserPage()

        if (didAttach) {
          attachRetryAttemptsRef.current = 0
          endPagePresenting()
          return
        }

        if (!hasBrowserContext || attachRetryAttemptsRef.current >= 25) {
          endPagePresenting()
          return
        }

        attachRetryAttemptsRef.current += 1
        attachRetryTimerRef.current = window.setTimeout(() => {
          void runAttach()
        }, 80)
      }

      attachRetryTimerRef.current = window.setTimeout(() => {
        void runAttach()
      }, 0)
    },
    [attachBrowserPage, beginPagePresenting, endPagePresenting, hasBrowserContext]
  )

  return {
    browserUrlRef,
    pendingAttachKeyRef,
    lastAttachKeyRef,
    clearAttachRetry,
    attachBrowserPage,
    requestAttachBrowserPage,
  }
}
