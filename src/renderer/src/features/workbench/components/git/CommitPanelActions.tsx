import { type ReactElement } from 'react'
import {
  ArrowUpRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  GearSixIcon,
  SparkleIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import type { SystemWorkspaceGitSummary } from '@velaros/core/types'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'
import type { CommitPanelPrimaryAction } from '@velaros/workbench/models/git/commitPanel.model'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface CommitPanelActionsProps {
  t: WorkbenchI18nContextValue['t']
  summary: Nullable<SystemWorkspaceGitSummary>
  status: SystemWorkspaceGitSummary['status']
  isCommitting: boolean
  commitAction: Nullable<CommitPanelPrimaryAction>
  isGeneratingCommitMessage: boolean
  hasUnsavedOpenTabs: boolean
  pendingFileAction: Nullable<string>
  rollbackTargetItemsLength: number
  rollbackChanges: () => void | Promise<void>
  commitChanges: () => void | Promise<void>
  pushChanges: () => void | Promise<void>
  generateCommitMessage: () => void | Promise<void>
}

export function CommitPanelActions({
  t,
  summary,
  status,
  isCommitting,
  commitAction,
  isGeneratingCommitMessage,
  hasUnsavedOpenTabs,
  pendingFileAction,
  rollbackTargetItemsLength,
  rollbackChanges,
  commitChanges,
  pushChanges,
  generateCommitMessage,
}: CommitPanelActionsProps): ReactElement {
  const rollbackLabel = t('workbench.gitRollback')
  const commitLabel = t('workbench.gitCommitAction')
  const pushLabel = t('workbench.gitUpload')
  const generateLabel = t('workbench.gitGenerateCommitMessage')

  return (
    <div className={styles.gitCommitFooter}>
      <div className={styles.commitFooterLeft}>
        <span className={styles.commitSettingsGlyph} aria-hidden="true">
          <GearSixIcon size={16} />
        </span>
        <BubbleTooltip
          content={generateLabel}
          ariaLabel={generateLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={generateLabel}
              disabled={isGeneratingCommitMessage || !status?.changedFiles}
              onClick={() => void generateCommitMessage()}
            >
              {isGeneratingCommitMessage ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <SparkleIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
      </div>
      <div className={styles.commitButtonRow}>
        <BubbleTooltip
          content={rollbackLabel}
          ariaLabel={rollbackLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={rollbackLabel}
              disabled={!rollbackTargetItemsLength || !!pendingFileAction || hasUnsavedOpenTabs}
              onClick={() => void rollbackChanges()}
            >
              {pendingFileAction === 'discard:selected' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <ClockCounterClockwiseIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
        <BubbleTooltip
          content={commitLabel}
          ariaLabel={commitLabel}
          delayDuration={80}
          sideOffset={6}
        >
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={commitLabel}
              disabled={isCommitting || !status?.changedFiles || hasUnsavedOpenTabs}
              onClick={() => void commitChanges()}
            >
              {commitAction === 'commit' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <CheckIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
        <BubbleTooltip content={pushLabel} ariaLabel={pushLabel} delayDuration={80} sideOffset={6}>
          <span className={styles.commitTooltipTrigger}>
            <button
              type="button"
              className={styles.commitIconButton}
              aria-label={pushLabel}
              disabled={isCommitting || hasUnsavedOpenTabs || !summary?.repository}
              onClick={() => void pushChanges()}
            >
              {commitAction === 'push' ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <ArrowUpRightIcon size={15} />
              )}
            </button>
          </span>
        </BubbleTooltip>
      </div>
    </div>
  )
}
