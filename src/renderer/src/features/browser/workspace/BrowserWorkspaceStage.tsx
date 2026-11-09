import {
  createElement,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { FileXIcon } from '@phosphor-icons/react/dist/csr/FileX'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { MagnifyingGlassMinusIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlassMinus'
import { MagnifyingGlassPlusIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlassPlus'

import type {
  BrowserPageZoomOptions,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Log, toNullable } from '@velaros-ai/velaros/core'
import type { TimerLease } from '@velaros-ai/velaros/core/utils/TimerScope'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import {
  formatBrowserAddressLabel,
  resolveBrowserNavigationInput,
  resolveBrowserSearchOrNavigationInput,
} from '@/utils/workspace/browserAddress.utils'

import type {
  BrowserPageCaptureFreeze,
  BrowserScreenshotShutter,
} from '../hooks/browserPageStage.shared'
import type { BrowserViewMode, BrowserWebviewElement } from '../hooks/useBrowserPageStage'

import { BrowserCaptureFreezeView } from './BrowserCaptureFreeze'
import { BrowserScreenshotShutterView } from './BrowserScreenshotShutter'
import {
  computeBrowserViewportPresentation,
  resolveBrowserScrollbarLayoutThickness,
} from './browserViewportPresentation'
import {
  type BrowserViewportResizeDirection,
  BrowserViewportResizeDirections,
  type BrowserViewportResizeDrag,
  resolveDraggedBrowserViewport,
  resolveKeyboardResizedBrowserViewport,
} from './browserViewportResize'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

const log = Log.tag('browser-workspace-stage')

interface BrowserWorkspaceStageProps {
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  webviewPartition: string
  currentUrl?: LooseOptional<string>
  currentUrlLabel?: LooseOptional<string>
  fitViewportWidth?: boolean
  hasPresentedPage?: boolean
  isNavigating?: boolean
  isPagePending?: boolean
  isSettingViewport?: boolean
  isZooming?: boolean
  isZoomOverlayVisible?: boolean
  pageZoomFactor?: number
  viewport?: LooseOptional<BrowserViewportOptions>
  browserViewMode?: LooseOptional<BrowserViewMode>
  onReload?: () => void
  onNavigateAddress?: (url: string) => void
  onPageZoom?: (options: BrowserPageZoomOptions) => Promise<void> | void
  onViewportResize?: (viewport: BrowserViewportOptions) => Promise<unknown> | unknown
  presentationError?: LooseOptional<string>
  /** 这一次截屏的快门：闪一下，截好了缩成角落里的缩略图。 */
  screenshotShutter?: LooseOptional<BrowserScreenshotShutter>
  onScreenshotShutterDone?: (id: number) => void
  /** 截图期间盖在页面上的定格图（截整页、截区域、画编号时页面会跳，用截之前那一屏盖住）。 */
  captureFreeze?: LooseOptional<BrowserPageCaptureFreeze>
  onCaptureFreezeShown?: (freezeId: string) => void
  toolbarSlot?: ReactNode
}

export function BrowserWorkspaceStage({
  viewportRef,
  webviewRef,
  webviewPartition,
  currentUrl,
  currentUrlLabel,
  fitViewportWidth = false,
  hasPresentedPage = false,
  isNavigating = false,
  isPagePending = false,
  isSettingViewport = false,
  isZooming = false,
  isZoomOverlayVisible = false,
  pageZoomFactor = 1,
  viewport = null,
  browserViewMode = null,
  onReload,
  onNavigateAddress,
  onPageZoom,
  onViewportResize,
  presentationError,
  screenshotShutter,
  onScreenshotShutterDone,
  captureFreeze,
  onCaptureFreezeShown,
  toolbarSlot,
}: BrowserWorkspaceStageProps): ReactElement {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { browser } = useAppConfig()
  const { config: browserConfig, issue: browserIssue } = browser
  const timers = useTimerScope('BrowserWorkspaceStage')
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 })
  const [draftViewport, setDraftViewport] = useState<Nullable<BrowserViewportOptions>>(null)
  const viewportResizeDragRef = useRef<Nullable<BrowserViewportResizeDrag>>(null)
  const viewportResizeFrameRef = useRef<Nullable<TimerLease>>(null)
  const pendingViewportResizeRef = useRef<Nullable<BrowserViewportOptions>>(null)
  const isFlushingViewportResizeRef = useRef(false)
  const clearViewportDraftAfterFlushRef = useRef(false)
  const isViewportResizeDisposedRef = useRef(false)
  const onViewportResizeRef = useRef(onViewportResize)
  onViewportResizeRef.current = onViewportResize
  const [startPageDraft, setStartPageDraft] = useState('')
  const startPageInputRef = useRef<HTMLInputElement>(null)
  const errorSiteLabel = currentUrl
    ? formatBrowserAddressLabel(currentUrl, currentUrl)
    : currentUrlLabel || t('browser.stageTitle')
  const errorCode = toNullable(presentationError?.match(/\b[A-Z][A-Z0-9_]{2,}\b/)?.[0])
  const showInitialLoading = isPagePending && !hasPresentedPage && !presentationError
  const showNavigationProgress = isPagePending && hasPresentedPage && !presentationError
  const showStartPage = !currentUrl && !isPagePending && !presentationError
  const normalizedZoomPercent = Math.round(pageZoomFactor * 100)
  const showZoomOverlay = !!onPageZoom && (isZoomOverlayVisible || isZooming)
  const presentedViewport = draftViewport ?? viewport
  const viewportPresentation = computeBrowserViewportPresentation(
    viewportSize,
    browserViewMode === 'fullscreen' ? null : presentedViewport,
    browserViewMode === 'fullscreen' ? false : fitViewportWidth
  )
  const {
    displayScale,
    emulated,
    layoutHeight: frameHeight,
    layoutWidth: frameWidth,
  } = viewportPresentation
  const viewportStyle = useMemo(
    () =>
      ({
        '--browser-stage-display-scale': String(displayScale),
        '--browser-stage-display-width': `${Math.max(0, frameWidth * displayScale)}px`,
        '--browser-stage-display-height': `${Math.max(0, frameHeight * displayScale)}px`,
        '--browser-stage-layout-width': frameWidth > 0 ? `${frameWidth}px` : '100%',
        '--browser-stage-layout-height': frameHeight > 0 ? `${frameHeight}px` : '100%',
      }) as CSSProperties,
    [displayScale, frameHeight, frameWidth]
  )
  const flushViewportResizeQueue = (): void => {
    if (isFlushingViewportResizeRef.current || isViewportResizeDisposedRef.current) return

    if (!onViewportResizeRef.current) {
      pendingViewportResizeRef.current = null
      clearViewportDraftAfterFlushRef.current = false
      setDraftViewport(null)
      return
    }

    isFlushingViewportResizeRef.current = true
    const run = async (): Promise<void> => {
      while (pendingViewportResizeRef.current && !isViewportResizeDisposedRef.current) {
        const nextViewport = pendingViewportResizeRef.current
        pendingViewportResizeRef.current = null

        try {
          await onViewportResizeRef.current?.(nextViewport)
        } catch (error) {
          log.warn('实时调整浏览器 viewport 失败', { error: String(error), nextViewport })
        }
      }
    }

    void run().finally(() => {
      isFlushingViewportResizeRef.current = false
      if (isViewportResizeDisposedRef.current) return
      if (pendingViewportResizeRef.current) {
        flushViewportResizeQueue()
        return
      }
      if (!clearViewportDraftAfterFlushRef.current) return

      clearViewportDraftAfterFlushRef.current = false
      setDraftViewport(null)
    })
  }
  const scheduleLiveViewportResize = (nextViewport: BrowserViewportOptions): void => {
    pendingViewportResizeRef.current = nextViewport
    if (viewportResizeFrameRef.current) return

    viewportResizeFrameRef.current = timers.nextFrame(
      () => {
        viewportResizeFrameRef.current = null
        flushViewportResizeQueue()
      },
      { label: 'browser.viewport.resize.live' }
    )
  }
  const commitViewportResize = (nextViewport: BrowserViewportOptions): void => {
    viewportResizeFrameRef.current?.cancel()
    viewportResizeFrameRef.current = null
    pendingViewportResizeRef.current = nextViewport
    clearViewportDraftAfterFlushRef.current = true
    setDraftViewport(nextViewport)
    flushViewportResizeQueue()
  }
  const handleViewportResizePointerDown = (
    direction: BrowserViewportResizeDirection,
    event: ReactPointerEvent<HTMLButtonElement>
  ): void => {
    if (!presentedViewport || !onViewportResize) return

    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    viewportResizeDragRef.current = {
      direction,
      displayScale,
      pointerId: event.pointerId,
      startViewport: presentedViewport,
      startX: event.clientX,
      startY: event.clientY,
      viewport: presentedViewport,
    }
    setDraftViewport(presentedViewport)
  }
  const handleViewportResizePointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = viewportResizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    const nextViewport = resolveDraggedBrowserViewport(drag, event.clientX, event.clientY)
    drag.viewport = nextViewport
    setDraftViewport(nextViewport)
    scheduleLiveViewportResize(nextViewport)
  }
  const handleViewportResizePointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = viewportResizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    viewportResizeDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    commitViewportResize(drag.viewport)
  }
  const handleViewportResizePointerCancel = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = viewportResizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    viewportResizeDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    commitViewportResize(drag.startViewport)
  }
  const handleViewportResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (!presentedViewport || !onViewportResize) return
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown'
    )
      return

    event.preventDefault()
    commitViewportResize(
      resolveKeyboardResizedBrowserViewport(presentedViewport, event.key, event.shiftKey ? 50 : 10)
    )
  }
  const attachWebviewRef = (element: Nullable<HTMLWebViewElement>): void => {
    const webview = element as Nullable<BrowserWebviewElement>
    webviewRef.current = webview
  }
  const submitStartPage = (): void => {
    let nextUrl = resolveBrowserNavigationInput(startPageDraft)
    if (!nextUrl && startPageDraft.trim()) {
      if (!browserConfig) {
        messageLatest.current.error({
          title: tLatest.current('settings.configLoadFailed'),
          description: browserIssue
            ? translateAppErrorMessage(locale, browserIssue.error)
            : tLatest.current('errors.config.notReady'),
        })
        return
      }
      nextUrl = resolveBrowserSearchOrNavigationInput(startPageDraft, {
        searchEngine: browserConfig.searchEngine,
      })
    }
    if (!nextUrl || !onNavigateAddress) return

    onNavigateAddress(nextUrl)
  }

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const updateViewportSize = (): void => {
      const rect = viewport.getBoundingClientRect()
      setViewportSize({
        width: Math.max(0, Math.round(rect.width)),
        height: Math.max(0, Math.round(rect.height)),
      })
    }

    updateViewportSize()

    if (!window.ResizeObserver) {
      window.addEventListener('resize', updateViewportSize)
      return () => {
        window.removeEventListener('resize', updateViewportSize)
      }
    }

    const observer = new ResizeObserver(updateViewportSize)
    observer.observe(viewport)

    return () => {
      observer.disconnect()
    }
  }, [viewportRef])

  useEffect(() => {
    if (!viewportResizeDragRef.current) setDraftViewport(null)
  }, [viewport?.height, viewport?.width])

  useEffect(() => {
    isViewportResizeDisposedRef.current = false
    return () => {
      isViewportResizeDisposedRef.current = true
      viewportResizeFrameRef.current?.cancel()
      viewportResizeFrameRef.current = null
      pendingViewportResizeRef.current = null
      viewportResizeDragRef.current = null
    }
  }, [])

  useEffect(() => {
    const webview = webviewRef.current
    if (browserViewMode !== 'mobile' || !webview?.insertCSS) return

    let disposed = false
    const insertedCssKeys = new Set<string>()
    const scrollbarThickness = resolveBrowserScrollbarLayoutThickness(displayScale)
    const scrollbarCss = `
      html {
        scrollbar-color: rgba(127, 127, 127, 0.48) transparent !important;
      }
      html::-webkit-scrollbar,
      body::-webkit-scrollbar {
        width: ${scrollbarThickness.toFixed(2)}px !important;
        height: ${scrollbarThickness.toFixed(2)}px !important;
        background: transparent !important;
      }
      html::-webkit-scrollbar-track,
      body::-webkit-scrollbar-track {
        background: transparent !important;
      }
      html::-webkit-scrollbar-thumb,
      body::-webkit-scrollbar-thumb {
        border-radius: 999px !important;
        background: rgba(127, 127, 127, 0.48) !important;
      }
    `
    const removeScrollbarStyle = (key: string): void => {
      try {
        void webview.removeInsertedCSS?.(key).catch((error) => {
          log.debug('移除浏览器滚动条样式失败', { error: String(error) })
        })
      } catch (error) {
        log.debug('浏览器尚未就绪，跳过移除滚动条样式', { error: String(error) })
      }
    }
    const applyScrollbarStyle = (): void => {
      try {
        const insertCssPromise = webview.insertCSS?.(scrollbarCss)
        if (!insertCssPromise) return

        void insertCssPromise
          .then((key) => {
            if (disposed) {
              removeScrollbarStyle(key)
              return
            }
            insertedCssKeys.add(key)
          })
          .catch((error) => {
            log.debug('浏览器页面尚未就绪，等待 dom-ready 后注入滚动条样式', {
              error: String(error),
            })
          })
      } catch (error) {
        log.debug('浏览器页面尚未就绪，暂缓注入滚动条样式', { error: String(error) })
      }
    }

    if (hasPresentedPage) {
      applyScrollbarStyle()
    }
    webview.addEventListener('dom-ready', applyScrollbarStyle)
    return () => {
      disposed = true
      webview.removeEventListener('dom-ready', applyScrollbarStyle)
      for (const key of insertedCssKeys) {
        removeScrollbarStyle(key)
      }
      insertedCssKeys.clear()
    }
  }, [browserViewMode, displayScale, hasPresentedPage, webviewPartition, webviewRef])

  useEffect(() => {
    if (!onPageZoom) return

    const shouldUseZoomModifier = (event: KeyboardEvent): boolean => event.metaKey || event.ctrlKey

    const isTypingTarget = (target: Nullable<EventTarget>): boolean =>
      target instanceof HTMLElement && !!target.closest('input, textarea, [contenteditable="true"]')

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!shouldUseZoomModifier(event) || event.altKey) return
      if (isTypingTarget(event.target)) return

      const key = event.key
      const code = event.code
      const action: Nullable<BrowserPageZoomOptions['action']> =
        key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd'
          ? 'in'
          : key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract'
            ? 'out'
            : key === '0' || code === 'Digit0' || code === 'Numpad0'
              ? 'reset'
              : null

      if (!action) return

      event.preventDefault()
      event.stopPropagation()
      void onPageZoom({ action })
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onPageZoom])

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      {!!toolbarSlot && <div className={styles.stageToolbar}>{toolbarSlot}</div>}
      <div className={styles.viewportShell}>
        <div
          ref={viewportRef}
          className={styles.viewportMount}
          style={viewportStyle}
          data-fit-viewport={fitViewportWidth}
          data-emulated-viewport={emulated}
        >
          <div className={styles.webviewFrame}>
            {/* React 会丢弃未知布尔属性；用字符串确保 guest 首次挂载前已有 allowpopups。 */}
            {createElement('webview', {
              key: webviewPartition,
              ref: attachWebviewRef,
              allowpopups: '',
              partition: webviewPartition,
              src: 'about:blank',
              className: styles.webview,
              'data-loading': showInitialLoading,
              'aria-busy': isPagePending,
            })}
            {!!captureFreeze && !!onCaptureFreezeShown && (
              <BrowserCaptureFreezeView
                key={captureFreeze.freezeId}
                freeze={captureFreeze}
                onShown={onCaptureFreezeShown}
              />
            )}
          </div>
          {showInitialLoading && (
            <div
              className={styles.loadingOverlay}
              role="status"
              aria-live="polite"
              aria-label={t('browser.stageLoading')}
            >
              <div className={styles.browserSkeleton} aria-hidden="true">
                <div className={styles.browserSkeletonBody}>
                  <span className={styles.browserSkeletonHero} />
                  <span className={styles.browserSkeletonLine} />
                  <span className={styles.browserSkeletonLineShort} />
                  <div className={styles.browserSkeletonGrid}>
                    <span className={styles.browserSkeletonCard} />
                    <span className={styles.browserSkeletonCard} />
                    <span className={styles.browserSkeletonCard} />
                  </div>
                </div>
              </div>
            </div>
          )}
          {showNavigationProgress && (
            <div className={styles.navigationProgress} aria-hidden="true">
              <span />
            </div>
          )}
          {presentationError && (
            <div className={styles.browserErrorPage} role="status" aria-live="polite">
              <div className={styles.browserErrorBody}>
                <span className={styles.browserErrorFileIcon} aria-hidden="true">
                  <FileXIcon weight="light" />
                </span>
                <h2 className={styles.browserErrorTitle}>{t('browser.pageUnavailable')}</h2>
                <Paragraph spacing="none" className={styles.browserErrorDescription}>
                  {t('browser.pageUnavailableDescription', { site: errorSiteLabel })}
                </Paragraph>
                <div className={styles.browserErrorSuggestions}>
                  <Text>{t('browser.pageUnavailableTry')}</Text>
                  <ul>
                    <li>{t('browser.pageUnavailableCheckNetwork')}</li>
                    <li>{t('browser.pageUnavailableCheckProxy')}</li>
                  </ul>
                </div>
                {errorCode && (
                  <Paragraph spacing="none" className={styles.browserErrorCode}>
                    {errorCode}
                  </Paragraph>
                )}
                <div className={styles.browserErrorActions}>
                  <Button
                    variant="outline"
                    size="sm"
                    className={styles.browserErrorReloadButton}
                    disabled={isNavigating || !onReload}
                    onClick={() => onReload?.()}
                  >
                    <ArrowsClockwiseIcon className={styles.browserErrorReloadIcon} />
                    <Text>{t('browser.reload')}</Text>
                  </Button>
                </div>
              </div>
            </div>
          )}
          {showStartPage && (
            <div className={styles.startPage} role="region" aria-label={t('browser.startPage')}>
              <form
                className={styles.startPageForm}
                aria-label={t('browser.startSearchInput')}
                onSubmit={(event) => {
                  event.preventDefault()
                  submitStartPage()
                }}
              >
                <div className={styles.startPageBrand}>VelarOS</div>
                <label className={styles.startSearchBox} data-tour-id="browser-start-search">
                  <MagnifyingGlassIcon className={styles.startSearchIcon} aria-hidden="true" />
                  <input
                    ref={startPageInputRef}
                    className={styles.startSearchInput}
                    value={startPageDraft}
                    aria-label={t('browser.startSearchInput')}
                    placeholder={t('browser.startSearchPlaceholder')}
                    spellCheck={false}
                    onChange={(event) => setStartPageDraft(event.target.value)}
                  />
                </label>
              </form>
            </div>
          )}
          <div className={styles.fallback} aria-hidden="true" />
          {!!(
            hasPresentedPage &&
            !presentationError &&
            presentedViewport &&
            !browserViewMode &&
            onViewportResize
          ) && (
            <div
              className={styles.viewportResizeFrame}
              role="group"
              aria-label={t('browser.resizeViewport')}
            >
              {BrowserViewportResizeDirections.map((direction) => (
                <button
                  key={direction}
                  type="button"
                  className={styles.viewportResizeHandle}
                  data-direction={direction}
                  aria-label={t('browser.resizeViewport')}
                  disabled={isSettingViewport && !viewportResizeDragRef.current}
                  onPointerDown={(event) => handleViewportResizePointerDown(direction, event)}
                  onPointerMove={handleViewportResizePointerMove}
                  onPointerUp={handleViewportResizePointerUp}
                  onPointerCancel={handleViewportResizePointerCancel}
                  onKeyDown={handleViewportResizeKeyDown}
                />
              ))}
            </div>
          )}
        </div>
        {!!screenshotShutter && !!onScreenshotShutterDone && (
          <BrowserScreenshotShutterView
            key={screenshotShutter.id}
            shutter={screenshotShutter}
            viewportRef={viewportRef}
            onDone={onScreenshotShutterDone}
          />
        )}
        {presentedViewport && !browserViewMode && (
          <Text className={styles.viewportBadge} aria-label={t('browser.emulatedViewport')}>
            {presentedViewport.width} × {presentedViewport.height}
          </Text>
        )}
        {showZoomOverlay && (
          <div className={styles.zoomOverlay} role="toolbar" aria-label={t('browser.pageZoom')}>
            <IconButton
              variant="ghost"
              size="icon-sm"
              className={styles.zoomButton}
              label={t('browser.zoomOut')}
              title={t('browser.zoomOut')}
              disabled={isZooming}
              onClick={() => {
                void onPageZoom?.({ action: 'out' })
              }}
            >
              <MagnifyingGlassMinusIcon className={styles.zoomIcon} />
            </IconButton>
            <Text className={styles.zoomValue}>{normalizedZoomPercent}%</Text>
            <IconButton
              variant="ghost"
              size="icon-sm"
              className={styles.zoomButton}
              label={t('browser.resetZoom')}
              title={t('browser.resetZoom')}
              disabled={isZooming || normalizedZoomPercent === 100}
              onClick={() => {
                void onPageZoom?.({ action: 'reset' })
              }}
            >
              <ArrowCounterClockwiseIcon className={styles.zoomIcon} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              className={styles.zoomButton}
              label={t('browser.zoomIn')}
              title={t('browser.zoomIn')}
              disabled={isZooming}
              onClick={() => {
                void onPageZoom?.({ action: 'in' })
              }}
            >
              <MagnifyingGlassPlusIcon className={styles.zoomIcon} />
            </IconButton>
          </div>
        )}
      </div>
    </section>
  )
}
