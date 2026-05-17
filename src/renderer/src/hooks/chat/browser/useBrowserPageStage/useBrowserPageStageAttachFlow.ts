import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction,useCallback, useRef } from 'react'
import { rendererIpc } from '@/ipc'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { BrowserNavigationHistoryRestore } from '@shared/types'
import type { BrowserPageDisplayState, BrowserWebviewElement } from '@hooks/chat/browser/useBrowserPageStage/types'

export interface UseBrowserPageStageAttachFlowParams {
  sessionId: string
  hasBrowserContext: boolean
  webviewRef: RefObject<BrowserWebviewElement | null>
  navigationHistoryLatest: MutableRefObject<BrowserNavigationHistoryRestore | undefined>
  sessionIdRef: MutableRefObject<string>
  browserUrlRef: MutableRefObject<string | null>
  beginPagePresenting: () => void
  endPagePresenting: () => void
  setPageState: Dispatch<SetStateAction<BrowserPageDisplayState>>
  setPresentationError: Dispatch<SetStateAction<string | null>>
}

export interface UseBrowserPageStageAttachFlowReturn {
  clearAttachRetry: () => void
  attachBrowserPage: () => Promise<boolean>
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
  pendingAttachKeyRef: MutableRefObject<string | null>
  lastAttachKeyRef: MutableRefObject<string | null>
}

export function useBrowserPageStageAttachFlow({
  sessionId,
  hasBrowserContext,
  webviewRef,
  navigationHistoryLatest,
  sessionIdRef,
  browserUrlRef,
  beginPagePresenting,
  endPagePresenting,
  setPageState,
  setPresentationError,
}: UseBrowserPageStageAttachFlowParams): UseBrowserPageStageAttachFlowReturn {
  const attachRetryTimerRef = useRef<number | null>(null)
  const attachRetryAttemptsRef = useRef(0)
  const pendingAttachKeyRef = useRef<string | null>(null)
  const lastAttachKeyRef = useRef<string | null>(null)

  const clearAttachRetry = useCallback((): void => {
    if (attachRetryTimerRef.current === null) {
      return
    }

    window.clearTimeout(attachRetryTimerRef.current)
    attachRetryTimerRef.current = null
  }, [])

  // Ref-backed reads (`webviewRef`, `browserUrlRef`, `navigationHistoryLatest`, `sessionIdRef`) stay current without listing refs in deps.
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
    } catch {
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
          navigationHistoryLatest.current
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
  }, [hasBrowserContext, sessionId, setPageState, setPresentationError])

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
    clearAttachRetry,
    attachBrowserPage,
    requestAttachBrowserPage,
    pendingAttachKeyRef,
    lastAttachKeyRef,
  }
}
