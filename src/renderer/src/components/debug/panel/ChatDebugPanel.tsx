import { memo, type ReactElement, type ReactNode,useCallback, useMemo } from 'react'
import { DownloadSimpleIcon, XIcon } from '@phosphor-icons/react'

import { IconButton, Paragraph, ScrollArea, Stack } from '@velaros/ui-foundation'

import type { ChatTurnContextSnapshot } from '@hooks/chat'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import {
  buildModelContextDownloadText,
  buildModelContextItems,
} from '../builders/ChatDebugModelContextBuilders'

import type { DisclosureItem } from './ChatDebug.shared'
import { ChatDebugTimeline } from './ChatDebugTimeline'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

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
          <Paragraph spacing="none" className={styles.title}>
            {t('debug.panelTitle')}
          </Paragraph>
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
