import { type ReactElement } from 'react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  GitBranchIcon,
  GitCommitIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { AnchoredPopover, Button, IconButton } from '@velaros/ui-foundation'

import type {
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitSummary,
  WorkspaceGitBranch,
} from '@shared/types'
import { useWorkspaceGitSummaries } from '@hooks/workspace/useWorkspaceGitSummaries'
import { useI18n } from '@/i18n'

import { useGitCommitPanel } from './useGitCommitPanel'
import { WorkspaceGitBranchMenu } from './WorkspaceGitBranchMenu'
import { WorkspaceGitCreateBranchDialog } from './WorkspaceGitCreateBranchDialog'

import styles from '@/styles/components/shell/TopBar.module.css'

// ─── 类型 ───────────────────────────────────────────────────────────────────

export interface WorkspaceGitCommitControlProps {
  sessionId: string
  refreshKey?: number | string
  disabled?: boolean
  variant?: WorkspaceGitCommitControlVariant
  onRepositoryChanged?: () => Promise<void> | void
}

export type WorkspaceGitCommitControlVariant = 'split-actions' | 'branch-menu-actions'

export interface WorkspaceGitCommitControlPreviewProps {
  branch?: string
  additions?: number
  deletions?: number
  changedFiles?: number
  dirty?: boolean
  disabled?: boolean
  pendingAction?: LooseOptional<'commit' | 'switch' | 'update' | 'upload'>
  variant?: WorkspaceGitCommitControlVariant
}

// ─── 工具函数 ────────────────────────────────────────────────────────────────

const cx = StyleUtils.bindCx(styles)

function renderChangeStats(
  lineStats: Pick<SystemWorkspaceGitSummary['lineStats'], 'additions' | 'deletions'>
): ReactElement {
  return (
    <span className={styles.gitStats}>
      <span className={styles.gitStatsAdded}>+{lineStats.additions}</span>
      <span className={styles.gitStatsRemoved}>-{lineStats.deletions}</span>
    </span>
  )
}

// ─── 非活跃工作区 dirty pill ──────────────────────────────────────────────────

function WorkspaceGitDirtyPill({
  summary,
  onSwitch,
}: {
  summary: SystemWorkspaceGitSummary
  onSwitch: (rootPath: string) => void
}): Nullable<ReactElement> {
  const { t } = useI18n()
  if (!summary.repository || !summary.status || summary.status.isClean) return null
  const dirtyFiles = summary.status.changedFiles
  const rootName = summary.rootPath?.split('/').pop() ?? summary.rootPath ?? ''
  const tooltip = t('topBar.gitOtherWorkspaceDirty', { name: rootName, files: dirtyFiles })
  return (
    <Button
      variant="ghost"
      size="sm"
      className={styles.gitDirtyPill}
      title={tooltip}
      aria-label={tooltip}
      onClick={() => {
        if (summary.rootPath) onSwitch(summary.rootPath)
      }}
    >
      <GitBranchIcon size={11} weight="bold" className={styles.gitDirtyPillIcon} />
      <span className={styles.gitDirtyPillName}>{rootName}</span>
      <span className={styles.gitDirtyPillBadge}>{dirtyFiles}</span>
    </Button>
  )
}

// ─── Storybook / Preview ─────────────────────────────────────────────────────

