import React, { memo, useMemo } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  MagnifyingGlassIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { FileChangeSummaryList } from '@velaros-ai/ui/conversation'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import type { ChatMessage, ChatMessageRunMarker } from '@hooks/chat'
import { useMessageFileChangeSummaryViewModel } from '@hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n'

import styles from './MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  runMarker?: LooseOptional<ChatMessageRunMarker>
  sessionId: string
  formatPathForDisplay?: (path: string) => string
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

export const MessageFileChangeSummary = memo(
  ({
    message,
    runMarker,
    sessionId,
    formatPathForDisplay,
    onOpenEntry,
    onReviewEntries,
  }: MessageFileChangeSummaryProps): Nullable<React.ReactElement> => {
    const { t } = useI18n()
    const summary = useMessageFileChangeSummaryViewModel({ message, runMarker, sessionId })
    const mixedPathSuffix = t('chat.fileChangeSummaryMixedPathSuffix')
    // AI 之外也改过的文件在路径后面注明：它的差异里混着两边的改动，回溯这一轮时不回退它。
    const formatEntryPath = useMemo(() => {
      const mixedPaths = new Set(
        summary.entries.filter((entry) => entry.mixed).map((entry) => entry.path)
      )
      if (mixedPaths.size === 0) return formatPathForDisplay
      return (path: string): string => {
        const displayPath = formatPathForDisplay ? formatPathForDisplay(path) : path
        return mixedPaths.has(path) ? `${displayPath}${mixedPathSuffix}` : displayPath
      }
    }, [formatPathForDisplay, mixedPathSuffix, summary.entries])

    if (!summary.hasDescriptors) return null

    if (summary.isLoadingInitial) return (
        <div className={styles.root}>
          <div className={styles.feedback}>
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
            <Text>{t('chat.fileChangeSummaryLoading')}</Text>
          </div>
        </div>
      )

    if (isEmpty(summary.model.entries)) return summary.isUnavailable ? (
        <div className={styles.root}>
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        </div>
      ) : null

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
          <div className={styles.headerActions}>
            <Button
              variant="ghost"
              size="sm"
              hoverBackground={false}
              className={styles.toggleAllButton}
              disabled={summary.isTogglingChanges || isEmpty(summary.model.changeIds)}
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
            {!!onReviewEntries && (
              <Button
                variant="ghost"
                size="sm"
                hoverBackground={false}
                className={styles.reviewButton}
                disabled={isEmpty(summary.entries)}
                onClick={() => {
                  void onReviewEntries(summary.entries)
                }}
              >
                <MagnifyingGlassIcon size={15} />
                {t('chat.fileChangeSummaryReview')}
              </Button>
            )}
          </div>
        </div>
        <FileChangeSummaryList
          entries={summary.entries}
          expandedKeys={summary.expandedKeys}
          formatPathForDisplay={formatEntryPath}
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
