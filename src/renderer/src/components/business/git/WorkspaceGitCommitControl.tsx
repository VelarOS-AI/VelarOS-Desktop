import { type ReactElement } from 'react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  GitBranchIcon,
  GitCommitIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import type {
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitSummary,
  WorkspaceGitBranch,
} from '@shared/types'
import { AnchoredPopover, Button } from '@/components/ui'
import { useWorkspaceGitSummaries } from '@/hooks/workspace/useWorkspaceGitSummaries'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/TopBar.module.css'
import { useGitCommitPanel } from './useGitCommitPanel'
import { WorkspaceGitBranchMenu } from './WorkspaceGitBranchMenu'
import { WorkspaceGitCreateBranchDialog } from './WorkspaceGitCreateBranchDialog'

// ─── 类型 ───────────────────────────────────────────────────────────────────

interface WorkspaceGitCommitControlProps {
  sessionId: string
  refreshKey?: number | string
  disabled?: boolean
  onRepositoryChanged?: () => Promise<void> | void
}

export interface WorkspaceGitCommitControlPreviewProps {
  branch?: string
  additions?: number
  deletions?: number
  changedFiles?: number
  dirty?: boolean
  disabled?: boolean
  pendingAction?: 'commit' | 'switch' | 'update' | 'upload' | null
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
}): ReactElement | null {
  const { t } = useI18n()
  if (!summary.repository || !summary.status || summary.status.isClean) return null
  const dirtyFiles = summary.status.changedFiles
  const rootName = summary.rootPath?.split('/').pop() ?? summary.rootPath ?? ''
  const tooltip = t('topBar.gitOtherWorkspaceDirty', { name: rootName, files: dirtyFiles })
  return (
    <button
      type="button"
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
    </button>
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
}: WorkspaceGitCommitControlPreviewProps): ReactElement {
  const { t } = useI18n()
  const isDirty = dirty ?? (changedFiles > 0 || additions > 0 || deletions > 0)
  const isBusy = pendingAction !== null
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
        <button
          type="button"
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
          <CaretDownIcon size={13} className={styles.gitBranchCaret} />
        </button>
      </span>

      <span className={styles.gitActionMenuAnchor}>
        <span className={styles.gitActionSplitButton}>
          <Button
            type="button"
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
          <button
            type="button"
            className={styles.gitActionMenuButton}
            disabled={disabled || isBusy}
            aria-label={t('topBar.gitMoreActions')}
          >
            {isGitRemoteActionPending ? (
              <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
            ) : (
              <CaretDownIcon size={13} />
            )}
          </button>
        </span>
      </span>
    </div>
  )
}

// ─── 主组件 ───────────────────────────────────────────────────────────────────

export function WorkspaceGitCommitControl({
  sessionId,
  refreshKey,
  disabled = false,
  onRepositoryChanged,
}: WorkspaceGitCommitControlProps): ReactElement | null {
  const { t } = useI18n()

  // 单次 IPC：activeSummary 从批量结果中派生，无需第二路请求
  const { summaries, activeSummary: summary, refresh } = useWorkspaceGitSummaries(sessionId, {
    refreshKey,
  })

  const panel = useGitCommitPanel(sessionId, refresh, onRepositoryChanged)

  const status = summary?.status ?? null

  // 非活跃工作区中有未提交改动的摘要（排除当前 active root）
  const otherDirtySummaries = summaries.filter(
    (s) => s.repository && s.status && !s.status.isClean && s.rootPath !== summary?.rootPath
  )

  // active root 没有 git 时，仅渲染其他工作区 pill
  if (!summary?.repository || !status) {
    if (!otherDirtySummaries.length) return null
    return (
      <div className={styles.gitMultiRoot}>
        {otherDirtySummaries.map((s) => (
          <WorkspaceGitDirtyPill key={s.rootPath} summary={s} onSwitch={panel.handleSwitchRoot} />
        ))}
      </div>
    )
  }

  const isDirty = !status.isClean
  const {
    isBusy,
    isCommitting,
    isSwitching,
    isCreatingBranch,
    isGitRemoteActionPending,
    pendingBranch,
    branchMenuOpen,
    gitActionMenuOpen,
    branchSearch,
    expandedBranchGroups,
    createDialogOpen,
    newBranchName,
    branchSearchInputRef,
    openCreateDialogAfterMenuCloseRef,
    setBranchMenuOpenState,
    setGitActionMenuOpenState,
    setBranchSearch,
    toggleBranchGroup,
    openCreateBranchDialog,
    setCreateDialogOpen,
    setNewBranchName,
    handleCommit,
    handleGitRemoteAction,
    handleSwitchBranch,
    handleConfirmCreateBranch,
  } = panel

  const isDisabled = disabled || !isDirty || isBusy
  const branch = status.branch ?? t('common.unknown')

  const branches: WorkspaceGitBranch[] =
    summary.branches.length || !status.branch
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

  return (
    <>
      {otherDirtySummaries.length > 0 && (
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
        />

        {/* Commit + Remote action 菜单 */}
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
                type="button"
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
              <button
                {...getAnchorProps<HTMLButtonElement>({ disabled: disabled || isBusy })}
                type="button"
                className={styles.gitActionMenuButton}
                disabled={disabled || isBusy}
                aria-label={t('topBar.gitMoreActions')}
              >
                {isGitRemoteActionPending ? (
                  <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
                ) : (
                  <CaretDownIcon size={13} />
                )}
              </button>
            </span>
          )}
        >
          <button
            type="button"
            className={styles.gitActionMenuItem}
            disabled={isBusy}
            onClick={handleRemoteAction('update')}
          >
            <ArrowDownIcon size={15} className={styles.gitActionMenuItemIcon} />
            <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpdate')}</span>
          </button>
          <button
            type="button"
            className={styles.gitActionMenuItem}
            disabled={isBusy}
            onClick={handleRemoteAction('upload')}
          >
            <ArrowUpIcon size={15} className={styles.gitActionMenuItemIcon} />
            <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpload')}</span>
          </button>
        </AnchoredPopover>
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
