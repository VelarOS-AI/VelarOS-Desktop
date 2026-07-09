import { type ReactElement, useRef } from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { useBlockWheelScroll } from '@hooks/ui/useBlockWheelScroll'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import { useWorkbenchFileGitHistory } from '@/features/workbench/hooks/useWorkbenchFileGitHistory'
import { formatWorkbenchGitCommitDate } from '@/features/workbench/models/git/changesPanel.model'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface FileGitHistoryPanelProps {
  sessionId: Nullable<string>
  projectRoot: string
  path: string
  onClose: () => void
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

export function FileGitHistoryPanel({
  sessionId,
  projectRoot,
  path,
  onClose,
}: FileGitHistoryPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const history = useWorkbenchFileGitHistory({ sessionId, projectRoot, path, enabled: true })

  useDismissOnWindowInteract({
    enabled: true,
    onDismiss: onClose,
    ignoreMouseDown: (event) =>
      event.target instanceof Node && !!panelRef.current?.contains(event.target),
  })
  useBlockWheelScroll(panelRef, true)

  return (
    <div className={styles.editorGitHistoryOverlay}>
      <div ref={panelRef} className={styles.editorGitHistoryPanel} role="dialog">
        <header className={styles.editorGitHistoryHeader}>
          <Text truncate className={styles.editorGitHistoryTitle}>
            {t('workbench.gitFileHistoryTitle', { file: fileNameFromPath(path) })}
          </Text>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workbench.gitFileHistoryClose')}
            title={t('workbench.gitFileHistoryClose')}
            onClick={onClose}
          >
            <XIcon size={14} />
          </IconButton>
        </header>
        <div className={styles.editorGitHistoryBody}>
          <ScrollArea className={styles.editorGitHistoryList}>
            {history.isLoadingLog ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.gitLogLoading')}
              </Paragraph>
            ) : history.logError ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {history.logError}
              </Paragraph>
            ) : !history.commits.length ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.gitLogEmpty')}
              </Paragraph>
            ) : (
              <div className={styles.gitCommitList}>
                {history.commits.map((commit) => (
                  <Button
                    key={commit.sha}
                    variant="ghost"
                    size="block"
                    className={styles.gitCommitRow}
                    data-active={history.selectedSha === commit.sha}
                    onClick={() => history.selectCommit(commit.sha)}
                  >
                    <span className={styles.gitCommitGraphDot} />
                    <Text truncate className={styles.gitCommitSubject}>
                      {commit.subject}
                    </Text>
                    <Text truncate className={styles.gitCommitAuthor}>
                      {commit.authorName}
                    </Text>
                    <Text truncate className={styles.gitCommitDate}>
                      {formatWorkbenchGitCommitDate(locale, commit)}
                    </Text>
                  </Button>
                ))}
              </div>
            )}
          </ScrollArea>
          <ScrollArea className={styles.editorGitHistoryDiff}>
            {!history.selectedSha ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.gitCommitSelect')}
              </Paragraph>
            ) : history.isLoadingDiff ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.gitDiffLoading')}
              </Paragraph>
            ) : history.diffError ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {history.diffError}
              </Paragraph>
            ) : !history.diffRows.length ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.gitDiffEmpty')}
              </Paragraph>
            ) : (
              <div className={styles.gitDiffLines}>
                <WorkbenchUnifiedDiffRows rows={history.diffRows} />
                {!!history.diffTruncated && (
                  <Paragraph spacing="none" tone="muted" className={styles.gitDiffTruncated}>
                    {t('workbench.gitDiffTruncated')}
                  </Paragraph>
                )}
              </div>
            )}
          </ScrollArea>
        </div>
      </div>
    </div>
  )
}
