import { type ReactElement, useRef } from 'react'
import { ClockCounterClockwiseIcon, XIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { useBlockWheelScroll } from '@hooks/ui/useBlockWheelScroll'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import { useWorkbenchLocalHistory } from '@/features/workbench/hooks/useWorkbenchLocalHistory'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface FileLocalHistoryPanelProps {
  projectRoot: string
  path: string
  onRestore: (content: string) => void
  onClose: () => void
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

export function FileLocalHistoryPanel({
  projectRoot,
  path,
  onRestore,
  onClose,
}: FileLocalHistoryPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const history = useWorkbenchLocalHistory({ projectRoot, path, enabled: true })

  useDismissOnWindowInteract({
    enabled: true,
    onDismiss: onClose,
    ignoreMouseDown: (event) =>
      event.target instanceof Node && !!panelRef.current?.contains(event.target),
  })
  useBlockWheelScroll(panelRef, true)

  const canRestore = history.content !== null && !history.isLoadingContent

  return (
    <div className={styles.editorGitHistoryOverlay}>
      <div ref={panelRef} className={styles.editorGitHistoryPanel} role="dialog">
        <header className={styles.editorGitHistoryHeader}>
          <Text truncate className={styles.editorGitHistoryTitle}>
            {t('workbench.localHistoryTitle', { file: fileNameFromPath(path) })}
          </Text>
          <div className={styles.editorLocalHistoryActions}>
            <Button
              size="sm"
              variant="outline"
              disabled={!canRestore}
              onClick={() => {
                if (history.content !== null) onRestore(history.content)
              }}
            >
              <ClockCounterClockwiseIcon size={14} />
              <Text truncate>{t('workbench.localHistoryRestore')}</Text>
            </Button>
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={t('workbench.localHistoryClose')}
              title={t('workbench.localHistoryClose')}
              onClick={onClose}
            >
              <XIcon size={14} />
            </IconButton>
          </div>
        </header>
        <div className={styles.editorGitHistoryBody}>
          <ScrollArea className={styles.editorGitHistoryList}>
            {history.isLoadingList ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.localHistoryLoading')}
              </Paragraph>
            ) : history.listError ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {history.listError}
              </Paragraph>
            ) : !history.entries.length ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.localHistoryEmpty')}
              </Paragraph>
            ) : (
              <div className={styles.gitCommitList}>
                {history.entries.map((entry) => (
                  <Button
                    key={entry.id}
                    variant="ghost"
                    size="block"
                    className={styles.gitCommitRow}
                    data-active={history.selectedId === entry.id}
                    onClick={() => history.selectEntry(entry.id)}
                  >
                    <span className={styles.gitCommitGraphDot} />
                    <Text truncate className={styles.gitCommitSubject}>
                      {new Date(entry.savedAt).toLocaleString(locale)}
                    </Text>
                  </Button>
                ))}
              </div>
            )}
          </ScrollArea>
          <ScrollArea className={styles.editorGitHistoryDiff}>
            {!history.selectedId ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.localHistoryEmpty')}
              </Paragraph>
            ) : history.isLoadingContent ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {t('workbench.localHistoryLoading')}
              </Paragraph>
            ) : history.contentError ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {history.contentError}
              </Paragraph>
            ) : (
              <pre className={styles.editorLocalHistoryContent}>{history.content}</pre>
            )}
          </ScrollArea>
        </div>
      </div>
    </div>
  )
}
