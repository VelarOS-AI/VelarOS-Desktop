import { type KeyboardEvent, type MouseEvent, type ReactElement } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CaretRightIcon,
  GitDiffIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import { isEmpty, isFalse } from '@velaros/core'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import type { WorkbenchAiChangeArchiveState } from '@velaros/workbench/hooks/useWorkbenchAiChangeArchive'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import {
  listWorkbenchAiChangeArchiveRounds,
  type WorkbenchAiChangeArchiveEntry,
} from '@velaros/workbench/models/chat/workbenchAiChangeArchive'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchAiChangesPanelProps {
  state: WorkbenchAiChangeArchiveState
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((part) => !!part) ?? path
}

function directoryFromPath(path: string): string {
  const parts = path.split('/')
  parts.pop()
  return parts.join('/') || '.'
}

function statusCode(entry: WorkbenchAiChangeArchiveEntry): string {
  switch (entry.status) {
    case 'added':
      return 'A'
    case 'deleted':
      return 'D'
    case 'modified':
      return 'M'
  }
}

function canApplySnapshotEntry(entry: WorkbenchAiChangeArchiveEntry): boolean {
  return (
    !isEmpty(entry.snapshotRefs) &&
    entry.snapshotRefs.every((ref) => !isFalse(ref.preview?.revertAvailable))
  )
}

function stopAndRun(event: MouseEvent, action: () => void): void {
  event.stopPropagation()
  action()
}

function selectFileFromKeyboard(event: KeyboardEvent<HTMLDivElement>, action: () => void): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  action()
}

export function WorkbenchAiChangesPanel({ state }: WorkbenchAiChangesPanelProps): ReactElement {
  const { locale, t } = useWorkbenchI18n()
  const dateFormatter = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const rounds = listWorkbenchAiChangeArchiveRounds(state.archive)

  return (
    <section className={styles.aiChangesToolPanel}>
      <header className={styles.aiChangesPanelHeader}>
        <div className={styles.aiChangesPanelTitleRow}>
          <span className={styles.aiChangesPanelTitle}>
            <GitDiffIcon size={14} weight="duotone" />
            {t('workbench.aiChangesToolWindow')}
          </span>
          {!!state.archive.fileCount && (
            <span className={styles.commitPanelCountBadge}>{state.archive.fileCount}</span>
          )}
        </div>
      </header>

      <ScrollArea className={styles.aiChangesScroll}>
        {state.historyLoading && isEmpty(rounds) ? (
          <div className={styles.aiChangesEmptyState}>
            <SpinnerGapIcon size={15} className={styles.spinIcon} />
            {t('workbench.aiChangesHistoryLoading')}
          </div>
        ) : isEmpty(rounds) ? (
          <div className={styles.aiChangesEmptyState}>{t('workbench.aiChangesEmpty')}</div>
        ) : (
          <div className={styles.aiChangesRoundList}>
            {rounds.map(({ id, number, round }) => {
              const roundOpen = state.expandedRoundIds.has(id)
              return (
                <section key={id} className={styles.aiChangesRound}>
                  <button
                    type="button"
                    className={styles.aiChangesRoundButton}
                    aria-expanded={roundOpen}
                    title={round.prompt}
                    onClick={() => state.toggleRound(id)}
                  >
                    <CaretRightIcon
                      size={12}
                      weight="bold"
                      data-open={roundOpen}
                      className={styles.aiChangesDisclosureIcon}
                    />
                    <span className={styles.aiChangesRoundTitle}>
                      {t('workbench.aiChangesRound', { number })}
                    </span>
                    <span className={styles.aiChangesRoundTime}>
                      {dateFormatter.format(round.timestamp)}
                    </span>
                    <span className={styles.aiChangesRoundCount}>{round.entries.length}</span>
                  </button>

                  {roundOpen && (
                    <div className={styles.aiChangesFileList}>
                      {round.entries.map((entry) => {
                        const selected = state.selectedEntry?.id === entry.id
                        const canApply = canApplySnapshotEntry(entry)
                        const nextMode = state.getNextApplyMode(entry)
                        const entryPending = state.pendingApply?.entryId === entry.id
                        const actionLabel = t(
                          nextMode === 'before'
                            ? 'workbench.aiChangesRollback'
                            : 'workbench.aiChangesRestore'
                        )
                        return (
                          <div
                            key={entry.id}
                            className={styles.aiChangesFileRow}
                            data-active={selected}
                            data-change-status={entry.status}
                            role="button"
                            tabIndex={0}
                            title={entry.path}
                            onClick={() => state.selectEntry(entry)}
                            onKeyDown={(event) =>
                              selectFileFromKeyboard(event, () => state.selectEntry(entry))
                            }
                          >
                            <span className={styles.aiChangesFileStatus}>{statusCode(entry)}</span>
                            <FileTypeIcon fileName={entry.path} size={14} />
                            <span className={styles.aiChangesFileCopy}>
                              <span className={styles.aiChangesFileName}>
                                {fileNameFromPath(entry.path)}
                              </span>
                              <span className={styles.aiChangesFilePath}>
                                {directoryFromPath(entry.path)}
                              </span>
                            </span>
                            <span className={styles.aiChangesFileActions}>
                              <IconButton
                                variant="ghost"
                                size="icon-sm"
                                className={styles.aiChangesFileAction}
                                label={actionLabel}
                                title={actionLabel}
                                disabled={!canApply || !!state.pendingApply}
                                onClick={(event) =>
                                  stopAndRun(event, () => void state.applyNext(entry))
                                }
                              >
                                {entryPending ? (
                                  <SpinnerGapIcon size={13} className={styles.spinIcon} />
                                ) : nextMode === 'before' ? (
                                  <ArrowCounterClockwiseIcon size={13} />
                                ) : (
                                  <ArrowClockwiseIcon size={13} />
                                )}
                              </IconButton>
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </ScrollArea>
    </section>
  )
}
