// 域：浏览器舞台的**装配根**（把附着、动作、视口、用户脚本面拼成一个可用的舞台）。
//
// ## 组织（三块，各自单一职责，读的顺序）
//  1. `useBrowserPageStageAttachment` —— 页面附着与重试（竞态防线见其文件头）；
//  2. `useBrowserPageStageActions` —— 导航/交互/截图等动作面（1452 行，本目录最大件）；
//  3. 本文件 —— 尺寸与视口同步、生命周期编排、把上面两块的能力面暴露给舞台组件。
//
// ## 关键不变量（改这些会破什么）
//  - **视口同步用 `useLayoutEffect` 不是 `useEffect`**：webContents 的贴合区域必须在浏览器
//    绘制前算完，否则用户会看到一帧错位（内容先按旧尺寸画一次再跳）。
//  - **附着与导航单向**：本层只在会话/scope 变化时请求附着，绝不因为「URL 看起来不对」去补
//    一次导航——那正是历史上页面闪烁振荡的起点（见 attachment 文件头）。
//  - **舞台可以不存在**：browser 空间未绑站点时舞台为空是**正常态**，不是错误态；这里的每
//    条路径都要能在「没有 webContents」时安静返回（曾有过「未绑站点即报错刷屏」的回归）。
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLatest, useMemoizedFn } from 'ahooks'

