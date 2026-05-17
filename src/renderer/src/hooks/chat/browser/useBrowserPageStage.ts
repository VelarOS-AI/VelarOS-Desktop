import { type RefObject,useEffect, useLayoutEffect, useMemo, useRef, useState,  } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationAction,
  BrowserSiteContext,
} from '@shared/types'
import type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'
import { useBrowserPageStageAttachment } from '@hooks/chat/browser/useBrowserPageStageAttachment'
import {
  type BrowserPageDisplayState,
  EmptyBrowserPageState,
  useBrowserPageStageLoadingDelays,
} from '@hooks/chat/browser/useBrowserPageStageLoadingDelays'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '@utils/browser/browserAddress.utils'
import { rendererIpc } from '@/ipc'

export type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'

interface BrowserPageStageOptions {
  sessionId: string
  browserContext: Nullable<BrowserSiteContext>
  navigationHistory?: BrowserNavigationHistoryRestore
  onExit?: () => Promise<void> | void
}

export interface BrowserPageStageController {
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  browserContext: Nullable<BrowserSiteContext>
  presentationError: Nullable<string>
  addressUrl?: string
  addressLabel: string
  isCapturing: boolean
  isExiting: boolean
  isNavigating: boolean
  isPagePending: boolean
  pageState: BrowserPageDisplayState
  navigate: (action: BrowserPageNavigationAction, url?: string) => Promise<void>
  captureScreenshot: () => Promise<void>
  exitBrowser: () => Promise<void>
}

