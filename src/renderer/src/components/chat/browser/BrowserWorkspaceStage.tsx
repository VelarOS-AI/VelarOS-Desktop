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

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <div className={styles.viewportShell}>
        <div ref={viewportRef} className={styles.viewportMount}>
          <webview ref={webviewRef} src="about:blank" className={styles.webview} />
          <div className={styles.fallback}>
            <span>{t('browser.stageLoading')}</span>
            {presentationError && <p>{presentationError}</p>}
          </div>
        </div>
      </div>
    </section>
  )
}
