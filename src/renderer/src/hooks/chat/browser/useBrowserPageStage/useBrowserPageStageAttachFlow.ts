import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useCallback,
  useRef,
} from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { BrowserNavigationHistoryRestore } from '@shared/types'
import type {
  BrowserPageDisplayState,
  BrowserWebviewElement,
} from '@hooks/chat/browser/useBrowserPageStage/types'
import { useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

const log = Log.tag('browser-page-stage-attach-flow')

export interface UseBrowserPageStageAttachFlowParams {
  sessionId: string
  hasBrowserContext: boolean
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  navigationHistoryLatest: MutableRefObject<BrowserNavigationHistoryRestore | undefined>
  sessionIdRef: MutableRefObject<string>
  browserUrlRef: MutableRefObject<Nullable<string>>
  beginPagePresenting: () => void
  endPagePresenting: () => void
  setPageState: Dispatch<SetStateAction<BrowserPageDisplayState>>
  setPresentationError: Dispatch<SetStateAction<Nullable<string>>>
}

export interface UseBrowserPageStageAttachFlowReturn {
  clearAttachRetry: () => void
  attachBrowserPage: () => Promise<boolean>
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
  pendingAttachKeyRef: MutableRefObject<Nullable<string>>
  lastAttachKeyRef: MutableRefObject<Nullable<string>>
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
  const timers = useTimerScope('useBrowserPageStageAttachFlow')
  const attachRetryTimerRef = useRef<TimerLease>(null)
  const attachRetryAttemptsRef = useRef(0)
  const pendingAttachKeyRef = useRef<string>(null)
  const lastAttachKeyRef = useRef<string>(null)

  const clearAttachRetry = useCallback((): void => {
    if (attachRetryTimerRef.current == null) {
      return
    }

    attachRetryTimerRef.current.cancel()
    attachRetryTimerRef.current = null
  }, [])

  // 通过 ref 读取的值会保持最新，无需把这些引用逐个列进依赖项。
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
      log.debug('读取浏览器 webContents 标识以附加流程失败', {
        sessionId: targetSessionId,
        error,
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
        await rendererIpc.browser.attachBrowserPage(
          targetSessionId,
          webContentsId,
          navigationHistoryLatest.current || undefined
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

      if (attachRetryTimerRef.current != null) {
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
        attachRetryTimerRef.current = timers.after(
          80,
          () => {
            void runAttach()
          },
          { label: 'browser.attach.retry' }
        )
      }

      attachRetryTimerRef.current = timers.after(
        0,
        () => {
          void runAttach()
        },
        { label: 'browser.attach.initial' }
      )
    },
    [attachBrowserPage, beginPagePresenting, endPagePresenting, hasBrowserContext, timers]
  )

  return {
    clearAttachRetry,
    attachBrowserPage,
    requestAttachBrowserPage,
    pendingAttachKeyRef,
    lastAttachKeyRef,
  }
}
