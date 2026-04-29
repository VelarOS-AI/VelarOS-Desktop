import React from 'react'
import { GitBranchIcon, GitCommitIcon } from '@phosphor-icons/react'
import type { SystemWorkspaceGitSummary } from '@shared/types'
import { BubbleTooltip, Button } from '@/components/ui'
import { useWorkspaceGitSummary } from '@/hooks/workspace/useWorkspaceGitSummary'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/TopBar.module.css'

interface WorkspaceGitCommitControlProps {
  sessionId: string
  refreshKey?: number | string
  disabled?: boolean
  onCommit: () => void
}

const cx = StyleUtils.bindCx(styles)

function formatChangeStats(summary: SystemWorkspaceGitSummary): string {
  return `+${summary.lineStats.additions} -${summary.lineStats.deletions}`
}

export function WorkspaceGitCommitControl({
  sessionId,
  refreshKey,
  disabled = false,
  onCommit,
}: WorkspaceGitCommitControlProps): React.ReactElement | null {
  const { t } = useI18n()
  const { summary } = useWorkspaceGitSummary(sessionId, {
    refreshKey,
  })
  const status = summary?.status ?? null

  if (!summary?.repository || !status) {
    return null
  }

  const isDirty = !status.isClean
  const isDisabled = disabled || !isDirty
  const changeStats = formatChangeStats(summary)
  const branch = status.branch ?? t('common.unknown')
  const tooltip = isDirty
    ? t('topBar.gitDirtyTooltip', {
        branch,
        stats: changeStats,
        files: status.changedFiles,
      })
    : t('topBar.gitCleanTooltip', { branch })

  return (
    <div className={styles.gitControl}>
      <BubbleTooltip content={tooltip} ariaLabel={tooltip} side="bottom" align="end">
        <span className={cx('gitSummary', isDirty ? 'gitSummaryDirty' : 'gitSummaryClean')}>
          <GitBranchIcon size={13} weight="bold" />
          <span className={styles.gitBranch}>{branch}</span>
          <span className={styles.gitStats}>{isDirty ? changeStats : t('topBar.gitClean')}</span>
        </span>
      </BubbleTooltip>

      <BubbleTooltip content={tooltip} ariaLabel={tooltip} side="bottom" align="end">
        <span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={styles.gitCommitButton}
            disabled={isDisabled}
            onClick={onCommit}
          >
            <GitCommitIcon size={14} weight="bold" />
            {t('topBar.gitCommit')}
          </Button>
        </span>
      </BubbleTooltip>
    </div>
  )
}
