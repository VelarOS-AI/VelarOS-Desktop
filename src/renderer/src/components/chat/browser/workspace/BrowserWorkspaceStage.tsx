import {
  type CSSProperties,
  type ReactElement,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { RefreshCw, RotateCcw, WifiOff, ZoomIn, ZoomOut } from 'lucide-react'

import { Button, IconButton, Paragraph, Text } from '@velaros/ui-foundation'

import type { BrowserPageZoomOptions } from '@shared/types'
import type { BrowserWebviewElement } from '@hooks/chat/browser/useBrowserPageStage'
import { formatBrowserAddressLabel } from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

const FitViewportWidth = 1365
const BrowserZoomWheelThrottleMs = 90

function isMacPlatform(): boolean {
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '')
}

interface BrowserWorkspaceStageProps {
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  currentUrl?: LooseOptional<string>
  currentUrlLabel?: LooseOptional<string>
  fitViewportWidth?: boolean
  isNavigating?: boolean
  isPagePending?: boolean
  isZooming?: boolean
  isZoomOverlayVisible?: boolean
  pageZoomFactor?: number
  onReload?: () => void
  onPageZoom?: (options: BrowserPageZoomOptions) => Promise<void> | void
  presentationError?: LooseOptional<string>
}

export function BrowserWorkspaceStage({
  viewportRef,
  webviewRef,
  currentUrl,
  currentUrlLabel,
  fitViewportWidth = false,
  isNavigating = false,
  isPagePending = false,
  isZooming = false,
  isZoomOverlayVisible = false,
  pageZoomFactor = 1,
  onReload,
  onPageZoom,
  presentationError,
}: BrowserWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 })
  const zoomWheelAtRef = useRef(0)
  const errorSiteLabel = currentUrl
    ? formatBrowserAddressLabel(currentUrl, currentUrl)
    : currentUrlLabel || t('browser.stageTitle')
  const errorCode = toNullable(presentationError?.match(/\b[A-Z][A-Z0-9_]{2,}\b/)?.[0])
  const showLoading = isPagePending && !presentationError
  const normalizedZoomPercent = Math.round(pageZoomFactor * 100)
  const showZoomOverlay = !!onPageZoom && (isZoomOverlayVisible || isZooming)
  const shouldFitViewport = fitViewportWidth && viewportSize.width > 0
  const displayScale = shouldFitViewport
    ? Math.min(1, viewportSize.width / FitViewportWidth)
    : 1
  const frameWidth = shouldFitViewport && displayScale < 1 ? FitViewportWidth : viewportSize.width
  const frameHeight =
    shouldFitViewport && displayScale < 1 && viewportSize.height > 0
      ? viewportSize.height / displayScale
      : viewportSize.height
  const viewportStyle = useMemo(
    () =>
      ({
        '--browser-stage-display-scale': String(displayScale),
        '--browser-stage-layout-width':
          shouldFitViewport && frameWidth > 0 ? `${frameWidth}px` : '100%',
        '--browser-stage-layout-height':
          shouldFitViewport && frameHeight > 0 ? `${frameHeight}px` : '100%',
      }) as CSSProperties,
    [displayScale, frameHeight, frameWidth, shouldFitViewport]
  )
  const attachWebviewRef = (element: Nullable<HTMLWebViewElement>): void => {
    const webview = element as Nullable<BrowserWebviewElement>
    webviewRef.current = webview
    webview?.setAttribute('allowpopups', 'true')
  }

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }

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
    if (!onPageZoom) {
      return
    }

    const shouldUseZoomModifier = (event: KeyboardEvent | WheelEvent): boolean =>
      isMacPlatform() ? event.metaKey : event.ctrlKey

    const isTypingTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && !!target.closest('input, textarea, [contenteditable="true"]')

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!shouldUseZoomModifier(event) || event.altKey) {
        return
      }
      if (isTypingTarget(event.target)) {
        return
      }

      const key = event.key
      const action: Nullable<BrowserPageZoomOptions['action']> =
        key === '+' || key === '='
          ? 'in'
          : key === '-' || key === '_'
            ? 'out'
            : key === '0'
              ? 'reset'
              : null

      if (!action) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      void onPageZoom({ action })
    }

    const handleWheel = (event: WheelEvent): void => {
      if (!shouldUseZoomModifier(event) || event.altKey || isTypingTarget(event.target)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const now = performance.now()
      if (now - zoomWheelAtRef.current < BrowserZoomWheelThrottleMs) {
        return
      }

      zoomWheelAtRef.current = now
      void onPageZoom({ action: event.deltaY < 0 ? 'in' : 'out' })
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('wheel', handleWheel, { capture: true, passive: false })
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('wheel', handleWheel, true)
    }
  }, [onPageZoom])

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <div className={styles.viewportShell}>
        <div
          ref={viewportRef}
          className={styles.viewportMount}
          style={viewportStyle}
          data-fit-viewport={shouldFitViewport ? 'true' : undefined}
        >
          <div className={styles.webviewFrame}>
            <webview
              ref={attachWebviewRef}
              src="about:blank"
              className={styles.webview}
              data-loading={showLoading ? 'true' : undefined}
              aria-busy={showLoading}
            />
          </div>
          {showLoading && (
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
          {presentationError && (
            <div className={styles.errorOverlay} role="status" aria-live="polite">
              <div className={styles.errorBody}>
                <span className={styles.errorIconFrame} aria-hidden="true">
                  <WifiOff className={styles.errorIcon} strokeWidth={1.75} />
                </span>
                <h2 className={styles.errorTitle}>{t('browser.pageUnavailable')}</h2>
                <Paragraph spacing="none" className={styles.errorDescription}>
                  {t('browser.pageUnavailableDescription', { site: errorSiteLabel })}
                </Paragraph>
                <div className={styles.errorHelp}>
                  <Text>{t('browser.pageUnavailableTry')}</Text>
                  <ul>
                    <li>{t('browser.pageUnavailableCheckNetwork')}</li>
                    <li>{t('browser.pageUnavailableCheckProxy')}</li>
                  </ul>
                </div>
                {errorCode && (
                  <Paragraph spacing="none" className={styles.errorCode}>
                    {errorCode}
                  </Paragraph>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.errorReloadButton}
                  disabled={isNavigating || !onReload}
                  onClick={() => onReload?.()}
                >
                  <RefreshCw className={styles.errorReloadIcon} strokeWidth={1.8} />
                  <Text>{t('browser.reload')}</Text>
                </Button>
              </div>
            </div>
          )}
          <div className={styles.fallback} aria-hidden="true" />
        </div>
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
              <ZoomOut className={styles.zoomIcon} strokeWidth={1.8} />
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
              <RotateCcw className={styles.zoomIcon} strokeWidth={1.8} />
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
              <ZoomIn className={styles.zoomIcon} strokeWidth={1.8} />
            </IconButton>
          </div>
        )}
      </div>
    </section>
  )
}