export function useBrowserPageStage({
  sessionId,
  browserContext,
  navigationHistory,
  onExit,
}: BrowserPageStageOptions): BrowserPageStageController {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const viewportRef = useRef<HTMLDivElement>(null)
  const webviewRef = useRef<BrowserWebviewElement>(null)
  const sessionIdRef = useLatest(sessionId)
  const onExitLatest = useLatest(onExit)

  const [presentationError, setPresentationError] = useState<Nullable<string>>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const isCapturingRef = useLatest(isCapturing)
  const [isExiting, setIsExiting] = useState(false)
  const isExitingRef = useLatest(isExiting)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)
  const [navigationAction, setNavigationAction] = useState<Nullable<BrowserPageNavigationAction>>(null)
  const navigationActionRef = useLatest(navigationAction)

  const {
    isPagePresenting,
    isWebviewLoading,
    beginPagePresenting,
    endPagePresenting,
    beginWebviewLoading,
    endWebviewLoading,
    resetPageLoadingState,
  } = useBrowserPageStageLoadingDelays()

  const hasBrowserContext = !!browserContext
  const browserUrl = (isPresent(browserContext?.url) ? browserContext?.url : null)
  const isNavigating = navigationAction != null
  const pageAddressUrl = resolveBrowserAddressUrl(pageState.url, browserUrl)
  const browserAddressUrl = resolveBrowserAddressUrl(browserUrl, pageState.url)
  const pageNavigationUrl = resolveBrowserNavigationInput(pageAddressUrl)
  const browserNavigationUrl = resolveBrowserNavigationInput(browserAddressUrl)
  const pageSiteKey = getBrowserSiteKey(pageNavigationUrl)
  const browserSiteKey = getBrowserSiteKey(browserNavigationUrl)
  const isPageTargetPending =
    hasBrowserContext &&
    !!browserNavigationUrl &&
    (!pageNavigationUrl || pageNavigationUrl !== browserNavigationUrl)
  const isPageSiteSwitchPending =
    isPageTargetPending && !!pageSiteKey && !!browserSiteKey && pageSiteKey !== browserSiteKey
  const shouldMaskTargetPending =
    isPageTargetPending && (!pageNavigationUrl || isPageSiteSwitchPending)
  const isPagePending =
    isPagePresenting || isWebviewLoading || isNavigating || shouldMaskTargetPending
  const pageNavigationUrlLatest = useLatest(pageNavigationUrl)
  const isPageSiteSwitchPendingLatest = useLatest(isPageSiteSwitchPending)

  const {
    browserUrlRef,
    pendingAttachKeyRef,
    lastAttachKeyRef,
    clearAttachRetry,
    requestAttachBrowserPage,
  } = useBrowserPageStageAttachment({
    sessionId,
    hasBrowserContext,
    webviewRef,
    navigationHistory,
    setPageState,
    setPresentationError,
    beginPagePresenting,
    endPagePresenting,
  })

  const addressUrl = resolveBrowserAddressUrl(pageState.url, browserUrl)
  const addressLabel = useMemo(
    () => formatBrowserAddressLabel(addressUrl, t('browser.stageTitle')),
    [addressUrl, t]
  )

  const requestAttachBrowserPageLatest = useLatest(requestAttachBrowserPage)
  const beginWebviewLoadingLatest = useLatest(beginWebviewLoading)
  const endWebviewLoadingLatest = useLatest(endWebviewLoading)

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
            ...(action === 'goto' ? { url: nextUrl } : {}),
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
          requestAttachBrowserPage()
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
        requestAttachBrowserPage()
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

      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      browserUrlRef.current = null
      setPageState(EmptyBrowserPageState)
      resetPageLoadingState()
      setPresentationError(null)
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

  useLayoutEffect(() => {
    if (!hasBrowserContext) {
      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      setPageState(EmptyBrowserPageState)
      resetPageLoadingState()
      return
    }

    requestAttachBrowserPageLatest.current({ showLoading: true })
    const webview = webviewRef.current
    const handleWebviewAttach = (): void => {
      requestAttachBrowserPageLatest.current({ showLoading: true })
    }
    const handleWebviewStartLoading = (): void => {
      beginWebviewLoadingLatest.current()
    }
    const handleWebviewStopLoading = (): void => {
      endWebviewLoadingLatest.current()
      requestAttachBrowserPageLatest.current()
    }
    const handleWebviewNavigate = (): void => {
      requestAttachBrowserPageLatest.current()
    }
    webview?.addEventListener('did-attach', handleWebviewAttach)
    webview?.addEventListener('did-start-loading', handleWebviewStartLoading)
    webview?.addEventListener('did-stop-loading', handleWebviewStopLoading)
    webview?.addEventListener('did-fail-load', handleWebviewStopLoading)
    webview?.addEventListener('did-navigate', handleWebviewNavigate)
    webview?.addEventListener('did-navigate-in-page', handleWebviewNavigate)

    return () => {
      clearAttachRetry()
      webview?.removeEventListener('did-attach', handleWebviewAttach)
      webview?.removeEventListener('did-start-loading', handleWebviewStartLoading)
      webview?.removeEventListener('did-stop-loading', handleWebviewStopLoading)
      webview?.removeEventListener('did-fail-load', handleWebviewStopLoading)
      webview?.removeEventListener('did-navigate', handleWebviewNavigate)
      webview?.removeEventListener('did-navigate-in-page', handleWebviewNavigate)
      void rendererIpc.browser.detachBrowserPage(sessionId)
    }
  }, [clearAttachRetry, hasBrowserContext, resetPageLoadingState, sessionId])

  useEffect(() => {
    browserUrlRef.current = browserUrl

    if (!hasBrowserContext || !browserUrl) {
      return
    }

    lastAttachKeyRef.current = null
    requestAttachBrowserPageLatest.current({
      showLoading:
        !pageNavigationUrlLatest.current || isPageSiteSwitchPendingLatest.current,
    })
  }, [browserUrl, hasBrowserContext])

  return {
    viewportRef,
    webviewRef,
    browserContext,
    presentationError,
    addressUrl: addressUrl || undefined,
    addressLabel,
    isCapturing,
    isExiting,
    isNavigating,
    isPagePending,
    pageState,
    navigate,
    captureScreenshot,
    exitBrowser,
  }
}
