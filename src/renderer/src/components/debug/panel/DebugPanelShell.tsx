import { useCallback, useEffect, useRef } from 'react'
import { PulseIcon } from '@phosphor-icons/react/dist/csr/Pulse'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  ReactNode,
} from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'

import { getDebugPanelWidthCssValue } from '@/hooks/debug/debugPanelStore'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugPanelShellProps {
  open?: boolean
  panelWidthPx: number
  onPanelWidthChange?: (widthPx: number) => void
  onPanelWidthReset?: () => void
  onDownload?: () => void
  onClose?: (open: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  children: ReactNode
}

interface PanelResize {
  handle: HTMLButtonElement
  pointerId: number
  startX: number
  startWidth: number
}

export function DebugPanelShell({
  open = false,
  panelWidthPx,
  onPanelWidthChange,
  onPanelWidthReset,
  onDownload,
  onClose,
  showCloseButton = true,
  headerAction,
  children,
}: DebugPanelShellProps): ReactElement {
  const { t } = useI18n()
  const resizeRef = useRef<Nullable<PanelResize>>(null)
  const shellStyle = {
    '--debug-panel-width': getDebugPanelWidthCssValue(panelWidthPx),
  } as CSSProperties

  const stopResize = useCallback((): void => {
    const resize = resizeRef.current
    resizeRef.current = null
    if (resize?.handle.hasPointerCapture(resize.pointerId))
      resize.handle.releasePointerCapture(resize.pointerId)
  }, [])

  useEffect(() => {
    if (!open) stopResize()
    return stopResize
  }, [open, stopResize])

  function handleResizePointerDown(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (!open || !onPanelWidthChange || event.button !== 0 || resizeRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = {
      handle: event.currentTarget,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: panelWidthPx,
    }
  }

  function handleResizePointerMove(event: ReactPointerEvent<HTMLButtonElement>): void {
    const resize = resizeRef.current
    if (resize?.pointerId !== event.pointerId) return
    onPanelWidthChange?.(resize.startWidth + resize.startX - event.clientX)
  }

  function handleResizeEnd(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (resizeRef.current?.pointerId === event.pointerId) stopResize()
  }

  return (
    <div
      className={`${styles.shell} ${open ? styles.shellOpen : styles.shellClosed}`}
      style={shellStyle}
    >
      <button
        type="button"
        className={styles.resizeHandle}
        aria-label={t('debug.resizePanel')}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizeEnd}
        onPointerCancel={handleResizeEnd}
        onLostPointerCapture={handleResizeEnd}
        onDoubleClick={onPanelWidthReset}
      />

      <aside className={styles.panel}>
        <div className={styles.header}>
          <Paragraph spacing="none" className={styles.title}>
            <PulseIcon size={18} weight="bold" aria-hidden="true" />
            {t('debug.panelTitle')}
          </Paragraph>
          <div className={styles.headerActions}>
            {!!onDownload && (
              <IconButton
                label={t('debug.downloadModelContext')}
                size="icon-sm"
                className={styles.headerButton}
                onClick={onDownload}
              >
                <DownloadSimpleIcon size={16} />
              </IconButton>
            )}
            {headerAction}
            {!headerAction && showCloseButton && (
              <IconButton
                label={t('debug.closePanel')}
                size="icon-sm"
                className={styles.headerButton}
                onClick={() => onClose?.(false)}
              >
                <XIcon size={16} />
              </IconButton>
            )}
          </div>
        </div>

        <div className={styles.body}>{children}</div>
      </aside>
    </div>
  )
}
