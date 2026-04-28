import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Focus, LogOut, RefreshCw } from 'lucide-react'
import { Result } from '@shared/result'
import { AppError } from '@shared/error'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/BrowserWorkspaceStage.module.css'

interface BrowserWorkspaceStageProps {
  sessionId: string
  refreshKey?: number
  onExit?: () => Promise<void> | void
}

function getAddressLabel(url: string): string {
  try {
    const parsedUrl = new URL(url)
    return parsedUrl.host || parsedUrl.origin
  } catch {
    return url
  }
}

export function BrowserWorkspaceStage({
  sessionId,
  refreshKey,
  onExit,
}: BrowserWorkspaceStageProps): React.ReactElement {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const { overview } = useSessionWorkspace(sessionId, refreshKey)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [presentationError, setPresentationError] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isExiting, setIsExiting] = useState(false)
  const browserContext = overview?.browserSiteContext ?? null
  const addressLabel = browserContext
    ? getAddressLabel(browserContext.url)
    : t('browser.stageTitle')

  const attachBrowserPage = useCallback(async (): Promise<void> => {
    const element = viewportRef.current
    if (!browserContext || !element) {
      return
    }

    const rect = element.getBoundingClientRect()
    if (rect.width < 240 || rect.height < 180) {
      return
    }

    try {
      Result.unwrap(
        await window.api.attachBrowserPage(sessionId, {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        })
      )
      setPresentationError(null)
    } catch (err) {
      setPresentationError(AppError.from(err).message)
    }
  }, [browserContext?.url, browserContext?.workspaceRoot, sessionId])

  const handleCaptureScreenshot = useCallback(async (): Promise<void> => {
    if (!browserContext || isCapturing) {
      return
    }

    const rect = viewportRef.current?.getBoundingClientRect()
    const width = rect ? Math.round(rect.width) : undefined
    const height = rect ? Math.round(rect.height) : undefined

    try {
      setIsCapturing(true)
      const screenshot = Result.unwrap(
        await window.api.captureBrowserPageScreenshot(sessionId, {
          width,
          height,
        })
      )

      message.success({
        title: t('browser.screenshotSaved'),
        description: screenshot.relativePath,
        actionLabel: t('browser.openScreenshot'),
        showClose: true,
        onAction: () => {
          void window.api.openPath(sessionId, screenshot.path)
        },
      })
    } catch (err) {
      message.error({
        title: t('browser.screenshotFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      setIsCapturing(false)
      void attachBrowserPage()
    }
  }, [attachBrowserPage, browserContext, isCapturing, message, sessionId, t])

  const handleExitBrowser = useCallback(async (): Promise<void> => {
    if (isExiting) {
      return
    }

    let didExit = false
    try {
      setIsExiting(true)
      Result.unwrap(await window.api.leaveBrowserSite(sessionId))
      didExit = true
      await onExit?.()
    } catch (err) {
      message.error({
        title: t('browser.exitFailed'),
        description: AppError.from(err).message,
        showClose: true,
      })
    } finally {
      if (!didExit) {
        setIsExiting(false)
      }
    }
  }, [isExiting, message, onExit, sessionId, t])

  useEffect(() => {
    const element = viewportRef.current
    if (!browserContext || !element) {
      return
    }

    void attachBrowserPage()
    const resizeObserver = new ResizeObserver(() => {
      void attachBrowserPage()
    })
    resizeObserver.observe(element)
    window.addEventListener('resize', attachBrowserPage)

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', attachBrowserPage)
      void window.api.detachBrowserPage(sessionId)
    }
  }, [attachBrowserPage, browserContext?.url, browserContext?.workspaceRoot, sessionId])

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <header className={styles.chromeBar}>
        <div className={styles.navControls} aria-hidden="true">
          <span className={styles.navIcon}>
            <ArrowLeft className={styles.chromeIcon} strokeWidth={1.7} />
          </span>
          <span className={`${styles.navIcon} ${styles.navIconMuted}`.trim()}>
            <ArrowRight className={styles.chromeIcon} strokeWidth={1.7} />
          </span>
          <span className={styles.navIcon}>
            <RefreshCw className={styles.chromeIcon} strokeWidth={1.7} />
          </span>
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
            disabled={!browserContext || isCapturing || isExiting}
            onClick={() => {
              void handleCaptureScreenshot()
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
              void handleExitBrowser()
            }}
          >
            <LogOut className={styles.chromeIcon} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      <div className={styles.viewportShell}>
        <div ref={viewportRef} className={styles.viewportMount}>
          <div className={styles.fallback}>
            <span>{t('browser.stageLoading')}</span>
            {presentationError && <p>{presentationError}</p>}
          </div>
        </div>
      </div>
    </section>
  )
}
