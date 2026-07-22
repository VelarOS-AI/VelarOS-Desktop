import { type ReactElement } from 'react'
import { CrosshairIcon } from '@phosphor-icons/react'

import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { getFilePresentationVariant } from '@velaros/ui/utils/filePresentation'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import type { WorkbenchEmbeddedSessionChangeItem } from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchEmbeddedSessionChangesPanelProps {
  entries: WorkbenchEmbeddedSessionChangeItem[]
  selectedFilePath: Nullable<string>
  onOpenFile: (path: string) => Promise<void> | void
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

function buildLineStatsLabel(entry: WorkbenchEmbeddedSessionChangeItem): string {
  const parts: string[] = []
  if (entry.added > 0) parts.push(`+${entry.added}`)
  if (entry.removed > 0) parts.push(`-${entry.removed}`)

  return parts.join(' ') || ' '
}

export function WorkbenchEmbeddedSessionChangesPanel({
  entries,
  onOpenFile,
  selectedFilePath,
}: WorkbenchEmbeddedSessionChangesPanelProps): ReactElement {
  const { t } = useWorkbenchI18n()

  return (
    <section className={styles.commitToolPanel}>
      <div className={styles.panelHeader}>
        <div className={styles.panelTitleGroup}>
          <div className={styles.commitPanelTitleRow}>
            <span className={styles.panelTitle}>{t('workbench.sessionChangesToolWindow')}</span>
            {(entries.length > 0) && (
              <span
                className={styles.commitPanelCountBadge}
                title={t('workbench.sessionChangesFileCount', { count: entries.length })}
              >
                {entries.length}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className={styles.commitListPane} tabIndex={0}>
        <ScrollArea className={styles.commitChangeScroll}>
          <div className={styles.commitChangeContent}>
            {entries.length === 0 ? (
              <p className={styles.gitCleanState}>{t('workbench.sessionChangesEmpty')}</p>
            ) : (
              <div className={styles.commitFileList}>
                {entries.map((entry) => {
                  const fileName = fileNameFromPath(entry.path)
                  const fileKind = getFilePresentationVariant({ fileName })
                  const statusCode = entry.created ? 'A' : 'M'
                  const lineStats = buildLineStatsLabel(entry)

                  return (
                    <div
                      key={entry.key}
                      className={styles.commitFileRow}
                      data-git-tone={entry.created ? 'added' : 'modified'}
                      data-active={selectedFilePath === entry.path}
                      title={entry.path}
                    >
                      <span className={styles.commitFileStatus}>{statusCode}</span>
                      <button
                        type="button"
                        className={styles.commitFileMain}
                        onClick={() => void onOpenFile(entry.path)}
                      >
                        <span className={styles.commitFileIcon} data-kind={fileKind}>
                          <FileTypeIcon fileName={fileName} size={14} />
                        </span>
                        <span className={styles.commitFileName}>{fileName}</span>
                        <span className={styles.commitFilePath}>{entry.path}</span>
                      </button>
                      <span className={styles.commitFileStatus}>{lineStats}</span>
                      <button
                        type="button"
                        className={styles.commitFileLocateButton}
                        title={t('workbench.openChangedFile')}
                        aria-label={t('workbench.openChangedFile')}
                        onClick={() => void onOpenFile(entry.path)}
                      >
                        <CrosshairIcon size={12} />
                      </button>
                      <span aria-hidden="true" />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </ScrollArea>
      </div>
    </section>
  )
}
