import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserIcon, XIcon } from '@phosphor-icons/react'
import { useSearchParams } from 'react-router-dom'

import { Result } from '@velaros/core/result'
import type { BrowserPagePreviewFrame } from '@velaros/core/types'
import type { AppCrewBrowserPreviewWindowMotion } from '@velaros/ipc'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/pages/BrowserPreviewWindowPage.module.css'

const FocusedPreviewRefreshIntervalMs = 1_050
const BackgroundPreviewRefreshIntervalMs = 2_700
const PreviewMotionResetMs = 440
const log = Log.tag('crew-browser-preview-window')

interface BrowserPreviewTarget {
  parentCrewSessionId: string
  instanceId: string
  title: string
}

interface PreviewWindowActivity {
  visible: boolean
  focused: boolean
}

function readPreviewWindowActivity(): PreviewWindowActivity {
  return {
    visible: document.visibilityState === 'visible',
    focused: document.hasFocus(),
  }
}

function BrowserPreviewWindowPage(): ReactElement {
  const { t } = useI18n()
  const [searchParams] = useSearchParams()
  const timers = useTimerScope('BrowserPreviewWindowPage')
  const lastAspectRatioRef = useRef<Nullable<number>>(null)
  const [frame, setFrame] = useState<Nullable<BrowserPagePreviewFrame>>(null)
  const [captureAvailable, setCaptureAvailable] = useState(true)
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [windowActivity, setWindowActivity] = useState(readPreviewWindowActivity)
  const [motion, setMotion] = useState<AppCrewBrowserPreviewWindowMotion | 'idle'>('idle')
  const target = useMemo<Nullable<BrowserPreviewTarget>>(() => {
    const parentCrewSessionId = searchParams.get('parentCrewSessionId')?.trim()
    const instanceId = searchParams.get('instanceId')?.trim()
    const title = searchParams.get('title')?.trim()
    if (!parentCrewSessionId || !instanceId || !title) return null
    return { parentCrewSessionId, instanceId, title }
  }, [searchParams])

  useEffect(() => {
    if (target) document.title = target.title
  }, [target])

  useEffect(() => {
    const updateActivity = (): void => {
      const nextActivity = readPreviewWindowActivity()
      setWindowActivity((currentActivity) =>
        currentActivity.visible === nextActivity.visible &&
        currentActivity.focused === nextActivity.focused
          ? currentActivity
          : nextActivity
      )
    }

    window.addEventListener('focus', updateActivity)
    window.addEventListener('blur', updateActivity)
    document.addEventListener('visibilitychange', updateActivity)
    return () => {
      window.removeEventListener('focus', updateActivity)
      window.removeEventListener('blur', updateActivity)
      document.removeEventListener('visibilitychange', updateActivity)
    }
  }, [])

  useEffect(() => {
    let resetTimer: Nullable<ReturnType<typeof timers.after>> = null
    return rendererIpc.app.onCrewBrowserPreviewWindowMotion((nextMotion) => {
      resetTimer?.cancel()
      setMotion(nextMotion)
      if (nextMotion === 'moving') return
      resetTimer = timers.after(PreviewMotionResetMs, () => setMotion('idle'), {
        label: 'browserPreview.motionReset',
      })
    })
  }, [timers])

  useEffect(() => {
    if (!target || !windowActivity.visible) return

    let cancelled = false
    let refreshTimer: Nullable<ReturnType<typeof timers.after>> = null
    let didLogUnavailable = false

    const scheduleNextFrame = (): void => {
      if (cancelled) return
      refreshTimer = timers.after(
        windowActivity.focused
          ? FocusedPreviewRefreshIntervalMs
          : BackgroundPreviewRefreshIntervalMs,
        () => void captureFrame(),
        { label: 'browserPreview.refresh' }
      )
    }

    const captureFrame = async (): Promise<void> => {
      try {
        const nextFrame = Result.unwrap(
          await rendererIpc.chat.captureWorkspaceCrewBrowserPreview({
            sessionId: target.parentCrewSessionId,
            instanceId: target.instanceId,
            maxWidth: windowActivity.focused
              ? Math.min(1_440, Math.max(720, Math.round(window.innerWidth * 2)))
              : Math.min(1_200, Math.max(640, Math.round(window.innerWidth * 1.5))),
            quality: windowActivity.focused ? 72 : 64,
          })
        )
        if (cancelled) return

        setFrame(nextFrame)
        setCaptureAvailable(true)
        const aspectRatio = nextFrame.width / nextFrame.height
        if (
          Number.isFinite(aspectRatio) &&
          (!lastAspectRatioRef.current ||
            Math.abs(lastAspectRatioRef.current - aspectRatio) >= 0.005)
        ) {
          lastAspectRatioRef.current = aspectRatio
          void rendererIpc.app.setCrewBrowserPreviewAspectRatio(aspectRatio).catch((error) => {
            log.debug('浏览器观察窗比例同步失败', { error: String(error) })
          })
        }
      } catch (error) {
        if (!cancelled) setCaptureAvailable(false)
        if (!didLogUnavailable) {
          didLogUnavailable = true
          log.debug('后台浏览器预览帧尚未就绪，等待下一次刷新', {
            parentCrewSessionId: target.parentCrewSessionId,
            instanceId: target.instanceId,
            error: String(error),
          })
        }
      } finally {
        scheduleNextFrame()
      }
    }

    void captureFrame()
    return () => {
      cancelled = true
      refreshTimer?.cancel()
    }
  }, [target, timers, windowActivity.focused, windowActivity.visible])

  useEffect(() => {
    if (!frame || captureAvailable || !windowActivity.visible) return
    setClockNow(Date.now())
    const clockTimer = timers.every(1_000, () => setClockNow(Date.now()), {
      label: 'browserPreview.staleClock',
    })
    return () => {
      clockTimer.cancel()
    }
  }, [captureAvailable, frame, timers, windowActivity.visible])

  if (!target)
    return <main className={styles.invalid}>{t('sidebar.crewBrowserPreviewUnavailable')}</main>

  const statusLabel =
    frame && captureAvailable
      ? t('sidebar.crewBrowserPreviewLive')
      : frame
        ? t('sidebar.crewBrowserPreviewPaused')
        : captureAvailable
          ? t('sidebar.crewBrowserPreviewWaiting')
          : t('sidebar.crewBrowserPreviewUnavailable')
  const staleAgeSeconds = frame ? Math.max(0, Math.floor((clockNow - frame.capturedAt) / 1_000)) : 0

  return (
    <main className={styles.windowRoot} data-motion={motion}>
      <header className={styles.toolbar}>
        <span className={styles.browserMark} aria-hidden="true">
          <BrowserIcon size={14} weight="duotone" />
        </span>
        <span className={styles.title}>{target.title}</span>
        <span className={styles.readonly}>{t('sidebar.crewBrowserPreviewReadonly')}</span>
        <span
          className={styles.statusDot}
          data-live={!!(frame && captureAvailable)}
          aria-label={statusLabel}
          title={statusLabel}
        />
        <button
          type="button"
          className={styles.closeButton}
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={() => void rendererIpc.app.closeCrewBrowserPreviewWindow()}
        >
          <XIcon size={13} />
        </button>
      </header>
      <section className={styles.viewport} aria-label={t('sidebar.crewBrowserPreviewTitle')}>
        {frame ? (
          <img
            className={styles.previewImage}
            data-stale={!captureAvailable}
            src={frame.dataUrl}
            alt={frame.title || target.title}
            draggable={false}
          />
        ) : (
          <div className={styles.waiting} aria-live="polite">
            <span className={styles.waitingPulse} aria-hidden="true" />
            <span>{statusLabel}</span>
          </div>
        )}
        {!!frame && !captureAvailable && (
          <div className={styles.staleNotice} role="status" aria-live="polite">
            <span className={styles.staleGlyph} aria-hidden="true" />
            <span className={styles.staleText}>
              <strong>{t('sidebar.crewBrowserPreviewPaused')}</strong>
              <span>
                {t('sidebar.crewBrowserPreviewLastUpdated', { seconds: staleAgeSeconds })}
              </span>
            </span>
          </div>
        )}
        {!!frame?.url && <span className={styles.url}>{frame.url}</span>}
      </section>
    </main>
  )
}

export { BrowserPreviewWindowPage }