export function WorkspaceGitCommitControlPreview({
  branch = 'main',
  additions = 979,
  deletions = 457,
  changedFiles = 3,
  dirty,
  disabled = false,
  pendingAction = null,
  variant = 'split-actions',
}: WorkspaceGitCommitControlPreviewProps): ReactElement {
  const { t } = useI18n()
  const isDirty = dirty ?? (changedFiles > 0 || additions > 0 || deletions > 0)
  const isBusy = pendingAction != null
  const isCommitting = pendingAction === 'commit'
  const isSwitching = pendingAction === 'switch'
  const isGitRemoteActionPending = pendingAction === 'update' || pendingAction === 'upload'
  const isDisabled = disabled || !isDirty || isBusy
  const tooltip = isSwitching
    ? t('topBar.gitSwitchPendingTooltip', { branch })
    : isCommitting
      ? t('topBar.gitCommitPendingTooltip', { branch })
      : isDirty
        ? t('topBar.gitDirtyTooltip', { files: changedFiles })
        : t('topBar.gitCleanTooltip', { branch })

  return (
    <div
      className={cx(
        'gitControl',
        isDirty ? 'gitControlDirty' : 'gitControlClean',
        isBusy && 'gitControlCommitting'
      )}
      title={tooltip}
      aria-label={tooltip}
    >
      <span className={styles.gitBranchAnchor}>
        <Button
          variant="ghost"
          size="sm"
          className={styles.gitBranchButton}
          disabled={disabled || isBusy}
          aria-label={t('topBar.gitSwitchBranchTooltip')}
        >
          <span className={styles.gitSummary}>
            {isSwitching ? (
              <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
            ) : (
              <GitBranchIcon size={14} weight="bold" />
            )}
            <span className={styles.gitBranch}>{branch}</span>
            {isDirty && renderChangeStats({ additions, deletions })}
          </span>
          <CaretDownIcon size={13} className={styles.gitBranchCaret} aria-hidden />
        </Button>
      </span>

      {variant === 'split-actions' ? (
        <span className={styles.gitActionMenuAnchor}>
          <span className={styles.gitActionSplitButton}>
            <Button
              variant="ghost"
              size="sm"
              className={styles.gitCommitButton}
              disabled={isDisabled}
            >
              {isCommitting ? (
                <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
              ) : (
                <GitCommitIcon size={15} weight="bold" />
              )}
              {isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
            </Button>
            <IconButton
              size="icon-sm"
              className={styles.gitActionMenuButton}
              disabled={disabled || isBusy}
              label={t('topBar.gitMoreActions')}
            >
              {isGitRemoteActionPending ? (
                <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
              ) : (
                <CaretDownIcon size={13} />
              )}
            </IconButton>
          </span>
        </span>
      ) : null}
    </div>
  )
}

// ─── 主组件 ───────────────────────────────────────────────────────────────────

export function WorkspaceGitCommitControl({
  sessionId,
  refreshKey,
  disabled = false,
  variant = 'split-actions',
  onRepositoryChanged,
}: WorkspaceGitCommitControlProps): Nullable<ReactElement> {
  const { t } = useI18n()

  // 单次 IPC：activeSummary 从批量结果中派生，无需第二路请求
  const {
    summaries,
    activeSummary: summary,
    refresh,
  } = useWorkspaceGitSummaries(sessionId, {
    refreshKey,
  })

  const panel = useGitCommitPanel(sessionId, refresh, onRepositoryChanged)

  const status = (isPresent(summary?.status) ? summary?.status : null)

  // 非活跃工作区中有未提交改动的摘要（排除当前 active root）
  const otherDirtySummaries = summaries.filter(
    (s) => s.repository && s.status && !s.status.isClean && s.rootPath !== summary?.rootPath
  )

  // active root 没有 git 时，仅渲染其他工作区 pill
  if (!summary?.repository || !status) {
    if (otherDirtySummaries.isEmpty) return null
    return (
      <div className={styles.gitMultiRoot}>
        {otherDirtySummaries.map((s) => (
          <WorkspaceGitDirtyPill key={s.rootPath} summary={s} onSwitch={panel.handleSwitchRoot} />
        ))}
      </div>
    )
  }

  const isDirty = !status.isClean
    const objectAssemblySource233 = panel
  const { isBusy, isCommitting, isSwitching, isCreatingBranch, isGitRemoteActionPending, pendingBranch, pendingAction, branchMenuOpen, gitActionMenuOpen, branchSearch } = objectAssemblySource233
  const { expandedBranchGroups, createDialogOpen, newBranchName, branchSearchInputRef, openCreateDialogAfterMenuCloseRef, setBranchMenuOpenState, setGitActionMenuOpenState, setBranchSearch, toggleBranchGroup, openCreateBranchDialog } = objectAssemblySource233
  const { setCreateDialogOpen, setNewBranchName, handleCommit, handleGitRemoteAction, handleSwitchBranch, handleConfirmCreateBranch } = objectAssemblySource233

  const isDisabled = disabled || !isDirty || isBusy
  const branch = status.branch ?? t('common.unknown')

  const branches: WorkspaceGitBranch[] =
    !summary.branches.isEmpty || !status.branch
      ? summary.branches
      : [{ name: status.branch, current: true, upstream: status.upstream }]

  const tooltip = isSwitching
    ? t('topBar.gitSwitchPendingTooltip', { branch: pendingBranch ?? branch })
    : isCommitting
      ? t('topBar.gitCommitPendingTooltip', { branch })
      : isDirty
        ? t('topBar.gitDirtyTooltip', { files: status.changedFiles })
        : t('topBar.gitCleanTooltip', { branch })

  const handleRemoteAction = (action: SystemWorkspaceGitActionRequest['action']) => () => {
    void handleGitRemoteAction(action)
  }

  const handleBranchMenuCommit = (): void => {
    setBranchMenuOpenState(false)
    void handleCommit(summary)
  }

  const handleBranchMenuRemoteAction =
    (action: SystemWorkspaceGitActionRequest['action']) => (): void => {
      setBranchMenuOpenState(false)
      void handleGitRemoteAction(action)
    }

  const branchMenuActions =
    variant === 'branch-menu-actions' ? (
      <>
        <Button
          variant="ghost"
          size="block"
          className={styles.gitBranchFooterAction}
          disabled={isDisabled}
          onClick={handleBranchMenuCommit}
        >
          {isCommitting ? (
            <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
          ) : (
            <GitCommitIcon size={15} weight="bold" className={styles.gitBranchFooterActionIcon} />
          )}
          <span className={styles.gitBranchFooterActionLabel}>
            {isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
          </span>
        </Button>
        <Button
          variant="ghost"
          size="block"
          className={styles.gitBranchFooterAction}
          disabled={disabled || isBusy}
          onClick={handleBranchMenuRemoteAction('upload')}
        >
          {pendingAction === 'upload' ? (
            <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
          ) : (
            <ArrowUpIcon size={15} className={styles.gitBranchFooterActionIcon} />
          )}
          <span className={styles.gitBranchFooterActionLabel}>{t('workbench.gitUpload')}</span>
        </Button>
        <Button
          variant="ghost"
          size="block"
          className={styles.gitBranchFooterAction}
          disabled={disabled || isBusy}
          onClick={handleBranchMenuRemoteAction('update')}
        >
          {pendingAction === 'update' ? (
            <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
          ) : (
            <ArrowDownIcon size={15} className={styles.gitBranchFooterActionIcon} />
          )}
          <span className={styles.gitBranchFooterActionLabel}>{t('workbench.gitUpdate')}</span>
        </Button>
      </>
    ) : null

  return (
    <>
      {!otherDirtySummaries.isEmpty && (
        <div className={styles.gitMultiRoot}>
          {otherDirtySummaries.map((s) => (
            <WorkspaceGitDirtyPill key={s.rootPath} summary={s} onSwitch={panel.handleSwitchRoot} />
          ))}
        </div>
      )}

      <div
        className={cx(
          'gitControl',
          isDirty ? 'gitControlDirty' : 'gitControlClean',
          isBusy && 'gitControlCommitting'
        )}
        title={tooltip}
        aria-label={tooltip}
      >
        {/* 分支菜单 */}
        <WorkspaceGitBranchMenu
          open={branchMenuOpen}
          onOpenChange={setBranchMenuOpenState}
          summary={summary}
          isDirty={isDirty}
          isBusy={isBusy}
          isSwitching={isSwitching}
          disabled={disabled}
          branchSearch={branchSearch}
          expandedBranchGroups={expandedBranchGroups}
          searchInputRef={branchSearchInputRef}
          openCreateDialogAfterMenuCloseRef={openCreateDialogAfterMenuCloseRef}
          onBranchSearchChange={setBranchSearch}
          onToggleBranchGroup={toggleBranchGroup}
          onOpenCreateDialog={openCreateBranchDialog}
          onSwitchBranch={(name) => void handleSwitchBranch(name, status)}
          footerActions={branchMenuActions}
        />

        {/* Commit + Remote action 菜单 */}
        {variant === 'split-actions' ? (
          <AnchoredPopover
            open={gitActionMenuOpen}
            onOpenChange={setGitActionMenuOpenState}
            anchorClassName={styles.gitActionMenuAnchor}
            className={styles.gitActionMenu}
            side="bottom"
            align="end"
            sideOffset={6}
            widthStrategy="anchor"
            anchor={({ getAnchorProps }) => (
              <span className={styles.gitActionSplitButton}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.gitCommitButton}
                  disabled={isDisabled}
                  onClick={() => void handleCommit(summary)}
                >
                  {isCommitting ? (
                    <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
                  ) : (
                    <GitCommitIcon size={15} weight="bold" />
                  )}
                  {isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
                </Button>
                <IconButton
                  {...getAnchorProps<HTMLButtonElement>({ disabled: disabled || isBusy })}
                  size="icon-sm"
                  className={styles.gitActionMenuButton}
                  disabled={disabled || isBusy}
                  label={t('topBar.gitMoreActions')}
                >
                  {isGitRemoteActionPending ? (
                    <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
                  ) : (
                    <CaretDownIcon size={13} />
                  )}
                </IconButton>
              </span>
            )}
          >
            <Button
              variant="ghost"
              size="block"
              className={styles.gitActionMenuItem}
              disabled={isBusy}
              onClick={handleRemoteAction('update')}
            >
              <ArrowDownIcon size={15} className={styles.gitActionMenuItemIcon} />
              <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpdate')}</span>
            </Button>
            <Button
              variant="ghost"
              size="block"
              className={styles.gitActionMenuItem}
              disabled={isBusy}
              onClick={handleRemoteAction('upload')}
            >
              <ArrowUpIcon size={15} className={styles.gitActionMenuItemIcon} />
              <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpload')}</span>
            </Button>
          </AnchoredPopover>
        ) : null}
      </div>

      {/* 创建分支弹窗 */}
      <WorkspaceGitCreateBranchDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        newBranchName={newBranchName}
        onNewBranchNameChange={setNewBranchName}
        branches={branches}
        status={status}
        isBusy={isBusy}
        isCreatingBranch={isCreatingBranch}
        isSwitching={isSwitching}
        onConfirm={(checkout, b, s) => void handleConfirmCreateBranch(checkout, b, s)}
      />
    </>
  )
}
