import { type ReactElement, type RefObject } from 'react'
import { RefreshCw, WifiOff } from 'lucide-react'

import { Button, Paragraph, Text } from '@velaros/ui-foundation'

import type { BrowserWebviewElement } from '@hooks/chat/browser/useBrowserPageStage'
import { formatBrowserAddressLabel } from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

interface BrowserWorkspaceStageProps {
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  currentUrl?: LooseOptional<string>
  currentUrlLabel?: LooseOptional<string>
  isNavigating?: boolean
  isPagePending?: boolean
  onReload?: () => void
  presentationError?: LooseOptional<string>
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
  const errorCode = (<T,>(value: T) => (isPresent(value) ? value : null))(presentationError?.match(/\b[A-Z][A-Z0-9_]{2,}\b/)?.[0])
  const showLoading = isPagePending && !presentationError
  const attachWebviewRef = (element: Nullable<HTMLWebViewElement>): void => {
    const webview = element as Nullable<BrowserWebviewElement>
    webviewRef.current = webview
    webview?.setAttribute('allowpopups', 'true')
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
      </div>
    </section>
  )
}
