import { memo, useCallback, useMemo, type ReactElement, type ReactNode } from 'react'
import { DownloadSimpleIcon, XIcon } from '@phosphor-icons/react'
import { IconButton, ScrollArea, Stack } from '@/components/ui'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import {
  buildModelContextDownloadText,
  buildModelContextItems,
} from '../builders/ChatDebugModelContextBuilders'
import type { DisclosureItem } from './ChatDebug.shared'

interface ChatDebugPanelProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  showCloseButton?: boolean
  headerAction?: ReactNode
  turnContexts: ChatTurnContextSnapshot[]
}

function buildDownloadFilename(): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `velaros-model-context-${timestamp}.txt`
}

function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export const ChatDebugPanel = memo(
  ({
    open = false,
    onOpenChange,
    showCloseButton = true,
    headerAction,
    turnContexts,
  }: ChatDebugPanelProps): ReactElement => {
    const { t, locale } = useI18n()

    const modelContextItems = useMemo<DisclosureItem[]>(
      () => buildModelContextItems(turnContexts, locale),
      [locale, turnContexts]
    )
    const downloadText = useMemo(
      () => buildModelContextDownloadText(turnContexts, locale),
      [locale, turnContexts]
    )
    const handleDownload = useCallback(() => {
      if (!downloadText) {
        return
      }

      downloadTextFile(buildDownloadFilename(), downloadText)
    }, [downloadText])

    return (
      <aside className={`${styles.root} ${open ? styles.rootOpen : styles.rootClosed}`}>
        <div className={styles.header}>
          <p className={styles.title}>{t('debug.panelTitle')}</p>
          <div className={styles.headerActions}>
            <IconButton
              label={t('debug.downloadModelContext')}
              size="icon-sm"
              className={styles.closeButton}
              disabled={!downloadText}
              onClick={handleDownload}
            >
              <DownloadSimpleIcon size={14} />
            </IconButton>
            {headerAction}
            {!headerAction && showCloseButton && (
              <IconButton
                label={t('debug.closePanel')}
                size="icon-sm"
                className={styles.closeButton}
                onClick={() => onOpenChange?.(false)}
              >
                <XIcon size={14} />
              </IconButton>
            )}
          </div>
        </div>

        <ScrollArea className={styles.scroll}>
          <Stack className={styles.list} gap="sm">
            <ChatDebugTimeline items={modelContextItems} />
          </Stack>
        </ScrollArea>
      </aside>
    )
  }
)

ChatDebugPanel.displayName = 'ChatDebugPanel'
