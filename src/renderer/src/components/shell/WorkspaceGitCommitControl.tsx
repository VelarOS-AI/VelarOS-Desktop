import React, { useState } from 'react'
import { GitBranchIcon, GitCommitIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SystemWorkspaceGitSummary } from '@shared/types'
import { BubbleTooltip, Button } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useWorkspaceGitSummary } from '@/hooks/workspace/useWorkspaceGitSummary'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/TopBar.module.css'

interface WorkspaceGitCommitControlProps {
  sessionId: string
  refreshKey?: number | string
  disabled?: boolean
}

const cx = StyleUtils.bindCx(styles)

function renderChangeStats(summary: SystemWorkspaceGitSummary): React.ReactElement {
  return (
    <span className={styles.gitStats}>
      <span className={styles.gitStatsAdded}>+{summary.lineStats.additions}</span>
      <span className={styles.gitStatsRemoved}>-{summary.lineStats.deletions}</span>
    </span>
  )
}

export function WorkspaceGitCommitControl({
  sessionId,
  refreshKey,
  disabled = false,
}: WorkspaceGitCommitControlProps): React.ReactElement | null {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const [isCommitting, setIsCommitting] = useState(false)
  const { summary, refresh } = useWorkspaceGitSummary(sessionId, {
    refreshKey,
  })
  const status = summary?.status ?? null

  if (!summary?.repository || !status) {
    return null
  }

  const isDirty = !status.isClean
  const isDisabled = disabled || !isDirty || isCommitting
  const branch = status.branch ?? t('common.unknown')
  const tooltip = isCommitting
    ? t('topBar.gitCommitPendingTooltip', { branch })
    : isDirty
      ? t('topBar.gitDirtyTooltip', { files: status.changedFiles })
      : t('topBar.gitCleanTooltip', { branch })

  const handleCommit = async (): Promise<void> => {
    if (isDisabled) {
      return
    }

    setIsCommitting(true)
    try {
      const result = Result.unwrap(await window.api.commitWorkspaceGitChanges(sessionId, locale))
      await refresh()
      message.success({
        title: t('topBar.gitCommitSuccessTitle'),
        description: t('topBar.gitCommitSuccessDescription', {
          sha: result.commit.commitSha.slice(0, 7),
          files: result.commit.changedFiles,
        }),
        duration: 3500,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('topBar.gitCommitErrorTitle'),
        description: appError.message.trim() || t('topBar.gitCommitErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await refresh()
    } finally {
      setIsCommitting(false)
    }
  }

  return (
    <BubbleTooltip
      content={tooltip}
      ariaLabel={tooltip}
      side="bottom"
      align="start"
      sideOffset={4}
      contentClassName={styles.gitTooltipBubble}
      arrowClassName={styles.gitTooltipArrow}
      arrowWidth={14}
      arrowHeight={10}
    >
      <div
        className={cx(
          'gitControl',
          isDirty ? 'gitControlDirty' : 'gitControlClean',
          isCommitting && 'gitControlCommitting'
        )}
      >
        <span className={styles.gitSummary}>
          <GitBranchIcon size={13} weight="bold" />
          <span className={styles.gitBranch}>{branch}</span>
          {isDirty ? (
            renderChangeStats(summary)
          ) : (
            <span className={styles.gitStats}>{t('topBar.gitClean')}</span>
          )}
        </span>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={styles.gitCommitButton}
          disabled={isDisabled}
          onClick={() => {
            void handleCommit()
          }}
        >
          {isCommitting ? (
            <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
          ) : (
            <GitCommitIcon size={14} weight="bold" />
          )}
          {isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
        </Button>
      </div>
    </BubbleTooltip>
  )
}
