import { type CSSProperties, type ReactElement, type RefObject } from 'react'
import { TerminalWindowIcon, XIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Text } from '@velaros/ui-foundation'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

export type BackgroundConsoleTone = 'active' | 'default' | 'error' | 'success' | 'warning'

export interface BackgroundConsoleItem {
  id: string
  tone: BackgroundConsoleTone
  createdAt: number
  label: string
  title: string
  summary: Nullable<string>
}

interface BackgroundConsoleOverlayProps {
  dragRef: RefObject<Nullable<HTMLElement>>
  dragStyle?: CSSProperties
  headerDragProps: Pick<
    React.HTMLAttributes<HTMLElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'
  >
  overlayAriaLabel: string
  titleText: string
  stageLine: Nullable<string>
  closeAriaLabel: string
  emptyText: string
  items: BackgroundConsoleItem[]
  onRequestClose: () => void
}

const cx = StyleUtils.bindCx(styles)

function formatTime(timestamp: number | undefined): string {
  if (!timestamp) {
    return '-'
  }

  return new Date(timestamp).toLocaleTimeString()
}

export function BackgroundConsoleOverlay({
  dragRef,
  dragStyle,
  headerDragProps,
  overlayAriaLabel,
  titleText,
  stageLine,
  closeAriaLabel,
  emptyText,
  items,
  onRequestClose,
}: BackgroundConsoleOverlayProps): ReactElement {
  return (
    <section
      ref={dragRef}
      className={styles.backgroundConsoleOverlay}
      aria-label={overlayAriaLabel}
      style={dragStyle || undefined}
    >
      <header className={styles.backgroundConsoleHeader} {...headerDragProps}>
        <div className={styles.backgroundConsoleHeading}>
          <TerminalWindowIcon size={14} />
          <Text>{titleText}</Text>
        </div>
        {stageLine ? <Text className={styles.backgroundConsoleStage}>{stageLine}</Text> : null}
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={closeAriaLabel}
          title={closeAriaLabel}
          className={styles.backgroundConsoleClose}
          onPointerDown={(event) => {
            event.stopPropagation()
          }}
          onClick={onRequestClose}
        >
          <XIcon size={14} />
        </IconButton>
      </header>
      {items.length ? (
        <div className={styles.backgroundConsoleList}>
          {items.map((item) => (
            <div className={styles.backgroundConsoleRow} key={item.id}>
              <Text className={styles.backgroundConsoleTime}>{formatTime(item.createdAt)}</Text>
              <Text
                className={cx(
                  'backgroundConsoleKind',
                  item.tone === 'active' && 'backgroundConsoleKindActive',
                  item.tone === 'success' && 'backgroundConsoleKindSuccess',
                  item.tone === 'warning' && 'backgroundConsoleKindWarning',
                  item.tone === 'error' && 'backgroundConsoleKindError'
                )}
              >
                {item.label}
              </Text>
              <Text className={styles.backgroundConsoleText}>
                {item.title}
                {item.summary ? <small>{item.summary}</small> : null}
              </Text>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.backgroundConsoleEmpty}>{emptyText}</div>
      )}
    </section>
  )
}
