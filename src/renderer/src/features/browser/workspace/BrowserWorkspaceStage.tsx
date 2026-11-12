import {
  createElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { FileXIcon } from '@phosphor-icons/react/dist/csr/FileX'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { MagnifyingGlassMinusIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlassMinus'
import { MagnifyingGlassPlusIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlassPlus'
import type { DesktopBrowserPageCaptureFreezeEvent, DesktopBrowserSessionState } from '@velaros/ipc'

import type {
  BrowserPageZoomOptions,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import { SharedBrowserPartition } from '@shared/browser/browserPartition'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'

import { formatBrowserAddressLabel } from '../chrome/browserAddress'
import type { BrowserViewMode } from '../chrome/browserViewportModes'
import { useBrowserPresentation } from '../hooks/useBrowserPresentation'
import type { BrowserWindowActions } from '../hooks/useBrowserWindow'

import { BrowserCaptureFreeze } from './BrowserCaptureFreeze'
import {
  type BrowserScreenshotShutter,
  BrowserScreenshotShutterView,
} from './BrowserScreenshotShutter'
import {
  type BrowserViewportResizeDirection,
  BrowserViewportResizeDirections,
  type BrowserViewportResizeDrag,
  resolveDraggedBrowserViewport,
  resolveKeyboardResizedBrowserViewport,
} from './browserViewportResize'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

interface BrowserWorkspaceStageProps {
  sessionId: string
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  state: Nullable<DesktopBrowserSessionState>
  mode: Nullable<BrowserViewMode>
  error: Nullable<string>
  overlay: boolean
  isSettingViewport: boolean
  freeze: Nullable<DesktopBrowserPageCaptureFreezeEvent>
  screenshotShutter: Nullable<BrowserScreenshotShutter>
  onScreenshotShutterDone: (id: number) => void
  actions: BrowserWindowActions
  onError: (error: unknown) => void
}

/** 同一长期 guest 承载网页，舞台仅调整布局与反馈。 */
export function BrowserWorkspaceStage({
  sessionId,
  viewportRef,
  state,
  mode,
  error,
  overlay,
  isSettingViewport,
  freeze,
  screenshotShutter,
  onScreenshotShutterDone,
  actions,
  onError,
}: BrowserWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const frameRef = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const [zoomOpen, setZoomOpen] = useState(false)
  const [draftViewport, setDraftViewport] = useState<Nullable<BrowserViewportOptions>>(null)
  const resizeDrag = useRef<Nullable<BrowserViewportResizeDrag>>(null)
  const previousZoom = useRef<Nullable<number>>(null)
  const timers = useTimerScope('BrowserStage')
  const zoomFactor = state?.zoomFactor ?? 1
  const hasPage = !!state?.site
  const viewport = draftViewport ?? state?.viewport
  const presentation = useBrowserPresentation({
    viewport: viewport ?? null,
    mode,
    viewportRef,
  })
  const { width, height } = presentation.available

  const commitResize = (next: BrowserViewportOptions): void => {
    setDraftViewport(next)
    void actions
      .resizeViewport(next)
      .finally(() => setDraftViewport(null))
      .catch(onError)
  }
  const beginResize = (
    direction: BrowserViewportResizeDirection,
    event: PointerEvent<HTMLButtonElement>
  ): void => {
    if (!viewport) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeDrag.current = {
      direction,
      displayScale: presentation.displayScale,
      pointerId: event.pointerId,
      startViewport: viewport,
      startX: event.clientX,
      startY: event.clientY,
      viewport,
    }
    setDraftViewport(viewport)
  }
  const moveResize = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = resizeDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.viewport = resolveDraggedBrowserViewport(drag, event.clientX, event.clientY)
    setDraftViewport(drag.viewport)
  }
  const endResize = (event: PointerEvent<HTMLButtonElement>, cancelled = false): void => {
    const drag = resizeDrag.current
    if (!drag || drag.pointerId !== event.pointerId) return
    resizeDrag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    if (cancelled) setDraftViewport(null)
    else commitResize(drag.viewport)
  }
  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (
      !viewport ||
      (event.key !== 'ArrowLeft' &&
        event.key !== 'ArrowRight' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'ArrowDown')
    )
      return
    event.preventDefault()
    commitResize(
      resolveKeyboardResizedBrowserViewport(viewport, event.key, event.shiftKey ? 50 : 10)
    )
  }

  useEffect(() => {
    if (!hasPage || mode !== 'fullscreen' || isSettingViewport) return
    const nextWidth = Math.round(width)
    const nextHeight = Math.round(height)
    if (nextWidth <= 0 || nextHeight <= 0) return
    if (viewport?.width === nextWidth && viewport.height === nextHeight && !viewport.mobile) return
    void actions.setViewMode('fullscreen', { width: nextWidth, height: nextHeight, mobile: false })
  }, [
    actions,
    hasPage,
    height,
    isSettingViewport,
    mode,
    viewport?.height,
    viewport?.mobile,
    viewport?.width,
    width,
  ])

  useEffect(() => {
    const previous = previousZoom.current
    previousZoom.current = zoomFactor
    if (previous === null || previous === zoomFactor) return
    setZoomOpen(true)
    const lease = timers.after(1800, () => setZoomOpen(false))
    return () => {
      lease.cancel()
    }
  }, [timers, zoomFactor])

  useEffect(() => {
    if (!hasPage) return
    const handleKey = (event: KeyboardEvent): void => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, [contenteditable="true"]')
      )
        return
      const action: Nullable<BrowserPageZoomOptions['action']> = ['+', '='].includes(event.key)
        ? 'in'
        : ['-', '_'].includes(event.key)
          ? 'out'
          : event.key === '0'
            ? 'reset'
            : null
      if (!action) return
      event.preventDefault()
      void actions.zoom({ action })
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [actions, hasPage])

  const errorCode = error?.match(/\bHTTP\s+\d{3}\b|\b[A-Z][A-Z0-9_]{2,}\b/)?.[0]
  return (
    <div className={styles.viewportShell}>
      <div
        ref={viewportRef}
        className={styles.viewportMount}
        style={presentation.style}
        data-emulated-viewport={presentation.emulated}
        data-session-id={sessionId}
        data-overlay-open={overlay}
      >
        <div ref={frameRef} className={styles.webviewFrame}>
          {createElement('webview', {
            src: 'about:blank',
            partition: SharedBrowserPartition,
            className: styles.webview,
          })}
          {freeze?.frame && <BrowserCaptureFreeze key={freeze.freezeId} freeze={freeze} />}
        </div>
        {hasPage && !error && viewport && mode === null && (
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
                disabled={isSettingViewport && !resizeDrag.current}
                onPointerDown={(event) => beginResize(direction, event)}
                onPointerMove={moveResize}
                onPointerUp={(event) => endResize(event)}
                onPointerCancel={(event) => endResize(event, true)}
                onKeyDown={resizeWithKeyboard}
              />
            ))}
          </div>
        )}
        {state?.loading && !error && (
          <div className={styles.navigationProgress} aria-hidden="true">
            <span />
          </div>
        )}
        {error && (
          <div className={styles.browserErrorPage} role="status" aria-live="polite">
            <div className={styles.browserErrorBody}>
              <span className={styles.browserErrorFileIcon} aria-hidden="true">
                <FileXIcon weight="light" />
              </span>
              <h2 className={styles.browserErrorTitle}>{t('browser.pageUnavailable')}</h2>
              <Paragraph spacing="none" className={styles.browserErrorDescription}>
                {t('browser.pageUnavailableDescription', {
                  site: formatBrowserAddressLabel(state?.url ?? ''),
                })}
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
                  onClick={() =>
                    void (hasPage ? actions.navigate({ action: 'reload' }) : actions.home())
                  }
                >
                  <ArrowsClockwiseIcon className={styles.browserErrorReloadIcon} />
                  <Text>{t('browser.reload')}</Text>
                </Button>
              </div>
            </div>
          </div>
        )}
        {!hasPage && !error && (
          <div className={styles.startPage} role="region" aria-label={t('browser.startPage')}>
            <form
              className={styles.startPageForm}
              aria-label={t('browser.startSearchInput')}
              onSubmit={(event) => {
                event.preventDefault()
                void actions.openAddress(search)
              }}
            >
              <div className={styles.startPageBrand}>VelarOS</div>
              <label className={styles.startSearchBox} data-tour-id="browser-start-search">
                <MagnifyingGlassIcon className={styles.startSearchIcon} aria-hidden="true" />
                <input
                  className={styles.startSearchInput}
                  value={search}
                  aria-label={t('browser.startSearchInput')}
                  placeholder={t('browser.startSearchPlaceholder')}
                  spellCheck={false}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
            </form>
          </div>
        )}
        <div className={styles.fallback} aria-hidden="true" />
      </div>
      {screenshotShutter && (
        <BrowserScreenshotShutterView
          key={screenshotShutter.id}
          shutter={screenshotShutter}
          viewportRef={frameRef}
          onDone={onScreenshotShutterDone}
          onError={onError}
        />
      )}
      {viewport && mode === null && (
        <Text className={styles.viewportBadge} aria-label={t('browser.emulatedViewport')}>
          {viewport.width} × {viewport.height}
        </Text>
      )}
      {hasPage && zoomOpen && (
        <div className={styles.zoomOverlay} role="toolbar" aria-label={t('browser.pageZoom')}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.zoomButton}
            label={t('browser.zoomOut')}
            title={t('browser.zoomOut')}
            onClick={() => void actions.zoom({ action: 'out' })}
          >
            <MagnifyingGlassMinusIcon className={styles.zoomIcon} />
          </IconButton>
          <Text className={styles.zoomValue}>{Math.round(zoomFactor * 100)}%</Text>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.zoomButton}
            label={t('browser.resetZoom')}
            title={t('browser.resetZoom')}
            disabled={zoomFactor === 1}
            onClick={() => void actions.zoom({ action: 'reset' })}
          >
            <ArrowCounterClockwiseIcon className={styles.zoomIcon} />
          </IconButton>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.zoomButton}
            label={t('browser.zoomIn')}
            title={t('browser.zoomIn')}
            onClick={() => void actions.zoom({ action: 'in' })}
          >
            <MagnifyingGlassPlusIcon className={styles.zoomIcon} />
          </IconButton>
        </div>
      )}
    </div>
  )
}
