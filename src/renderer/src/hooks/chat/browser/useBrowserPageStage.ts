import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserPageNavigationAction,
  BrowserPageWindowState,
  BrowserSiteContext,
  BrowserNavigationHistoryRestore,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '@/utils/browser/browserAddress.utils'

type BrowserPageDisplayState = Pick<
  BrowserPageWindowState,
  'canGoBack' | 'canGoForward' | 'url' | 'title'
>
export type BrowserWebviewElement = HTMLElement & {
  getWebContentsId: () => number
}

interface BrowserPageStageOptions {
  sessionId: string
  browserContext: BrowserSiteContext | null
  navigationHistory?: BrowserNavigationHistoryRestore | null
  onExit?: () => Promise<void> | void
}

export interface BrowserPageStageController {
  viewportRef: RefObject<HTMLDivElement | null>
  webviewRef: RefObject<BrowserWebviewElement | null>
  browserContext: BrowserSiteContext | null
  presentationError: string | null
  addressUrl: string | null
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

const EmptyBrowserPageState: BrowserPageDisplayState = {
  canGoBack: false,
  canGoForward: false,
  url: null,
  title: null,
}

const BrowserLoadingMinimumMs = 280

const getRemainingLoadingDelay = (startedAt: number): number => {
  if (startedAt <= 0) {
    return 0
  }

  return Math.max(0, BrowserLoadingMinimumMs - (Date.now() - startedAt))
}

export function useBrowserPageStage({
  sessionId,
  browserContext,
  navigationHistory,
  onExit,
}: BrowserPageStageOptions): BrowserPageStageController {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const webviewRef = useRef<BrowserWebviewElement | null>(null)
  const attachRetryTimerRef = useRef<number | null>(null)
  const attachRetryAttemptsRef = useRef(0)
  const pendingAttachKeyRef = useRef<string | null>(null)
  const lastAttachKeyRef = useRef<string | null>(null)
  const browserUrlRef = useRef<string | null>(null)
  const pageNavigationUrlRef = useRef<string | null>(null)
  const isPageSiteSwitchPendingRef = useRef(false)
  const pagePresentingStartedAtRef = useRef(0)
  const pagePresentingClearTimerRef = useRef<number | null>(null)
  const webviewLoadingStartedAtRef = useRef(0)
  const webviewLoadingClearTimerRef = useRef<number | null>(null)
  const navigationHistoryRef = useRef<BrowserNavigationHistoryRestore | null>(
    navigationHistory ?? null
  )
  const [presentationError, setPresentationError] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isExiting, setIsExiting] = useState(false)
  const [isPagePresenting, setIsPagePresenting] = useState(false)
  const [isWebviewLoading, setIsWebviewLoading] = useState(false)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)
  const [navigationAction, setNavigationAction] = useState<BrowserPageNavigationAction | null>(null)
  const hasBrowserContext = !!browserContext
  const browserUrl = browserContext?.url ?? null
  const isNavigating = navigationAction !== null
  const pageAddressUrl = resolveBrowserAddressUrl(pageState.url, null)
  const browserAddressUrl = resolveBrowserAddressUrl(browserUrl, null)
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
  pageNavigationUrlRef.current = pageNavigationUrl
  isPageSiteSwitchPendingRef.current = isPageSiteSwitchPending
  const addressUrl = resolveBrowserAddressUrl(pageState.url, browserUrl)
  const addressLabel = useMemo(
    () => formatBrowserAddressLabel(addressUrl, t('browser.stageTitle')),
    [addressUrl, t]
  )

  const clearAttachRetry = useCallback((): void => {
    if (attachRetryTimerRef.current === null) {
      return
    }

    window.clearTimeout(attachRetryTimerRef.current)
    attachRetryTimerRef.current = null
  }, [])

  const clearPagePresentingTimer = useCallback((): void => {
    if (pagePresentingClearTimerRef.current === null) {
      return
    }

    window.clearTimeout(pagePresentingClearTimerRef.current)
    pagePresentingClearTimerRef.current = null
  }, [])

  const beginPagePresenting = useCallback((): void => {
    clearPagePresentingTimer()
    pagePresentingStartedAtRef.current = Date.now()
    setIsPagePresenting(true)
  }, [clearPagePresentingTimer])

  const endPagePresenting = useCallback((): void => {
    const delay = getRemainingLoadingDelay(pagePresentingStartedAtRef.current)
    clearPagePresentingTimer()

    if (delay <= 0) {
      setIsPagePresenting(false)
      pagePresentingStartedAtRef.current = 0
      return
    }

    pagePresentingClearTimerRef.current = window.setTimeout(() => {
      pagePresentingClearTimerRef.current = null
      pagePresentingStartedAtRef.current = 0
      setIsPagePresenting(false)
    }, delay)
  }, [clearPagePresentingTimer])

  const clearWebviewLoadingTimer = useCallback((): void => {
    if (webviewLoadingClearTimerRef.current === null) {
      return
    }

    window.clearTimeout(webviewLoadingClearTimerRef.current)
    webviewLoadingClearTimerRef.current = null
  }, [])

  const beginWebviewLoading = useCallback((): void => {
    clearWebviewLoadingTimer()
    webviewLoadingStartedAtRef.current = Date.now()
    setIsWebviewLoading(true)
  }, [clearWebviewLoadingTimer])

  const endWebviewLoading = useCallback((): void => {
    const delay = getRemainingLoadingDelay(webviewLoadingStartedAtRef.current)
    clearWebviewLoadingTimer()

    if (delay <= 0) {
      setIsWebviewLoading(false)
      webviewLoadingStartedAtRef.current = 0
      return
    }

    webviewLoadingClearTimerRef.current = window.setTimeout(() => {
      webviewLoadingClearTimerRef.current = null
      webviewLoadingStartedAtRef.current = 0
      setIsWebviewLoading(false)
    }, delay)
  }, [clearWebviewLoadingTimer])

  const resetPageLoadingState = useCallback((): void => {
    clearPagePresentingTimer()
    clearWebviewLoadingTimer()
    pagePresentingStartedAtRef.current = 0
    webviewLoadingStartedAtRef.current = 0
    setIsPagePresenting(false)
    setIsWebviewLoading(false)
  }, [clearPagePresentingTimer, clearWebviewLoadingTimer])

  useEffect(() => {
    navigationHistoryRef.current = navigationHistory ?? null
  }, [navigationHistory])

  const attachBrowserPage = useCallback(async (): Promise<boolean> => {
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

    const attachKey = [sessionId, webContentsId, browserUrlRef.current ?? ''].join(':')

    if (pendingAttachKeyRef.current === attachKey || lastAttachKeyRef.current === attachKey) {
      return true
    }

    try {
      pendingAttachKeyRef.current = attachKey
      const state = Result.unwrap(
        await window.api.attachBrowserPage(
          sessionId,
          webContentsId,
          navigationHistoryRef.current ?? undefined
        )
      )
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
      setPresentationError(AppError.from(err).message)
    } finally {
      if (pendingAttachKeyRef.current === attachKey) {
        pendingAttachKeyRef.current = null
      }
    }

    return true
  }, [hasBrowserContext, sessionId])

  const requestAttachBrowserPage = useCallback((options: { showLoading?: boolean } = {}): void => {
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
  }, [attachBrowserPage, beginPagePresenting, endPagePresenting, hasBrowserContext])

  const navigate = useCallback(
    async (action: BrowserPageNavigationAction, url?: string): Promise<void> => {
      if (!browserContext || navigationAction) {
        return
      }

      const nextUrl = url?.trim()
      if (action === 'goto' && !nextUrl) {
        return
      }

      let didNavigate = false
      try {
        setNavigationAction(action)
        const result = Result.unwrap(
          await window.api.navigateBrowserPage(sessionId, {
            action,
            ...(action === 'goto' ? { url: nextUrl } : {}),
          })
        )
        setPageState({
          canGoBack: result.canGoBack,
          canGoForward: result.canGoForward,
          url: result.url,
          title: result.title,
        })
        setPresentationError(null)
        didNavigate = true
      } catch (err) {
        message.error({
          title: t('browser.navigationFailed'),
          description: AppError.from(err).message,
          showClose: true,
        })
      } finally {
        setNavigationAction(null)
        if (didNavigate) {
          requestAttachBrowserPage()
        }
      }
    },
    [browserContext, message, navigationAction, requestAttachBrowserPage, sessionId, t]
  )

  const captureScreenshot = useCallback(async (): Promise<void> => {
    if (!browserContext || isCapturing) {
      return
    }

    const rect = viewportRef.current?.getBoundingClientRect()
    const width = rect ? Math.round(rect.width) : undefined
    const height = rect ? Math.round(rect.height) : undefined

    try {
      setIsCapturing(true)
      const screenshot = Result.unwrap(
        await window.api.captureBrowserPageScreenshot(sessionId, {
          width,
          height,
        })
      )

      message.success({
        title: t('browser.screenshotSaved'),
        description: screenshot.relativePath,
        actionLabel: t('browser.openScreenshot'),
        showClose: true,
        onAction: () => {
          void window.api.openPath(sessionId, screenshot.path)
        },
      })
    } catch (err) {
      message.error({
        title: t('browser.screenshotFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsCapturing(false)
      requestAttachBrowserPage()
    }
  }, [browserContext, isCapturing, message, requestAttachBrowserPage, sessionId, t])

  const exitBrowser = useCallback(async (): Promise<void> => {
    if (isExiting) {
      return
    }

    try {
      setIsExiting(true)
      if (onExit) {
        await onExit()
      } else {
        Result.unwrap(await window.api.leaveBrowserSite(sessionId))
      }
      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      browserUrlRef.current = null
      setPageState(EmptyBrowserPageState)
      resetPageLoadingState()
      setPresentationError(null)
    } catch (err) {
      message.error({
        title: t('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsExiting(false)
    }
  }, [clearAttachRetry, isExiting, message, onExit, resetPageLoadingState, sessionId, t])

  useLayoutEffect(() => {
    if (!hasBrowserContext) {
      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      setPageState(EmptyBrowserPageState)
      resetPageLoadingState()
      return
    }

    requestAttachBrowserPage({ showLoading: true })
    const webview = webviewRef.current
    const handleWebviewAttach = (): void => {
      requestAttachBrowserPage({ showLoading: true })
    }
    const handleWebviewStartLoading = (): void => {
      beginWebviewLoading()
    }
    const handleWebviewStopLoading = (): void => {
      endWebviewLoading()
      requestAttachBrowserPage()
    }
    const handleWebviewNavigate = (): void => {
      requestAttachBrowserPage()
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
      void window.api.detachBrowserPage(sessionId)
    }
  }, [
    beginWebviewLoading,
    clearAttachRetry,
    endWebviewLoading,
    hasBrowserContext,
    requestAttachBrowserPage,
    resetPageLoadingState,
    sessionId,
  ])

  useEffect(() => {
    browserUrlRef.current = browserUrl

    if (!hasBrowserContext || !browserUrl) {
      return
    }

    lastAttachKeyRef.current = null
    requestAttachBrowserPage({
      showLoading: !pageNavigationUrlRef.current || isPageSiteSwitchPendingRef.current,
    })
  }, [browserUrl, hasBrowserContext, requestAttachBrowserPage])

  return {
    viewportRef,
    webviewRef,
    browserContext,
    presentationError,
    addressUrl,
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
