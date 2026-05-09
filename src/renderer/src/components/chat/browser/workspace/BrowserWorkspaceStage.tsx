import { type ReactElement, type RefObject } from 'react'
import { RefreshCw, WifiOff } from 'lucide-react'
import { useI18n } from '@/i18n'
import type { BrowserWebviewElement } from '@/hooks/chat/browser/useBrowserPageStage'
import { formatBrowserAddressLabel } from '@/utils/browser/browserAddress.utils'
import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

interface BrowserWorkspaceStageProps {
  viewportRef: RefObject<HTMLDivElement | null>
  webviewRef: RefObject<BrowserWebviewElement | null>
  currentUrl?: string | null
  currentUrlLabel?: string | null
  isNavigating?: boolean
  isPagePending?: boolean
  onReload?: () => void
  presentationError?: string | null
}

export function BrowserWorkspaceStage({
  viewportRef,
  webviewRef,
  currentUrl,
  currentUrlLabel,
  isNavigating = false,
  isPagePending = false,
  onReload,
  presentationError,
}: BrowserWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const errorSiteLabel = currentUrl
    ? formatBrowserAddressLabel(currentUrl, currentUrl)
    : currentUrlLabel || t('browser.stageTitle')
  const errorCode = presentationError?.match(/\b[A-Z][A-Z0-9_]{2,}\b/)?.[0] ?? null
  const showLoading = isPagePending && !presentationError
  const attachWebviewRef = (element: BrowserWebviewElement | null): void => {
    webviewRef.current = element
    element?.setAttribute('allowpopups', 'true')
  }

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <div className={styles.viewportShell}>
        <div ref={viewportRef} className={styles.viewportMount}>
          <webview
            ref={attachWebviewRef}
            src="about:blank"
            className={styles.webview}
            data-loading={showLoading ? 'true' : undefined}
            aria-busy={showLoading}
          />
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
                <p className={styles.errorDescription}>
                  {t('browser.pageUnavailableDescription', { site: errorSiteLabel })}
                </p>
                <div className={styles.errorHelp}>
                  <span>{t('browser.pageUnavailableTry')}</span>
                  <ul>
                    <li>{t('browser.pageUnavailableCheckNetwork')}</li>
                    <li>{t('browser.pageUnavailableCheckProxy')}</li>
                  </ul>
                </div>
                {errorCode && <p className={styles.errorCode}>{errorCode}</p>}
                <button
                  type="button"
                  className={styles.errorReloadButton}
                  disabled={isNavigating || !onReload}
                  onClick={() => onReload?.()}
                >
                  <RefreshCw className={styles.errorReloadIcon} strokeWidth={1.8} />
                  <span>{t('browser.reload')}</span>
                </button>
              </div>
            </div>
          )}
          <div className={styles.fallback} aria-hidden="true" />
        </div>
      </div>
    </section>
  )
}