import type {
  BrowserElementSelection,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationAction,
  BrowserPageZoomOptions,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'
import { Log, toNullable } from '@velaros-ai/velaros/core'

import { areBrowserViewportsEqual } from '@shared/browser/browserViewport'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import {
  areBrowserSiteUrlsEquivalent,
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  resolveBrowserAddressUrl,
  resolveBrowserNavigationInput,
} from '@/utils/workspace/browserAddress.utils'

import {
  type BrowserPageCaptureFreeze,
  type BrowserPageDisplayState,
  type BrowserScreenshotShutter,
  type BrowserViewMode,
  type BrowserWebviewElement,
  EmptyBrowserPageState,
} from './browserPageStage.shared'
import { useBrowserPageStageActions } from './useBrowserPageStageActions'
import { useBrowserPageStageAttachment } from './useBrowserPageStageAttachment'
import { useBrowserPageStageLoadingDelays } from './useBrowserPageStageLoadingDelays'

export type { BrowserViewMode, BrowserWebviewElement } from './browserPageStage.shared'

const log = Log.tag('browser-page-stage')

interface BrowserPageStageOptions {
  sessionId: string
  scopeId: string
  browserContext: Nullable<BrowserSiteContext>
  navigationHistory?: BrowserNavigationHistoryRestore
  onScreenshotCaptured?: (
    sessionId: string,
    screenshot: BrowserScreenshotArtifact
  ) => boolean | Promise<boolean>
}

export interface BrowserPageStageController {
  scopeId: string
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  browserContext: Nullable<BrowserSiteContext>
  presentationError: Nullable<string>
  addressUrl?: string
  addressLabel: string
  isCapturing: boolean
  isNavigating: boolean
  isPagePending: boolean
  isPickingElement: boolean
  isSettingViewport: boolean
  isZooming: boolean
  isZoomOverlayVisible: boolean
  pageZoomFactor: number
  pageState: BrowserPageDisplayState
  browserViewMode: Nullable<BrowserViewMode>
  screenshotShutter: Nullable<BrowserScreenshotShutter>
  /** 截图期间盖在页面上的定格图；没在截是 null。 */
  captureFreeze: Nullable<BrowserPageCaptureFreeze>
  /** 定格图画出来了：告诉主进程可以开始截。 */
  confirmCaptureFreeze: (freezeId: string) => void
  navigate: (action: BrowserPageNavigationAction, url?: string) => Promise<void>
  captureScreenshot: () => Promise<void>
  dismissScreenshotShutter: (id: number) => void
  pickElement: (options?: {
    onSelection?: (selection: BrowserElementSelection) => void
  }) => Promise<Nullable<BrowserElementSelection>>
  stopPickingElement: () => Promise<Nullable<BrowserElementSelection>>
  setViewport: (viewport: BrowserViewportOptions) => Promise<boolean>
  setBrowserViewMode: (mode: BrowserViewMode, viewport: BrowserViewportOptions) => Promise<boolean>
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<void>
}

export function useBrowserPageStage({
  sessionId,
  scopeId,
  browserContext,
  navigationHistory,
  onScreenshotCaptured,
}: BrowserPageStageOptions): BrowserPageStageController {
  const { t } = useI18n()
  const viewportRef = useRef<HTMLDivElement>(null)
  const webviewRef = useRef<BrowserWebviewElement>(null)

  const [presentationError, setPresentationError] = useState<Nullable<string>>(null)
  const [pageState, setPageState] = useState<BrowserPageDisplayState>(EmptyBrowserPageState)
  const [browserViewMode, setBrowserViewModeState] =
    useState<Nullable<BrowserViewMode>>('fullscreen')
  const browserViewModeViewportRef = useRef<Nullable<BrowserViewportOptions>>(null)
  const browserViewportIntentRef = useRef<Nullable<BrowserViewportOptions>>(null)
  const [visibleReadyNavigationUrl, setVisibleReadyNavigationUrl] = useState<Nullable<string>>(null)
  const [captureFreeze, setCaptureFreeze] = useState<Nullable<BrowserPageCaptureFreeze>>(null)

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
  const pageStateNavigationUrl = resolveBrowserNavigationInput(pageState.url)
  const pageNavigationUrl = resolveBrowserNavigationInput(pageAddressUrl)
  const browserNavigationUrl = resolveBrowserNavigationInput(browserAddressUrl)
  const pageSiteKey = getBrowserSiteKey(pageNavigationUrl)
  const browserSiteKey = getBrowserSiteKey(browserNavigationUrl)
  const isTargetVisiblyReady =
    !!browserNavigationUrl && visibleReadyNavigationUrl === browserNavigationUrl
  const isPageTargetPending =
    hasBrowserContext &&
    !!browserNavigationUrl &&
    (!pageNavigationUrl || pageNavigationUrl !== browserNavigationUrl)
  const isPageSiteSwitchPending =
    isPageTargetPending && !!pageSiteKey && !!browserSiteKey && pageSiteKey !== browserSiteKey
  const shouldMaskTargetPending =
    isPageTargetPending && (!pageNavigationUrl || isPageSiteSwitchPending) && !isTargetVisiblyReady
  const pageStateNavigationUrlLatest = useLatest(pageStateNavigationUrl)
  const browserNavigationUrlLatest = useLatest(browserNavigationUrl)
  const isPageSiteSwitchPendingLatest = useLatest(isPageSiteSwitchPending)
  const isTargetVisiblyReadyLatest = useLatest(isTargetVisiblyReady)

  const {
    browserUrlRef,
    pendingAttachKeyRef,
    lastAttachKeyRef,
    clearAttachRetry,
    attachBrowserPage,
    requestAttachBrowserPage,
  } = useBrowserPageStageAttachment({
    sessionId,
    scopeId,
    hasBrowserContext,
    browserUrl,
    webviewRef,
    viewportIntentRef: browserViewportIntentRef,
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
  const endPagePresentingLatest = useLatest(endPagePresenting)
  const shouldShowBrowserLoadingMask = useMemoizedFn(
    (): boolean =>
      (!pageStateNavigationUrlLatest.current || isPageSiteSwitchPendingLatest.current) &&
      !isTargetVisiblyReadyLatest.current
  )
  const beginWebviewLoadingIfNeeded = useMemoizedFn((): void => {
    if (!shouldShowBrowserLoadingMask()) return

    try {
      if (webviewRef.current?.isLoading?.()) {
        beginWebviewLoadingLatest.current()
      }
    } catch (error) {
      log.debug('浏览器 webview 附加期间读取 loading 状态失败，等待下一次 loading 事件重试', {
        error: String(error),
      })
    }
  })
  const getVisibleWebviewNavigationUrl = useMemoizedFn((): LooseOptional<string> => {
    const webview = webviewRef.current

    if (!webview?.getURL) return undefined

    try {
      return resolveBrowserNavigationInput(webview.getURL())
    } catch (error) {
      log.debug('读取浏览器 webview 当前地址失败，等待下一次可见事件重试', {
        error: String(error),
      })
      return undefined
    }
  })
  const markBrowserPagePresentationReady = useMemoizedFn((): void => {
    const targetUrl = browserNavigationUrlLatest.current
    if (!targetUrl) {
      endPagePresentingLatest.current()
      endWebviewLoadingLatest.current()
      return
    }

    const visibleUrl = getVisibleWebviewNavigationUrl()
    if (webviewRef.current?.getURL && !visibleUrl) return
    if (visibleUrl && !areBrowserSiteUrlsEquivalent(visibleUrl, targetUrl)) return

    setVisibleReadyNavigationUrl(targetUrl)
    endPagePresentingLatest.current()
    endWebviewLoadingLatest.current()
  })

  const pageActions = useBrowserPageStageActions({
    sessionId,
    scopeId,
    browserContext,
    viewportRef,
    webviewRef,
    onScreenshotCaptured,
    setPageState,
    setPresentationError,
    attachment: {
      lastAttachKeyRef,
      attachBrowserPage,
      requestAttachBrowserPage,
    },
  })
  const setViewport = useMemoizedFn(async (viewport: BrowserViewportOptions): Promise<boolean> => {
    const didSetViewport = await pageActions.setViewport(viewport)
    if (!didSetViewport) return false

    browserViewportIntentRef.current = viewport
    browserViewModeViewportRef.current = null
    setBrowserViewModeState(null)
    return true
  })
  const setBrowserViewMode = useMemoizedFn(
    async (mode: BrowserViewMode, viewport: BrowserViewportOptions): Promise<boolean> => {
      const didSetViewport = await pageActions.setViewport(viewport)
      if (!didSetViewport) return false

      browserViewportIntentRef.current = viewport
      browserViewModeViewportRef.current = viewport
      setBrowserViewModeState(mode)
      return true
    }
  )
  const isPagePending =
    isPagePresenting || isWebviewLoading || pageActions.isNavigating || shouldMaskTargetPending

  useEffect(() => {
    const viewport = viewportRef.current
    if (browserViewMode !== 'fullscreen' || !viewport || !pageState.url) return
    const resize = (): void => {
      if (pageActions.isSettingViewport) return
      const bounds = viewport.getBoundingClientRect()
      const nextViewport = {
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
        mobile: false,
      }
      if (nextViewport.width <= 0 || nextViewport.height <= 0) return
      if (areBrowserViewportsEqual(nextViewport, pageState.viewport)) return
      void setBrowserViewMode('fullscreen', nextViewport)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [
    browserViewMode,
    pageActions.isSettingViewport,
    pageState.url,
    pageState.viewport,
    setBrowserViewMode,
  ])

  useLayoutEffect(() => {
    if (!hasBrowserContext) {
      clearAttachRetry()
      pendingAttachKeyRef.current = null
      lastAttachKeyRef.current = null
      setPageState(EmptyBrowserPageState)
      setVisibleReadyNavigationUrl(null)
      resetPageLoadingState()
      return
    }

    setVisibleReadyNavigationUrl(null)
    requestAttachBrowserPageLatest.current({ showLoading: shouldShowBrowserLoadingMask() })
    const webview = webviewRef.current
    const handleWebviewAttach = (): void => {
      requestAttachBrowserPageLatest.current({ showLoading: shouldShowBrowserLoadingMask() })
      beginWebviewLoadingIfNeeded()
    }
    const handleWebviewStartLoading = (): void => {
      if (shouldShowBrowserLoadingMask()) {
        beginWebviewLoadingLatest.current()
      }
    }
    const handleWebviewPresentationReady = (): void => {
      markBrowserPagePresentationReady()
    }
    const handleWebviewStopLoading = (): void => {
      endWebviewLoadingLatest.current()
      handleWebviewPresentationReady()
      requestAttachBrowserPageLatest.current()
    }
    const handleWebviewNavigate = (): void => {
      requestAttachBrowserPageLatest.current()
    }
    webview?.addEventListener('did-attach', handleWebviewAttach)
    webview?.addEventListener('dom-ready', handleWebviewPresentationReady)
    webview?.addEventListener('did-start-loading', handleWebviewStartLoading)
    webview?.addEventListener('did-stop-loading', handleWebviewStopLoading)
    webview?.addEventListener('did-fail-load', handleWebviewStopLoading)
    webview?.addEventListener('did-navigate', handleWebviewNavigate)
    webview?.addEventListener('did-navigate-in-page', handleWebviewNavigate)
    beginWebviewLoadingIfNeeded()

    return () => {
      clearAttachRetry()
      webview?.removeEventListener('did-attach', handleWebviewAttach)
      webview?.removeEventListener('dom-ready', handleWebviewPresentationReady)
      webview?.removeEventListener('did-start-loading', handleWebviewStartLoading)
      webview?.removeEventListener('did-stop-loading', handleWebviewStopLoading)
      webview?.removeEventListener('did-fail-load', handleWebviewStopLoading)
      webview?.removeEventListener('did-navigate', handleWebviewNavigate)
      webview?.removeEventListener('did-navigate-in-page', handleWebviewNavigate)
      void rendererIpc.browser.detachBrowserPage(sessionId, scopeId)
    }
  }, [
    beginWebviewLoadingIfNeeded,
    beginWebviewLoadingLatest,
    clearAttachRetry,
    endWebviewLoadingLatest,
    hasBrowserContext,
    lastAttachKeyRef,
    markBrowserPagePresentationReady,
    pendingAttachKeyRef,
    requestAttachBrowserPageLatest,
    resetPageLoadingState,
    sessionId,
    shouldShowBrowserLoadingMask,
    scopeId,
  ])

  useEffect(() => {
    browserUrlRef.current = browserUrl

    if (!hasBrowserContext || !browserUrl) return

    lastAttachKeyRef.current = null
    requestAttachBrowserPageLatest.current({
      showLoading: shouldShowBrowserLoadingMask(),
    })
  }, [
    browserUrl,
    browserUrlRef,
    hasBrowserContext,
    lastAttachKeyRef,
    requestAttachBrowserPageLatest,
    shouldShowBrowserLoadingMask,
  ])

  useEffect(
    () =>
      rendererIpc.browser.onBrowserViewportChanged((event) => {
        if (event.sessionId !== scopeId) return
        if (!areBrowserViewportsEqual(event.viewport, browserViewModeViewportRef.current)) {
          browserViewModeViewportRef.current = null
          setBrowserViewModeState(null)
        }
        browserViewportIntentRef.current = event.viewport
        setPageState((previous) => ({ ...previous, viewport: event.viewport }))
      }),
    [scopeId]
  )

  // 主进程截会改动页面画面的图（整页、区域、画编号）时，先把截之前那一屏交过来盖住页面，截完再叫拿掉。
  useEffect(
    () =>
      rendererIpc.browser.onBrowserPageCaptureFreeze((event) => {
        if (event.sessionId !== scopeId) return
        setCaptureFreeze(
          event.frame ? { freezeId: event.freezeId, dataUrl: event.frame.dataUrl } : null
        )
      }),
    [scopeId]
  )

  const confirmCaptureFreeze = useMemoizedFn((freezeId: string): void => {
    void rendererIpc.browser.confirmBrowserPageCaptureFrozen(freezeId)
  })

  useLayoutEffect(() => {
    browserViewportIntentRef.current = null
    browserViewModeViewportRef.current = null
    setBrowserViewModeState('fullscreen')
    setCaptureFreeze(null)
  }, [scopeId])

  return {
    scopeId,
    viewportRef,
    webviewRef,
    browserContext,
    presentationError,
    addressUrl: addressUrl || undefined,
    addressLabel,
    isCapturing: pageActions.isCapturing,
    isNavigating: pageActions.isNavigating,
    isPagePending,
    isPickingElement: pageActions.isPickingElement,
    isSettingViewport: pageActions.isSettingViewport,
    isZooming: pageActions.isZooming,
    isZoomOverlayVisible: pageActions.isZoomOverlayVisible,
    pageZoomFactor: pageActions.pageZoomFactor,
    pageState,
    browserViewMode,
    screenshotShutter: pageActions.screenshotShutter,
    captureFreeze,
    confirmCaptureFreeze,
    navigate: pageActions.navigate,
    captureScreenshot: pageActions.captureScreenshot,
    dismissScreenshotShutter: pageActions.dismissScreenshotShutter,
    pickElement: pageActions.pickElement,
    stopPickingElement: pageActions.stopPickingElement,
    setViewport,
    setBrowserViewMode,
    setPageZoom: pageActions.setPageZoom,
  }
}
