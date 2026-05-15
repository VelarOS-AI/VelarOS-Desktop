import React, { memo } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import { Button, Text } from '@velaros/ui-foundation'

import type { ChatMessage } from '@shared/types'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { FileChangeSummaryList } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useMessageFileChangeSummaryViewModel } from '@hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/conversation/files/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  formatPathForDisplay?: (path: string) => string
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
}

export const MessageFileChangeSummary = memo(
  ({
    message,
    sessionId,
    formatPathForDisplay,
    onOpenEntry,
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
            <Text>{t('chat.fileChangeSummaryLoading')}</Text>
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
            <Text>
              {t('chat.fileChangeSummaryFilesChanged', {
                count: summary.model.entries.length,
              })}
            </Text>
            <Text className={styles.added}>+{summary.model.totalAdded}</Text>
            <Text className={styles.removed}>-{summary.model.totalRemoved}</Text>
          </div>
          <Button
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
            if (onOpenEntry) {
              void onOpenEntry(entry)
              return
            }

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
