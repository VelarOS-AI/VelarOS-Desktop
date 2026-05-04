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
import { formatBrowserAddressLabel, resolveBrowserAddressUrl } from '@/utils/browserAddress.utils'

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

function getBrowserSiteKey(url: string | null | undefined): string | null {
  const value = url?.trim()
  if (!value) {
    return null
  }

  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`

  try {
    const parsedUrl = new URL(candidate)
    return parsedUrl.origin && parsedUrl.origin !== 'null'
      ? parsedUrl.origin.toLowerCase()
      : parsedUrl
          .toString()
          .replace(/[?#].*$/, '')
          .toLowerCase()
  } catch {
    return value.toLowerCase()
  }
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
  const [presentationError, setPresentationError] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isExiting, setIsExiting] = useState(false)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)
  const [navigationAction, setNavigationAction] = useState<BrowserPageNavigationAction | null>(null)
  const hasBrowserContext = !!browserContext
  const browserUrl = browserContext?.url ?? null
  const isNavigating = navigationAction !== null
  const pageAddressUrl = resolveBrowserAddressUrl(pageState.url, null)
  const browserAddressUrl = resolveBrowserAddressUrl(browserUrl, null)
  const shouldPreferBrowserUrl =
    !!pageAddressUrl &&
    !!browserAddressUrl &&
    getBrowserSiteKey(pageAddressUrl) !== getBrowserSiteKey(browserAddressUrl)
  const addressUrl = shouldPreferBrowserUrl
    ? browserAddressUrl
    : resolveBrowserAddressUrl(pageState.url, browserUrl)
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
        await window.api.attachBrowserPage(sessionId, webContentsId, navigationHistory ?? undefined)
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
  }, [hasBrowserContext, navigationHistory, sessionId])

  const requestAttachBrowserPage = useCallback((): void => {
    if (!hasBrowserContext || attachRetryTimerRef.current !== null) {
      return
    }

    const runAttach = async (): Promise<void> => {
      attachRetryTimerRef.current = null
      const didAttach = await attachBrowserPage()

      if (didAttach) {
        attachRetryAttemptsRef.current = 0
        return
      }

      if (!hasBrowserContext || attachRetryAttemptsRef.current >= 25) {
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
  }, [attachBrowserPage, hasBrowserContext])

  const navigate = useCallback(
    async (action: BrowserPageNavigationAction, url?: string): Promise<void> => {
      if (!browserContext || navigationAction) {
        return
      }

      const nextUrl = url?.trim()
      if (action === 'goto' && !nextUrl) {
        return
      }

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
      } catch (err) {
        message.error({
          title: t('browser.navigationFailed'),
          description: AppError.from(err).message,
          showClose: true,
        })
      } finally {
        setNavigationAction(null)
        requestAttachBrowserPage()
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
  }, [clearAttachRetry, isExiting, message, onExit, sessionId, t])

  useLayoutEffect(() => {
    if (!hasBrowserContext) {
      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      setPageState(EmptyBrowserPageState)
      return
    }

    requestAttachBrowserPage()
    const webview = webviewRef.current
    webview?.addEventListener('did-attach', requestAttachBrowserPage)

    return () => {
      clearAttachRetry()
      webview?.removeEventListener('did-attach', requestAttachBrowserPage)
      void window.api.detachBrowserPage(sessionId)
    }
  }, [clearAttachRetry, hasBrowserContext, requestAttachBrowserPage, sessionId])

  useEffect(() => {
    browserUrlRef.current = browserUrl

    if (!hasBrowserContext || !browserUrl) {
      return
    }

    lastAttachKeyRef.current = null
    requestAttachBrowserPage()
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
    pageState,
    navigate,
    captureScreenshot,
    exitBrowser,
  }
}
