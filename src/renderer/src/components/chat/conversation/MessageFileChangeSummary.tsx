import { memo, type ReactElement } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'

import { FileChangeSummaryList, type FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isPresent, optionalWhen } from '@velaros-ai/velaros/core'

import type { ProjectRunChanges } from '@shared/conversation/ConversationRunChanges'
import { useMessageFileChangeSummaryViewModel } from '@/hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { conversationMessageRunChanges } from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/components/chat/conversation/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
}

/**
 * 按项目展示本轮提交的文件及补丁。
 */
export const MessageFileChangeSummary = memo(
  ({ message, onOpenEntry }: MessageFileChangeSummaryProps): Nullable<ReactElement> => {
    const changes = conversationMessageRunChanges(message)
    if (!changes) return null
    return (
      <>
        {changes.projects.map((project) => (
          <ProjectFileChangeSummary
            key={project.root}
            project={project}
            onOpenEntry={onOpenEntry}
          />
        ))}
      </>
    )
  }
)

function ProjectFileChangeSummary({
  project,
  onOpenEntry,
}: { project: ProjectRunChanges } & Pick<
  MessageFileChangeSummaryProps,
  'onOpenEntry'
>): ReactElement {
  const { t } = useI18n()
  const summary = useMessageFileChangeSummaryViewModel(project)
  const openEntry = optionalWhen(isPresent(onOpenEntry), (entry: FileChangeSummaryListEntry) => {
    void onOpenEntry?.(entry)
  })

  return (
    <div className={styles.root}>
      <div className={styles.projectTitle} title={project.root}>
        {project.root.split(/[\\/]/u).filter(Boolean).at(-1) ?? project.root}
      </div>
      {project.error && (
        <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
      )}
      <div className={styles.header}>
        <div className={styles.headerSummary}>
          <Text>{t('chat.fileChangeSummaryCommitted', { count: summary.fileCount })}</Text>
          <Text className={styles.added}>+{summary.statsOmitted ? '?' : summary.totalAdded}</Text>
          <Text className={styles.removed}>
            -{summary.statsOmitted ? '?' : summary.totalRemoved}
          </Text>
        </div>

        <Button
          variant="ghost"
          size="sm"
          hoverBackground={false}
          className={styles.reviewButton}
          onClick={summary.expandAll}
        >
          <MagnifyingGlassIcon size={15} />
          {t('chat.fileChangeSummaryReview')}
        </Button>
      </div>
      <FileChangeSummaryList
        entries={summary.entries}
        expandedKeys={summary.expandedKeys}
        onToggleEntry={summary.toggleEntryExpanded}
        onOpenEntry={openEntry}
      />
      {summary.omittedFiles > 0 && (
        <div className={styles.feedback}>
          {t('chat.fileChangeSummaryMoreFiles', { count: summary.omittedFiles })}
        </div>
      )}
    </div>
  )
}

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
