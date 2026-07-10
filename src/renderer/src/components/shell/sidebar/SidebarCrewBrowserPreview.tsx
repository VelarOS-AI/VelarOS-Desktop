import { type CSSProperties, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BrowserIcon, XIcon } from '@phosphor-icons/react'

import { Result } from '@velaros/core/result'
import type { BrowserPagePreviewFrame } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { useTimerScope } from '@hooks/generic'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import type { SidebarCrewBrowserPreviewTarget } from '@utils/app/sidebarSessionPane.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/components/shell/Sidebar.module.css'

const PreviewRefreshIntervalMs = 1_400
const log = Log.tag('sidebar-crew-browser-preview')

interface SidebarCrewBrowserPreviewProps {
  target: SidebarCrewBrowserPreviewTarget
  onClose: () => void
}

/**
 * 后台 browser lane 的只读观察窗。
 *
 * 每次只保留一个未落盘 JPEG 帧；组件卸载即停止拉取，不改变 Agent 的浏览器会话状态。
 */
export function SidebarCrewBrowserPreview({
  target,
  onClose,
}: SidebarCrewBrowserPreviewProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('SidebarCrewBrowserPreview')
  const viewportBoundaryRef = useRef<Nullable<HTMLElement>>(null)
  const [frame, setFrame] = useState<Nullable<BrowserPagePreviewFrame>>(null)
  const {
    elementRef: panelRef,
    handleProps: panelHeaderDragProps,
    style: dragStyle,
  } = useDraggableOverlay<HTMLElement>({
    boundaryRef: viewportBoundaryRef,
    margin: 12,
  })
  const panelStyle = useMemo<CSSProperties | undefined>(() => {
    if (!dragStyle) return undefined
    return { ...dragStyle, right: 'auto' }
  }, [dragStyle])

  useEffect(() => {
    viewportBoundaryRef.current = document.documentElement
  }, [])

  useEffect(() => {
    let cancelled = false
    let didLogUnavailable = false
    let refreshTimer: Nullable<ReturnType<typeof timers.after>> = null

    setFrame(null)

    const scheduleNextFrame = (): void => {
      if (cancelled) return
      refreshTimer = timers.after(PreviewRefreshIntervalMs, () => void captureFrame(), {
        label: 'sidebar.crewBrowserPreview.refresh',
      })
    }

    const captureFrame = async (): Promise<void> => {
      if (document.hidden) {
        scheduleNextFrame()
        return
      }

      try {
        const nextFrame = Result.unwrap(
          await rendererIpc.chat.captureWorkspaceCrewBrowserPreview({
            sessionId: target.parentCrewSessionId,
            instanceId: target.instanceId,
            maxWidth: 720,
            quality: 68,
          })
        )
        if (!cancelled) setFrame(nextFrame)
      } catch (error) {
        // Browser lane 可能仍在启动或正在更换 driver；保留最后一帧并在下一周期重试。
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
  }, [target.instanceId, target.parentCrewSessionId, timers])

  return createPortal(
    <aside
      ref={panelRef}
      className={styles.crewBrowserPreview}
      aria-label={`${t('sidebar.crewBrowserPreviewTitle')} · ${target.title}`}
      style={panelStyle}
    >
      <header className={styles.crewBrowserPreviewHeader} {...panelHeaderDragProps}>
        <span className={styles.crewBrowserPreviewIcon} aria-hidden="true">
          <BrowserIcon size={14} weight="duotone" />
        </span>
        <div className={styles.crewBrowserPreviewHeading}>
          <span className={styles.crewBrowserPreviewTitle}>{target.title}</span>
          <span className={styles.crewBrowserPreviewKicker}>
            {t('sidebar.crewBrowserPreviewTitle')}
          </span>
        </div>
        {target.running && (
          <span className={styles.crewBrowserPreviewLive}>
            <span className={styles.crewBrowserPreviewLiveDot} aria-hidden="true" />
            {t('sidebar.crewBrowserPreviewLive')}
          </span>
        )}
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.crewBrowserPreviewClose}
          label={t('common.close')}
          title={t('common.close')}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onClose}
        >
          <XIcon size={13} />
        </IconButton>
      </header>
      <div className={styles.crewBrowserPreviewViewport}>
        {frame ? (
          <img
            className={styles.crewBrowserPreviewImage}
            src={frame.dataUrl}
            alt={frame.title || target.title}
            draggable={false}
          />
        ) : (
          <div className={styles.crewBrowserPreviewWaiting} aria-live="polite">
            <span className={styles.crewBrowserPreviewWaitingPulse} aria-hidden="true" />
            <span>{t('sidebar.crewBrowserPreviewWaiting')}</span>
          </div>
        )}
      </div>
      {!!frame && (
        <footer className={styles.crewBrowserPreviewFooter} title={frame.url}>
          {frame.url}
        </footer>
      )}
    </aside>,
    document.body
  )
}
