import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type {
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationAction,
  BrowserSiteContext,
} from '@shared/types'
import {
  type BrowserPageDisplayState,
  type BrowserWebviewElement,
  EmptyBrowserPageState,
} from '@hooks/chat/browser/browserPageStage.shared'
import { useBrowserPageStageActions } from '@hooks/chat/browser/useBrowserPageStageActions'
import { useBrowserPageStageAttachment } from '@hooks/chat/browser/useBrowserPageStageAttachment'
import { useBrowserPageStageLoadingDelays } from '@hooks/chat/browser/useBrowserPageStageLoadingDelays'
import { useLatest } from '@hooks/generic'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'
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
  const { t } = useI18n()
  const viewportRef = useRef<HTMLDivElement>(null)
  const webviewRef = useRef<BrowserWebviewElement>(null)

  const [presentationError, setPresentationError] = useState<Nullable<string>>(null)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)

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
  const browserUrl = toNullable(browserContext?.url)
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

  const { isCapturing, isExiting, isNavigating, navigate, captureScreenshot, exitBrowser } =
    useBrowserPageStageActions({
      sessionId,
      browserContext,
      viewportRef,
      onExit,
      setPageState,
      setPresentationError,
      resetPageLoadingState,
      attachment: {
        browserUrlRef,
        pendingAttachKeyRef,
        lastAttachKeyRef,
        clearAttachRetry,
        requestAttachBrowserPage,
      },
    })
  const isPagePending =
    isPagePresenting || isWebviewLoading || isNavigating || shouldMaskTargetPending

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
      showLoading: !pageNavigationUrlLatest.current || isPageSiteSwitchPendingLatest.current,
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
