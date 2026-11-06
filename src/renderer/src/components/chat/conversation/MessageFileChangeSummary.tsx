import { memo, type ReactElement } from 'react'
import { MagnifyingGlassIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { FileChangeSummaryList, type FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isEmpty, isPresent, optionalWhen } from '@velaros-ai/velaros/core'

import { useMessageFileChangeSummaryViewModel } from '@/hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { conversationMessageRunChanges } from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/components/chat/conversation/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

/**
 * 回答末尾的本轮更改：新记录只展示本会话受控写入，审核展开已保存的逐次差异，不读当前磁盘倒推。
 * 点开文件仍在项目舞台打开当前内容；旧快照记录保留原审核方式。没有事务流水卡片、撤销或恢复入口。
 */
export const MessageFileChangeSummary = memo(
  ({
    message,
    sessionId,
    onOpenEntry,
    onReviewEntries,
  }: MessageFileChangeSummaryProps): Nullable<ReactElement> => {
    const { t } = useI18n()
    const changes = conversationMessageRunChanges(message)
    const summary = useMessageFileChangeSummaryViewModel({ changes, sessionId, onReviewEntries })

    if (!changes) return null

    if (changes.error && isEmpty(summary.entries))
      return (
        <div className={styles.root}>
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        </div>
      )

    if (isEmpty(summary.entries)) return null

    return (
      <div className={styles.root}>
        {changes.error && (
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        )}
        <div className={styles.header}>
          <div className={styles.headerSummary}>
            <Text>{t('chat.fileChangeSummaryFilesChanged', { count: summary.fileCount })}</Text>
            <Text className={styles.added}>+{summary.statsOmitted ? '?' : summary.totalAdded}</Text>
            <Text className={styles.removed}>
              -{summary.statsOmitted ? '?' : summary.totalRemoved}
            </Text>
          </div>
          {(!!onReviewEntries || changes.source === 'controlled') && (
            <Button
              variant="ghost"
              size="sm"
              hoverBackground={false}
              className={styles.reviewButton}
              disabled={summary.isReviewing}
              onClick={() => {
                void summary.reviewEntries()
              }}
            >
              {summary.isReviewing ? (
                <SpinnerGapIcon size={15} className={styles.spinIcon} />
              ) : (
                <MagnifyingGlassIcon size={15} />
              )}
              {t('chat.fileChangeSummaryReview')}
            </Button>
          )}
        </div>
        <FileChangeSummaryList
          entries={summary.entries}
          expandedKeys={summary.expandedKeys}
          onToggleEntry={summary.toggleEntryExpanded}
          onOpenEntry={optionalWhen(isPresent(onOpenEntry), (entry: FileChangeSummaryListEntry) => {
            void onOpenEntry?.(entry)
          })}
        />
        {summary.omittedFiles > 0 && (
          <div className={styles.feedback}>
            {t('chat.fileChangeSummaryMoreFiles', { count: summary.omittedFiles })}
          </div>
        )}
      </div>
    )
  }
)

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
