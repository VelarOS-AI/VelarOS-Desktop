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

import { MessageTransactionChanges } from './MessageTransactionChanges'

import styles from '@/styles/components/chat/conversation/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

/**
 * 回答末尾的「本轮改动」卡：项目会话里这一轮 AI 在磁盘上改了哪些文件、各增删多少行；展开看逐行差异，点开在项目
 * 舞台里打开文件，「审核」把改动逐个文件开成对比页签。数据是主进程在这一轮开跑前后比出来的工作区改动，记在运行
 * 消息上（见 `ConversationRunChanges`）。按用户裁决不带回推：没有撤销 / 恢复，也没有回溯。
 */
export const MessageFileChangeSummary = memo(
  (props: MessageFileChangeSummaryProps): ReactElement => (
    <>
      {!isEmpty(props.message.blocks) && <MessageTransactionChanges message={props.message} />}
      <WorkspaceFileChangeSummary {...props} />
    </>
  )
)

const WorkspaceFileChangeSummary = memo(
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

    if (changes.error)
      return (
        <div className={styles.root}>
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        </div>
      )

    if (isEmpty(summary.entries)) return null

    return (
      <div className={styles.root}>
        <div className={styles.header}>
          <div className={styles.headerSummary}>
            <Text>{t('chat.workspaceChangeSource')}</Text>
            <Text>{t('chat.fileChangeSummaryFilesChanged', { count: summary.fileCount })}</Text>
            <Text className={styles.added}>+{summary.totalAdded}</Text>
            <Text className={styles.removed}>-{summary.totalRemoved}</Text>
          </div>
          {!!onReviewEntries && (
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
