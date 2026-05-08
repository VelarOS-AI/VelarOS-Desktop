import React, { memo } from 'react'
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { ChatMessage } from '@shared/types'
import { Button } from '@/components/ui'
import { useMessageFileChangeSummaryViewModel } from '@/hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n'
import { FileChangeSummaryList } from '@/components/chat/conversation/files/FileChangeSummaryList'
import styles from '@/styles/components/chat/conversation/files/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  formatPathForDisplay?: (path: string) => string
}

export const MessageFileChangeSummary = memo(
  ({
    message,
    sessionId,
    formatPathForDisplay,
  }: MessageFileChangeSummaryProps): React.ReactElement | null => {
    const { t } = useI18n()
    const summary = useMessageFileChangeSummaryViewModel({ message, sessionId })

    if (!summary.hasDescriptors) {
      return null
    }

    if (summary.isLoadingInitial) {
      return (
        <div className={styles.root}>
          <div className={styles.feedback}>
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
            <span>{t('chat.fileChangeSummaryLoading')}</span>
          </div>
        </div>
      )
    }

    if (summary.model.entries.length === 0) {
      return summary.isUnavailable ? (
        <div className={styles.root}>
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        </div>
      ) : null
    }

    return (
      <div className={styles.root}>
        <div className={styles.header}>
          <div className={styles.headerSummary}>
            <span>
              {t('chat.fileChangeSummaryFilesChanged', {
                count: summary.model.entries.length,
              })}
            </span>
            <span className={styles.added}>+{summary.model.totalAdded}</span>
            <span className={styles.removed}>-{summary.model.totalRemoved}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={styles.toggleAllButton}
            disabled={summary.isTogglingChanges || !summary.model.changeIds.length}
            onClick={() => {
              void summary.toggleAllChanges()
            }}
          >
            {summary.isTogglingChanges ? (
              <SpinnerGapIcon size={15} className={styles.spinIcon} />
            ) : summary.allRolledBack ? (
              <ArrowClockwiseIcon size={15} />
            ) : (
              <ArrowCounterClockwiseIcon size={15} />
            )}
            {summary.allRolledBack
              ? t('chat.fileChangeSummaryRestoreAll')
              : t('chat.fileChangeSummaryUndoAll')}
          </Button>
        </div>
        <FileChangeSummaryList
          entries={summary.entries}
          expandedKeys={summary.expandedKeys}
          formatPathForDisplay={formatPathForDisplay}
          onOpenEntry={(entry) => {
            void summary.openEntry(entry)
          }}
          onToggleEntry={summary.toggleEntryExpanded}
          onToggleEntryChanges={(entry) => {
            void summary.toggleEntryChanges(entry)
          }}
        />
      </div>
    )
  }
)

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
