import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  FileXIcon,
  MagnifyingGlassIcon,
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
} from '@phosphor-icons/react'

import type { BrowserPageZoomOptions, BrowserViewportOptions } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { BrowserWebviewElement } from '@hooks/chat/browser/useBrowserPageStage'
import { useTimerScope } from '@hooks/generic'
import {
  formatBrowserAddressLabel,
  resolveBrowserSearchOrNavigationInput,
} from '@utils/browser/browserAddress.utils'
import {
  consumeOnboardingBrowserStartPageDraft,
  dispatchOnboardingBrowserStartPageSubmitted,
  OnboardingBrowserPageChoiceSelectedEventName,
} from '@utils/onboarding/onboardingInteractionEvents'
import { useI18n } from '@/i18n'

import { computeBrowserViewportPresentation } from './browserViewportPresentation'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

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
  isZooming?: boolean
  isZoomOverlayVisible?: boolean
  pageZoomFactor?: number
  viewport?: LooseOptional<BrowserViewportOptions>
  onReload?: () => void
  onNavigateAddress?: (url: string) => void
  onPageZoom?: (options: BrowserPageZoomOptions) => Promise<void> | void
  presentationError?: LooseOptional<string>
  renderWebview?: boolean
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
  isZooming = false,
  isZoomOverlayVisible = false,
  pageZoomFactor = 1,
  viewport = null,
  onReload,
  onNavigateAddress,
  onPageZoom,
  presentationError,
  renderWebview = true,
  toolbarSlot,
}: BrowserWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const {
    browser: { config: browserConfig },
  } = useSystemConfig()
  const timers = useTimerScope('BrowserWorkspaceStage')
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 })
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
  const viewportPresentation = computeBrowserViewportPresentation(
    viewportSize,
    viewport,
    fitViewportWidth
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
        '--browser-stage-layout-width': frameWidth > 0 ? `${frameWidth}px` : '100%',
        '--browser-stage-layout-height': frameHeight > 0 ? `${frameHeight}px` : '100%',
      }) as CSSProperties,
    [displayScale, frameHeight, frameWidth]
  )
  const attachWebviewRef = (element: Nullable<HTMLWebViewElement>): void => {
    const webview = element as Nullable<BrowserWebviewElement>
    webviewRef.current = webview
    webview?.setAttribute('allowpopups', 'true')
  }
  const submitStartPage = (): void => {
    const nextUrl = resolveBrowserSearchOrNavigationInput(startPageDraft, {
      searchEngine: browserConfig.searchEngine,
    })
    if (!nextUrl || !onNavigateAddress) return

    onNavigateAddress(nextUrl)
    dispatchOnboardingBrowserStartPageSubmitted()
  }

  useEffect(() => {
    const applyPendingTourDraft = (): void => {
      const address = consumeOnboardingBrowserStartPageDraft()
      if (isNull(address)) return

      setStartPageDraft(address)
      timers.nextFrame(
        () => {
          startPageInputRef.current?.focus()
          startPageInputRef.current?.select()
        },
        { label: 'browser.startPage.focusTourDraft' }
      )
    }

    applyPendingTourDraft()
    window.addEventListener(OnboardingBrowserPageChoiceSelectedEventName, applyPendingTourDraft)
    return () =>
      window.removeEventListener(
        OnboardingBrowserPageChoiceSelectedEventName,
        applyPendingTourDraft
      )
  }, [timers])

  useEffect(() => {
    if (!renderWebview) {
      webviewRef.current = null
    }
  }, [renderWebview, webviewRef])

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
          {renderWebview && (
            <div className={styles.webviewFrame}>
              <webview
                key={webviewPartition}
                ref={attachWebviewRef}
                partition={webviewPartition}
                src="about:blank"
                className={styles.webview}
                data-loading={showInitialLoading}
                aria-busy={isPagePending}
              />
            </div>
          )}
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
                  <Input
                    ref={startPageInputRef}
                    variant="ghost"
                    size="default"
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
        </div>
        {viewport && (
          <Text className={styles.viewportBadge} aria-label={t('browser.emulatedViewport')}>
            {viewport.width} × {viewport.height}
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
