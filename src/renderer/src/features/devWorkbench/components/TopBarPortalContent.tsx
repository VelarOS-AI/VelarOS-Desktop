import {
  DownloadSimpleIcon,
  GitBranchIcon,
  ListBulletsIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { type SystemWorkspaceGitSummary } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorktreeGitChipProps {
  rootPath: string
  summary: Nullable<SystemWorkspaceGitSummary>
}

export interface TopBarPortalContentProps {
  worktreeGit: Nullable<WorktreeGitChipProps>
  runLedgerOpen: boolean
  runLedgerEventCount: number
  onToggleRunLedger: () => void
  showExecutionDvdImport?: boolean
  showExecutionDvdExport?: boolean
  onImportExecutionDvd?: () => void
  onExportExecutionDvd?: () => void
}

/** 通过 `createPortal` 注入到 `DEV_WORKBENCH_TOPBAR_CONTROLS_ID` 的右侧控件区。 */
export function TopBarPortalContent({
  worktreeGit,
  runLedgerOpen,
  runLedgerEventCount,
  onToggleRunLedger,
  showExecutionDvdImport = false,
  showExecutionDvdExport = false,
  onImportExecutionDvd,
  onExportExecutionDvd,
}: TopBarPortalContentProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()

  const worktreeGitStats = worktreeGit ? (
    worktreeGit.summary?.repository ? (
      <span
        className={cx('worktreeGitChip')}
        title={worktreeGit.rootPath}
        aria-label={t('devWorkbench.topBarWorktreeGitAria')}
      >
        <GitBranchIcon size={12} weight="bold" className={cx('worktreeGitChipIcon')} aria-hidden />
        <Text className={cx('worktreeGitAdded')}>+{worktreeGit.summary.lineStats.additions}</Text>
        <Text className={cx('worktreeGitRemoved')}>-{worktreeGit.summary.lineStats.deletions}</Text>
      </span>
    ) : (
      <Text className={cx('worktreeGitChipMuted')} title={worktreeGit.rootPath}>
        —
      </Text>
    )
  ) : null

  return (
    <Inline gap="sm" align="center" className={cx('topBarPortalRow')}>
      {worktreeGitStats}
      {showExecutionDvdImport && onImportExecutionDvd ? (
        <IconButton
          variant="outline"
          size="icon-sm"
          label={t('chat.executionDvdImport')}
          title={t('chat.executionDvdImport')}
          className="shadow-none"
          onClick={onImportExecutionDvd}
        >
          <UploadSimpleIcon size={14} />
        </IconButton>
      ) : null}
      {showExecutionDvdExport && onExportExecutionDvd ? (
        <IconButton
          variant="outline"
          size="icon-sm"
          label={t('chat.executionDvdExport')}
          title={t('chat.executionDvdExport')}
          className="shadow-none"
          onClick={onExportExecutionDvd}
        >
          <DownloadSimpleIcon size={14} />
        </IconButton>
      ) : null}
      <IconButton
        variant="outline"
        size="icon-sm"
        label={t('devWorkbench.runLedgerToggle')}
        title={
          runLedgerEventCount > 0
            ? `${t('devWorkbench.runLedgerToggle')} · ${runLedgerEventCount}`
            : t('devWorkbench.runLedgerToggle')
        }
        aria-pressed={runLedgerOpen}
        className={runLedgerOpen ? 'bg-muted/55 shadow-none' : 'shadow-none'}
        onClick={onToggleRunLedger}
      >
        <ListBulletsIcon size={14} />
      </IconButton>
    </Inline>
  )
}
