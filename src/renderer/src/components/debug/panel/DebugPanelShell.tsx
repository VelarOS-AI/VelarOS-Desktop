import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react'
import { useCallback } from 'react'
import { DownloadSimpleIcon, XIcon } from '@phosphor-icons/react'

import { getDebugPanelWidthCssValue } from '@hooks/debug/debugPanelStore'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugPanelShellProps {
  open?: boolean
  panelWidthPx: number
  onPanelWidthChange?: (widthPx: number) => void
  onPanelWidthReset?: () => void
  onDownload?: () => void
  downloadDisabled?: boolean
  onClose?: (open: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  children: ReactNode
}

export function DebugPanelShell({
  open = false,
  panelWidthPx,
  onPanelWidthChange,
  onPanelWidthReset,
  onDownload,
  downloadDisabled = false,
  onClose,
  showCloseButton = true,
  headerAction,
  children,
}: DebugPanelShellProps): ReactElement {
  const { t } = useI18n()
  const shellStyle = {
    '--debug-panel-width': getDebugPanelWidthCssValue(panelWidthPx),
  } as CSSProperties

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!onPanelWidthChange) return

      event.preventDefault()
      const handle = event.currentTarget
      const startX = event.clientX
      const startWidth = panelWidthPx
      handle.setPointerCapture(event.pointerId)

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const delta = startX - moveEvent.clientX
        onPanelWidthChange(startWidth + delta)
      }

      const handlePointerUp = (upEvent: PointerEvent): void => {
        handle.releasePointerCapture(upEvent.pointerId)
        window.removeEventListener('pointermove', handlePointerMove)
        window.removeEventListener('pointerup', handlePointerUp)
      }

      window.addEventListener('pointermove', handlePointerMove)
      window.addEventListener('pointerup', handlePointerUp)
    },
    [onPanelWidthChange, panelWidthPx]
  )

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
        onDoubleClick={onPanelWidthReset}
      />

      <aside className={styles.panel}>
        <div className={styles.header}>
          <Paragraph spacing="none" className={styles.title}>
            {t('debug.panelTitle')}
          </Paragraph>
          <div className={styles.headerActions}>
            {onDownload ? (
              <IconButton
                label={t('debug.downloadModelContext')}
                size="icon-sm"
                className={styles.headerButton}
                disabled={downloadDisabled}
                onClick={onDownload}
              >
                <DownloadSimpleIcon size={14} />
              </IconButton>
            ) : null}
            {headerAction}
            {!headerAction && showCloseButton ? (
              <IconButton
                label={t('debug.closePanel')}
                size="icon-sm"
                className={styles.headerButton}
                onClick={() => onClose?.(false)}
              >
                <XIcon size={14} />
              </IconButton>
            ) : null}
          </div>
        </div>

        <ScrollArea className={styles.scroll}>{children}</ScrollArea>
      </aside>
    </div>
  )
}
