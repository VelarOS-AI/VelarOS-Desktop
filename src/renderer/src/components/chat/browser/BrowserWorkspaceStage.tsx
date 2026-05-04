import React, { type RefObject } from 'react'
import { useI18n } from '@/i18n'
import styles from '@/styles/BrowserWorkspaceStage.module.css'
import type { BrowserWebviewElement } from './useBrowserPageStage'

interface BrowserWorkspaceStageProps {
  viewportRef: RefObject<HTMLDivElement | null>
  webviewRef: RefObject<BrowserWebviewElement | null>
  presentationError?: string | null
}

export function BrowserWorkspaceStage({
  viewportRef,
  webviewRef,
  presentationError,
}: BrowserWorkspaceStageProps): React.ReactElement {
  const { t } = useI18n()
  const attachWebviewRef = (element: BrowserWebviewElement | null): void => {
    webviewRef.current = element
    element?.setAttribute('allowpopups', 'true')
  }

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <div className={styles.viewportShell}>
        <div ref={viewportRef} className={styles.viewportMount}>
          <webview ref={attachWebviewRef} src="about:blank" className={styles.webview} />
          <div className={styles.fallback}>
            <span className={styles.fallbackStatus}>{t('browser.stageLoading')}</span>
            <div className={styles.skeletonFrame} aria-hidden="true">
              <div className={styles.skeletonTopBar}>
                <span className={styles.skeletonDot} />
                <span className={styles.skeletonDot} />
                <span className={styles.skeletonDot} />
                <span className={styles.skeletonAddress} />
              </div>
              <div className={styles.skeletonHero}>
                <span className={styles.skeletonHeroLine} />
                <span className={styles.skeletonHeroLineShort} />
              </div>
              <div className={styles.skeletonToolbar}>
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className={styles.skeletonGrid}>
                {Array.from({ length: 6 }).map((_, index) => (
                  <div className={styles.skeletonCard} key={index}>
                    <span className={styles.skeletonThumb} />
                    <span className={styles.skeletonLine} />
                    <span className={styles.skeletonLineShort} />
                  </div>
                ))}
              </div>
            </div>
            {presentationError && <p>{presentationError}</p>}
          </div>
        </div>
      </div>
    </section>
  )
}
