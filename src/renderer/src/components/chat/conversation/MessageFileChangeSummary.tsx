import { memo, type ReactElement, useId, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'

import { FileChangeSummaryList, type FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { isEmpty, isPresent, optionalWhen } from '@velaros-ai/velaros/core'

import type { ProjectRunChanges } from '@shared/conversation/ConversationRunChanges'
import { useMessageFileChangeSummaryViewModel } from '@/hooks/chat/messages/useMessageFileChangeSummaryViewModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { conversationMessageRunChanges } from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/components/chat/conversation/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  onOpenEntry?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

/**
 * 按项目展示本轮提交的文件及补丁。
 */
export const MessageFileChangeSummary = memo(
  ({
    message,
    onOpenEntry,
    onReviewEntries,
  }: MessageFileChangeSummaryProps): Nullable<ReactElement> => {
    const changes = conversationMessageRunChanges(message)
    if (!changes || isEmpty(changes.projects)) return null
    return (
      <div className={styles.root}>
        {changes.projects.map((project) => (
          <ProjectFileChangeSummary
            key={project.root}
            project={project}
            onOpenEntry={onOpenEntry}
            onReviewEntries={onReviewEntries}
          />
        ))}
      </div>
    )
  }
)

function ProjectFileChangeSummary({
  project,
  onOpenEntry,
  onReviewEntries,
}: { project: ProjectRunChanges } & Pick<
  MessageFileChangeSummaryProps,
  'onOpenEntry' | 'onReviewEntries'
>): ReactElement {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const bodyId = useId()
  const titleId = `${bodyId}-project`
  const projectName = project.root.split(/[\\/]/u).filter(Boolean).at(-1) ?? project.root
  const summary = useMessageFileChangeSummaryViewModel(project)
  const openEntry = optionalWhen(isPresent(onOpenEntry), (entry: FileChangeSummaryListEntry) => {
    void onOpenEntry?.(entry)
  })
  const toggleExpanded = (): void => setExpanded((current) => !current)

  return (
    <div className={styles.project} role="group" aria-labelledby={titleId}>
      <div className={styles.header}>
        <div
          className={styles.headerSummary}
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={toggleExpanded}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            toggleExpanded()
          }}
        >
          <span id={titleId} className={styles.projectTitle} title={project.root}>
            {projectName}
          </span>
          <Text className={styles.fileCount}>
            {t('chat.fileChangeSummaryCommitted', { count: summary.fileCount })}
          </Text>
          <Text className={styles.added}>+{summary.statsOmitted ? '?' : summary.totalAdded}</Text>
          <Text className={styles.removed}>
            -{summary.statsOmitted ? '?' : summary.totalRemoved}
          </Text>
        </div>

        <div className={styles.headerActions}>
          {onReviewEntries && !isEmpty(summary.entries) && (
            <Button
              variant="ghost"
              size="sm"
              hoverBackground={false}
              className={styles.reviewButton}
              onClick={() => void onReviewEntries(summary.entries)}
            >
              <MagnifyingGlassIcon size={15} aria-hidden="true" />
              {t('chat.fileChangeSummaryReview')}
            </Button>
          )}
          <IconButton
            variant="ghost"
            size="icon-sm"
            hoverBackground={false}
            className={styles.expandButton}
            label={t(
              expanded
                ? 'chat.fileChangeSummaryCollapseProject'
                : 'chat.fileChangeSummaryExpandProject',
              { project: projectName }
            )}
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={toggleExpanded}
          >
            <CaretRightIcon size={15} aria-hidden="true" className={styles.chevron} />
          </IconButton>
        </div>
      </div>
      <div id={bodyId} hidden={!expanded}>
        {expanded && (
          <>
            {project.error && (
              <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
            )}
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
          </>
        )}
      </div>
    </div>
  )
}

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
