import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { memo, type ReactElement, type ReactNode, useCallback, useMemo } from 'react'
import { DownloadSimpleIcon, XIcon } from '@phosphor-icons/react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

import {
  buildContextOSDiagnosticsItem,
  buildContextViewDownloadText,
  buildContextViewItem,
} from '../builders/ChatDebugContextViewBuilders'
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
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
  onRestoreContextView?: (viewId: string) => void | Promise<any>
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
    lastContextUsageEstimate = null,
    contextView = null,
    contextViews = [],
    retrievalIndexDiagnostics = null,
    activeContextGovernanceReport = null,
    pendingGovernanceSuggestionIds = [],
    onApplyGovernanceDecision,
    onRestoreContextView,
  }: ChatDebugPanelProps): ReactElement => {
    const { t, locale } = useI18n()

    const modelContextItems = useMemo<DisclosureItem[]>(
      () => [
        ...(contextView
          ? [
              buildContextViewItem(
                contextView,
                locale,
                contextViews,
                retrievalIndexDiagnostics,
                activeContextGovernanceReport,
                pendingGovernanceSuggestionIds,
                onApplyGovernanceDecision,
                onRestoreContextView,
                contextView.id
              ),
            ]
          : []),
        ...(!contextView && (retrievalIndexDiagnostics || activeContextGovernanceReport)
          ? [
              buildContextOSDiagnosticsItem(
                locale,
                retrievalIndexDiagnostics,
                activeContextGovernanceReport,
                pendingGovernanceSuggestionIds,
                onApplyGovernanceDecision
              ),
            ]
          : []),
        ...buildModelContextItems(turnContexts, locale, lastContextUsageEstimate),
      ],
      [
        activeContextGovernanceReport,
        contextView,
        contextViews,
        lastContextUsageEstimate,
        locale,
        onApplyGovernanceDecision,
        onRestoreContextView,
        pendingGovernanceSuggestionIds,
        retrievalIndexDiagnostics,
        turnContexts,
      ]
    )
    const downloadText = useMemo(
      () =>
        [
          contextView
            ? buildContextViewDownloadText(
                contextView,
                locale,
                contextViews,
                retrievalIndexDiagnostics,
                activeContextGovernanceReport
              )
            : null,
          !contextView && retrievalIndexDiagnostics
            ? formatDebugValue({
                retrievalIndexDiagnostics,
              })
            : null,
          !contextView && activeContextGovernanceReport
            ? formatDebugValue({
                activeContextGovernanceReport,
              })
            : null,
          buildModelContextDownloadText(turnContexts, locale, lastContextUsageEstimate),
        ]
          .filter((item): item is string => !!item)
          .join('\n\n'),
      [
        activeContextGovernanceReport,
        contextView,
        contextViews,
        lastContextUsageEstimate,
        locale,
        retrievalIndexDiagnostics,
        turnContexts,
      ]
    )
    const handleDownload = useCallback(() => {
      if (!downloadText) return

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
