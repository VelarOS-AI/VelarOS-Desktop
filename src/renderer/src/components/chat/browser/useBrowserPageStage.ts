import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserPageNavigationAction,
  BrowserPageWindowState,
  BrowserSiteContext,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

type BrowserPageDisplayState = Pick<
  BrowserPageWindowState,
  'canGoBack' | 'canGoForward' | 'url' | 'title'
>

interface BrowserPageStageOptions {
  sessionId: string
  browserContext: BrowserSiteContext | null
  onExit?: () => Promise<void> | void
}

export interface BrowserPageStageController {
  viewportRef: RefObject<HTMLDivElement | null>
  browserContext: BrowserSiteContext | null
  presentationError: string | null
  addressLabel: string
  isCapturing: boolean
  isExiting: boolean
  isNavigating: boolean
  pageState: BrowserPageDisplayState
  navigate: (action: BrowserPageNavigationAction) => Promise<void>
  captureScreenshot: () => Promise<void>
  exitBrowser: () => Promise<void>
}

const EmptyBrowserPageState: BrowserPageDisplayState = {
  canGoBack: false,
  canGoForward: false,
  url: null,
  title: null,
}

function getAddressLabel(url: string): string {
  try {
    const parsedUrl = new URL(url)
    return parsedUrl.host || parsedUrl.origin
  } catch {
    return url
  }
}

export function useBrowserPageStage({
  sessionId,
  browserContext,
  onExit,
}: BrowserPageStageOptions): BrowserPageStageController {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [presentationError, setPresentationError] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isExiting, setIsExiting] = useState(false)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)
  const [navigationAction, setNavigationAction] = useState<BrowserPageNavigationAction | null>(
    null
  )
  const hasBrowserContext = !!browserContext
  const browserUrl = browserContext?.url ?? null
  const isNavigating = navigationAction !== null
  const addressUrl = pageState.url ?? browserUrl
  const addressLabel = useMemo(
    () => (addressUrl ? getAddressLabel(addressUrl) : t('browser.stageTitle')),
    [addressUrl, t]
  )

  const attachBrowserPage = useCallback(async (): Promise<void> => {
    const element = viewportRef.current
    if (!hasBrowserContext || !element) {
      return
    }

    const rect = element.getBoundingClientRect()
    if (rect.width < 240 || rect.height < 180) {
      return
    }

    try {
      const state = Result.unwrap(
        await window.api.attachBrowserPage(sessionId, {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        })
      )
      setPageState({
        canGoBack: state.canGoBack,
        canGoForward: state.canGoForward,
        url: state.url,
        title: state.title,
      })
      setPresentationError(null)
    } catch (err) {
      setPresentationError(AppError.from(err).message)
    }
  }, [hasBrowserContext, sessionId])

  const navigate = useCallback(
    async (action: BrowserPageNavigationAction): Promise<void> => {
      if (!browserContext || navigationAction) {
        return
      }

      try {
        setNavigationAction(action)
        const result = Result.unwrap(
          await window.api.navigateBrowserPage(sessionId, {
            action,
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
        void attachBrowserPage()
      }
    },
    [attachBrowserPage, browserContext, message, navigationAction, sessionId, t]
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
      void attachBrowserPage()
    }
  }, [attachBrowserPage, browserContext, isCapturing, message, sessionId, t])

  const exitBrowser = useCallback(async (): Promise<void> => {
    if (isExiting) {
      return
    }

    let didExit = false
    try {
      setIsExiting(true)
      Result.unwrap(await window.api.leaveBrowserSite(sessionId))
      didExit = true
      await onExit?.()
    } catch (err) {
      message.error({
        title: t('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      if (!didExit) {
        setIsExiting(false)
      }
    }
  }, [isExiting, message, onExit, sessionId, t])

  useEffect(() => {
    const element = viewportRef.current
    if (!hasBrowserContext || !element) {
      setPageState(EmptyBrowserPageState)
      return
    }

    void attachBrowserPage()
    const resizeObserver = new ResizeObserver(() => {
      void attachBrowserPage()
    })
    resizeObserver.observe(element)
    window.addEventListener('resize', attachBrowserPage)

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', attachBrowserPage)
      void window.api.detachBrowserPage(sessionId)
    }
  }, [attachBrowserPage, hasBrowserContext, sessionId])

  useEffect(() => {
    if (!hasBrowserContext || !browserUrl) {
      return
    }

    void attachBrowserPage()
  }, [attachBrowserPage, browserUrl, hasBrowserContext])

  return {
    viewportRef,
    browserContext,
    presentationError,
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
