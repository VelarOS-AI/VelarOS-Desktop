import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useState,
} from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { BrowserPageNavigationAction, BrowserSiteContext } from '@shared/types'
import {
  type BrowserPageDisplayState,
  EmptyBrowserPageState,
} from '@hooks/chat/browser/browserPageStage.shared'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

interface BrowserPageStageAttachmentControls {
  browserUrlRef: MutableRefObject<Nullable<string>>
  pendingAttachKeyRef: MutableRefObject<Nullable<string>>
  lastAttachKeyRef: MutableRefObject<Nullable<string>>
  clearAttachRetry: () => void
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
}

interface UseBrowserPageStageActionsOptions {
  sessionId: string
  browserContext: Nullable<BrowserSiteContext>
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  onExit?: () => Promise<void> | void
  setPageState: Dispatch<SetStateAction<BrowserPageDisplayState>>
  setPresentationError: Dispatch<SetStateAction<Nullable<string>>>
  resetPageLoadingState: () => void
  attachment: BrowserPageStageAttachmentControls
}

export interface BrowserPageStageActions {
  isCapturing: boolean
  isExiting: boolean
  isNavigating: boolean
  navigationAction: Nullable<BrowserPageNavigationAction>
  navigate: (action: BrowserPageNavigationAction, url?: string) => Promise<void>
  captureScreenshot: () => Promise<void>
  exitBrowser: () => Promise<void>
}

export function useBrowserPageStageActions({
  sessionId,
  browserContext,
  viewportRef,
  onExit,
  setPageState,
  setPresentationError,
  resetPageLoadingState,
  attachment,
}: UseBrowserPageStageActionsOptions): BrowserPageStageActions {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const sessionIdRef = useLatest(sessionId)
  const onExitLatest = useLatest(onExit)

  const [isCapturing, setIsCapturing] = useState(false)
  const isCapturingRef = useLatest(isCapturing)
  const [isExiting, setIsExiting] = useState(false)
  const isExitingRef = useLatest(isExiting)
  const [navigationAction, setNavigationAction] =
    useState<Nullable<BrowserPageNavigationAction>>(null)
  const navigationActionRef = useLatest(navigationAction)

  const resetStageAfterExit = useMemoizedFn((): void => {
    attachment.clearAttachRetry()
    attachment.pendingAttachKeyRef.current = null
    attachment.lastAttachKeyRef.current = null
    attachment.browserUrlRef.current = null
    setPageState(EmptyBrowserPageState)
    resetPageLoadingState()
    setPresentationError(null)
  })

  const navigate = useMemoizedFn(
    async (action: BrowserPageNavigationAction, url?: string): Promise<void> => {
      if (!browserContext || navigationActionRef.current) {
        return
      }

      const targetSessionId = sessionId
      const nextUrl = url?.trim()
      if (action === 'goto' && !nextUrl) {
        return
      }

      let didNavigate = false
      try {
        setNavigationAction(action)
        const result = Result.unwrap(
          await rendererIpc.browser.navigateBrowserPage(targetSessionId, {
            action,
            url: toOptional(action === 'goto' ? nextUrl : undefined),
          })
        )

        if (sessionIdRef.current === targetSessionId) {
          setPageState({
            canGoBack: result.canGoBack,
            canGoForward: result.canGoForward,
            url: result.url,
            title: result.title,
          })
          setPresentationError(null)
          didNavigate = true
        }
      } catch (err) {
        if (sessionIdRef.current === targetSessionId) {
          messageLatest.current.error({
            title: tLatest.current('browser.navigationFailed'),
            description: AppError.from(err).message,
            showClose: true,
          })
        }
      } finally {
        setNavigationAction(null)
        if (sessionIdRef.current === targetSessionId && didNavigate) {
          attachment.requestAttachBrowserPage()
        }
      }
    }
  )

  const captureScreenshot = useMemoizedFn(async (): Promise<void> => {
    if (!browserContext || isCapturingRef.current) {
      return
    }

    const targetSessionId = sessionId

    const rect = viewportRef.current?.getBoundingClientRect()
    const width = rect ? Math.round(rect.width) : undefined
    const height = rect ? Math.round(rect.height) : undefined

    try {
      setIsCapturing(true)
      const screenshot = Result.unwrap(
        await rendererIpc.browser.captureBrowserPageScreenshot(targetSessionId, {
          width,
          height,
        })
      )

      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.success({
        title: tLatest.current('browser.screenshotSaved'),
        description: screenshot.relativePath,
        actionLabel: tLatest.current('browser.openScreenshot'),
        showClose: true,
        onAction: () => {
          void rendererIpc.workspace.openPath(targetSessionId, screenshot.path)
        },
      })
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.error({
        title: tLatest.current('browser.screenshotFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsCapturing(false)
      if (sessionIdRef.current === targetSessionId) {
        attachment.requestAttachBrowserPage()
      }
    }
  })

  const exitBrowser = useMemoizedFn(async (): Promise<void> => {
    if (isExitingRef.current) {
      return
    }

    const targetSessionId = sessionId

    try {
      setIsExiting(true)
      const exitBrowserCustom = onExitLatest.current
      if (exitBrowserCustom) {
        await exitBrowserCustom()
      } else {
        Result.unwrap(await rendererIpc.workspace.leaveBrowserSite(targetSessionId))
      }

      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      resetStageAfterExit()
    } catch (err) {
      if (sessionIdRef.current !== targetSessionId) {
        return
      }

      messageLatest.current.error({
        title: tLatest.current('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsExiting(false)
    }
  })

  return {
    isCapturing,
    isExiting,
    isNavigating: isPresent(navigationAction),
    navigationAction,
    navigate,
    captureScreenshot,
    exitBrowser,
  }
}
