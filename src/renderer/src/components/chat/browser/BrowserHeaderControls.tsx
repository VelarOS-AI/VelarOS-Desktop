import React from 'react'
import { ArrowLeft, ArrowRight, Focus, LogOut, RefreshCw } from 'lucide-react'
import type { BrowserPageNavigationAction } from '@shared/types'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/BrowserWorkspaceStage.module.css'
import type { BrowserPageStageController } from './useBrowserPageStage'

interface BrowserHeaderControlsProps {
  controller: BrowserPageStageController
}

export function BrowserHeaderControls({
  controller,
}: BrowserHeaderControlsProps): React.ReactElement {
  const { t } = useI18n()
  const {
    browserContext,
    addressLabel,
    isCapturing,
    isExiting,
    isNavigating,
    pageState,
    navigate,
    captureScreenshot,
    exitBrowser,
  } = controller
  const controlsDisabled = !browserContext || isCapturing || isExiting || isNavigating

  const handleNavigate = (action: BrowserPageNavigationAction): void => {
    void navigate(action)
  }

  return (
    <div className={styles.topBarChrome} aria-label={t('browser.stageTitle')}>
      <div className={styles.navControls}>
        <button
          type="button"
          className={styles.navButton}
          title={t('browser.goBack')}
          aria-label={t('browser.goBack')}
          disabled={controlsDisabled || !pageState.canGoBack}
          onClick={() => handleNavigate('back')}
        >
          <ArrowLeft className={styles.chromeIcon} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className={styles.navButton}
          title={t('browser.goForward')}
          aria-label={t('browser.goForward')}
          disabled={controlsDisabled || !pageState.canGoForward}
          onClick={() => handleNavigate('forward')}
        >
          <ArrowRight className={styles.chromeIcon} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className={styles.navButton}
          title={t('browser.reload')}
          aria-label={t('browser.reload')}
          disabled={controlsDisabled}
          onClick={() => handleNavigate('reload')}
        >
          <RefreshCw className={styles.chromeIcon} strokeWidth={1.7} />
        </button>
      </div>

      <div className={styles.addressLabel} title={addressLabel}>
        {addressLabel}
      </div>

      <div className={styles.chromeActions}>
        <button
          type="button"
          className={StyleUtils.cx(styles.chromeActionButton, isCapturing && styles.pending)}
          title={t('browser.captureScreenshot')}
          aria-label={t('browser.captureScreenshot')}
          disabled={!browserContext || isCapturing || isExiting || isNavigating}
          onClick={() => {
            void captureScreenshot()
          }}
        >
          <Focus className={styles.chromeIcon} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className={StyleUtils.cx(styles.chromeActionButton, isExiting && styles.pending)}
          title={t('browser.exit')}
          aria-label={t('browser.exit')}
          disabled={!browserContext || isExiting}
          onClick={() => {
            void exitBrowser()
          }}
        >
          <LogOut className={styles.chromeIcon} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
