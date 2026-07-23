import { type ReactElement, useMemo, useRef } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import { isEmpty, isFalse } from '@velaros/core'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import type {
  WorkbenchAiChangeArchiveApplyMode,
  WorkbenchAiChangeArchiveSnapshot,
} from '@velaros/workbench/hooks/useWorkbenchAiChangeArchive'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import type { WorkbenchAiChangeArchiveEntry } from '@velaros/workbench/models/chat/workbenchAiChangeArchive'
import {
  buildWorkbenchContentDiffRows,
  buildWorkbenchUnifiedDiffRows,
} from '@velaros/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchThemeId } from '@velaros/workbench/models/settings/workbenchPreferences'

import {
  WorkbenchUnifiedDiffRows,
  type WorkbenchUnifiedDiffRowsHandle,
} from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchAiChangeDiffPanelProps {
  entry: WorkbenchAiChangeArchiveEntry
  snapshot: Nullable<WorkbenchAiChangeArchiveSnapshot>
  snapshotError: Nullable<string>
  nextApplyMode: WorkbenchAiChangeArchiveApplyMode
  pendingApply: boolean
  workbenchTheme: WorkbenchThemeId
  onApply: () => void
}

export function WorkbenchAiChangeDiffPanel({
  entry,
  snapshot,
  snapshotError,
  nextApplyMode,
  pendingApply,
  workbenchTheme,
  onApply,
}: WorkbenchAiChangeDiffPanelProps): ReactElement {
  const { t } = useWorkbenchI18n()
  const diffViewRef = useRef<WorkbenchUnifiedDiffRowsHandle>(null)
  const rows = useMemo(() => {
    if (snapshot)
      return buildWorkbenchContentDiffRows(
        entry.path,
        snapshot.beforeContent,
        snapshot.afterContent,
        { fullFile: true }
      )
    return entry.workspaceDiff
      ? buildWorkbenchUnifiedDiffRows(entry.workspaceDiff.patch, 100_000)
      : []
  }, [entry.path, entry.workspaceDiff, snapshot])
  const changedLineCount = rows.filter(
    (row) => row.kind === 'addition' || row.kind === 'deletion'
  ).length
  const canApply =
    !isEmpty(entry.snapshotRefs) &&
    entry.snapshotRefs.every((ref) => !isFalse(ref.preview?.revertAvailable))
  const snapshotPending = !snapshot && !snapshotError && !isEmpty(entry.snapshotRefs)

  return (
    <section className={styles.diffViewerPanel}>
      <div className={styles.diffViewerToolbar}>
        <div className={styles.diffViewerFile}>
          <FileTypeIcon fileName={entry.path} size={14} />
          <Text truncate>{t('workbench.aiChangesArchiveDiff')}</Text>
          <strong title={entry.path}>{entry.path}</strong>
        </div>
        <div className={styles.aiChangesDiffToolbarActions}>
          <div className={styles.diffViewerNav}>
            <IconButton
              variant="ghost"
              size="icon-sm"
              disabled={!changedLineCount}
              label={t('workbench.gitDiffPrevious')}
              title={t('workbench.gitDiffPrevious')}
              onClick={() => diffViewRef.current?.goToChange(-1)}
            >
              <ArrowLeftIcon size={14} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              disabled={!changedLineCount}
              label={t('workbench.gitDiffNext')}
              title={t('workbench.gitDiffNext')}
              onClick={() => diffViewRef.current?.goToChange(1)}
            >
              <ArrowRightIcon size={14} />
            </IconButton>
          </div>
          <Button variant="ghost" size="sm" disabled={!canApply || pendingApply} onClick={onApply}>
            {pendingApply ? (
              <SpinnerGapIcon size={14} className={styles.spinIcon} />
            ) : nextApplyMode === 'before' ? (
              <ArrowCounterClockwiseIcon size={14} />
            ) : (
              <ArrowClockwiseIcon size={14} />
            )}
            {t(
              nextApplyMode === 'before'
                ? 'workbench.aiChangesRollback'
                : 'workbench.aiChangesRestore'
            )}
          </Button>
        </div>
      </div>
      <div className={styles.diffEditorScroll}>
        {isEmpty(rows) && !snapshotPending ? (
          <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
            {snapshotError || t('workbench.aiChangesSnapshotUnavailable')}
          </Paragraph>
        ) : isEmpty(rows) ? null : (
          <>
            {!!snapshotError && (
              <div className={styles.aiChangesDiffFallbackNotice}>{snapshotError}</div>
            )}
            <WorkbenchUnifiedDiffRows
              ref={diffViewRef}
              rows={rows}
              path={entry.path}
              workbenchTheme={workbenchTheme}
              ariaLabel={t('workbench.aiChangesArchiveDiff')}
            />
          </>
        )}
      </div>
    </section>
  )
}
