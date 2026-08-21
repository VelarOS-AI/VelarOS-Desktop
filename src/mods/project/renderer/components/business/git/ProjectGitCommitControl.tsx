import { type ReactElement } from 'react'
import { useGitCommitPanel } from '@mods/project/renderer/hooks/useGitCommitPanel'
import { useProjectGitSummaries } from '@mods/project/renderer/hooks/useProjectGitSummaries'
import {
  ArrowDownIcon,
  ArrowDownLeftIcon,
  ArrowUpIcon,
  CaretDownIcon,
  GitCommitIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { isEmpty, isPresent, optionalWhen, toNullable } from '@velaros-ai/core'
import type { ProjectGitBranch } from '@velaros-ai/project/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { AnchoredPopover } from '@velaros-ai/ui/primitives/overlays/AnchoredPopover'
import {
  getTopBarControlActionButtonClassName,
  TopBarControlActionGroup,
  TopBarControlFrame,
} from '@velaros-ai/ui/product/layout/TopBarControlFrame'

import type { DesktopProjectGitRemoteActionRequest } from '@velaros/ipc'
import { type DesktopProjectGitSummary } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import { ProjectGitBranchMenu, type ProjectGitBranchMenuAction } from './ProjectGitBranchMenu'
import { ProjectGitCreateBranchDialog } from './ProjectGitCreateBranchDialog'

import styles from '../../../styles/ProjectGitControl.module.css'

// ─── 类型 ───────────────────────────────────────────────────────────────────

interface ProjectGitCommitControlProps {
  sessionId: string
  refreshKey?: number | string
  /** 由上层 hook 提供摘要时传入，避免重复 IPC / git 轮询。 */
  summary?: LooseOptional<DesktopProjectGitSummary>
  /** 与 `summary` 配套；传入后组件不再自行订阅 Git 摘要。 */
  onRefresh?: () => Promise<void>
  disabled?: boolean
  gitSshKeyPath?: string
  layout?: ProjectGitCommitControlLayout
  variant?: ProjectGitCommitControlVariant
  onRepositoryChanged?: () => Promise<void> | void
}

type ProjectGitCommitControlVariant = 'split-actions' | 'branch-menu-actions'

export type ProjectGitCommitControlLayout = 'pill' | 'segmented'

// ─── 工具函数 ────────────────────────────────────────────────────────────────

const cx = StyleUtils.bindCx(styles)

// ─── 主组件 ───────────────────────────────────────────────────────────────────

export function ProjectGitCommitControl({
  sessionId,
  refreshKey,
  summary: externalSummary,
  onRefresh: externalRefresh,
  disabled = false,
  gitSshKeyPath,
  layout = 'segmented',
  variant = 'split-actions',
  onRepositoryChanged,
}: ProjectGitCommitControlProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const usesExternalGitSummaries = isPresent(externalRefresh)

  const { activeSummary: fetchedSummary, refresh: fetchedRefresh } = useProjectGitSummaries(
    sessionId,
    {
      refreshKey,
      enabled: !usesExternalGitSummaries,
      refreshOnMount: true,
      watchFileChanges: true,
      watchSessionWorkspace: true,
    }
  )
  const summary = usesExternalGitSummaries ? externalSummary : fetchedSummary
  const refresh = usesExternalGitSummaries ? externalRefresh : fetchedRefresh

  const panel = useGitCommitPanel(
    sessionId,
    refresh ?? (async () => undefined),
    onRepositoryChanged,
    {
      privateKeyPath: gitSshKeyPath,
    }
  )

  const status = toNullable(summary?.status)

  if (!summary?.repository || !status?.branch) return null

  const isDirty = !status.isClean
  const isDisabled = disabled || !isDirty || panel.isBusy
  const branch = status.branch

  const branches: ProjectGitBranch[] = !isEmpty(summary.branches)
    ? summary.branches
    : [{ name: branch, current: true, upstream: status.upstream }]

  const tooltip = panel.isSwitching
    ? t('topBar.gitSwitchPendingTooltip', { branch: panel.pendingBranch ?? branch })
    : panel.isCommitting
      ? t('topBar.gitCommitPendingTooltip', { branch })
      : isDirty
        ? t('topBar.gitDirtyTooltip', { files: status.changedFiles })
        : t('topBar.gitCleanTooltip', { branch })

  const handleRemoteAction = (action: DesktopProjectGitRemoteActionRequest['action']) => () => {
    void panel.handleGitRemoteAction(action)
  }

  const handleBranchMenuCommit = (): void => {
    panel.setBranchMenuOpenState(false)
    void panel.handleCommit(summary)
  }

  const handleBranchMenuRemoteAction =
    (action: DesktopProjectGitRemoteActionRequest['action']) => (): void => {
      panel.setBranchMenuOpenState(false)
      void panel.handleGitRemoteAction(action)
    }

  const branchMenuActions: readonly ProjectGitBranchMenuAction[] =
    variant === 'branch-menu-actions'
      ? [
          {
            id: 'update',
            label: t('topBar.gitUpdate'),
            icon:
              panel.pendingAction === 'update' ? (
                <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
              ) : (
                <ArrowDownIcon size={15} />
              ),
            disabled: disabled || panel.isBusy,
            keywords: ['pull', 'fetch', 'update'],
            onSelect: handleBranchMenuRemoteAction('update'),
          },
          {
            id: 'commit',
            label: panel.isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit'),
            icon: panel.isCommitting ? (
              <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
            ) : (
              <GitCommitIcon size={15} weight="bold" />
            ),
            disabled: isDisabled,
            keywords: ['commit'],
            onSelect: handleBranchMenuCommit,
          },
          {
            id: 'upload',
            label: t('topBar.gitUpload'),
            icon:
              panel.pendingAction === 'upload' ? (
                <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
              ) : (
                <ArrowUpIcon size={15} />
              ),
            disabled: disabled || panel.isBusy,
            keywords: ['push', 'upload'],
            onSelect: handleBranchMenuRemoteAction('upload'),
          },
        ]
      : []
  const branchMenuToolbarActions: readonly ProjectGitBranchMenuAction[] = [
    {
      id: 'fetch',
      label: t('topBar.gitFetch'),
      icon:
        panel.pendingAction === 'fetch' ? (
          <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
        ) : (
          <ArrowDownLeftIcon size={14} />
        ),
      disabled: disabled || panel.isBusy,
      onSelect: () => void panel.handleGitRemoteAction('fetch'),
    },
  ]

  return (
    <>
      <TopBarControlFrame
        busy={panel.isBusy}
        tone={isDirty ? 'default' : 'muted'}
        title={tooltip}
        aria-label={tooltip}
        accent={layout !== 'pill'}
        plain={layout === 'pill'}
        className={optionalWhen(layout === 'pill', cx('gitBranchControlPill'))}
      >
        {/* 分支菜单 */}
        <ProjectGitBranchMenu
          open={panel.branchMenuOpen}
          onOpenChange={panel.setBranchMenuOpenState}
          summary={summary}
          isDirty={isDirty}
          isBusy={panel.isBusy}
          isSwitching={panel.isSwitching}
          disabled={disabled}
          layout={layout}
          branchSearch={panel.branchSearch}
          collapsedBranchGroups={panel.collapsedBranchGroups}
          searchInputRef={panel.branchSearchInputRef}
          openCreateDialogAfterMenuCloseRef={panel.openCreateDialogAfterMenuCloseRef}
          onBranchSearchChange={panel.setBranchSearch}
          onToggleBranchGroup={panel.toggleBranchGroup}
          onOpenCreateDialog={panel.openCreateBranchDialog}
          onSwitchBranch={(name, _status, options) =>
            void panel.handleSwitchBranch(name, status, options)
          }
          onPushCurrentBranch={handleBranchMenuRemoteAction('upload')}
          menuActions={branchMenuActions}
          toolbarActions={branchMenuToolbarActions}
        />

        {/* Commit + Remote action 菜单 */}
        {variant === 'split-actions' && (
          <AnchoredPopover
            open={panel.gitActionMenuOpen}
            onOpenChange={panel.setGitActionMenuOpenState}
            anchorClassName={styles.gitActionMenuAnchor}
            className={styles.gitActionMenu}
            side="bottom"
            align="end"
            sideOffset={6}
            widthStrategy="anchor"
            anchor={({ getAnchorProps }) => (
              <TopBarControlActionGroup className={cx('gitActionSplitButton')}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={getTopBarControlActionButtonClassName(cx('gitCommitButton'))}
                  disabled={isDisabled}
                  onClick={() => void panel.handleCommit(summary)}
                >
                  {panel.isCommitting ? (
                    <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
                  ) : (
                    <GitCommitIcon size={15} weight="bold" />
                  )}
                  {panel.isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
                </Button>
                <IconButton
                  {...getAnchorProps<HTMLButtonElement>({ disabled: disabled || panel.isBusy })}
                  size="icon-sm"
                  className={getTopBarControlActionButtonClassName(cx('gitActionMenuButton'))}
                  disabled={disabled || panel.isBusy}
                  label={t('topBar.gitMoreActions')}
                >
                  {panel.isGitRemoteActionPending ? (
                    <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
                  ) : (
                    <CaretDownIcon size={13} />
                  )}
                </IconButton>
              </TopBarControlActionGroup>
            )}
          >
            <Button
              variant="ghost"
              size="block"
              className={styles.gitActionMenuItem}
              disabled={panel.isBusy}
              onClick={handleRemoteAction('update')}
            >
              <ArrowDownIcon size={15} className={styles.gitActionMenuItemIcon} />
              <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpdate')}</span>
            </Button>
            <Button
              variant="ghost"
              size="block"
              className={styles.gitActionMenuItem}
              disabled={panel.isBusy}
              onClick={handleRemoteAction('upload')}
            >
              <ArrowUpIcon size={15} className={styles.gitActionMenuItemIcon} />
              <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpload')}</span>
            </Button>
          </AnchoredPopover>
        )}
      </TopBarControlFrame>

      {/* 创建分支弹窗 */}
      <ProjectGitCreateBranchDialog
        open={panel.createDialogOpen}
        onOpenChange={panel.setCreateDialogOpen}
        newBranchName={panel.newBranchName}
        onNewBranchNameChange={panel.setNewBranchName}
        branches={branches}
        status={status}
        isBusy={panel.isBusy}
        isCreatingBranch={panel.isCreatingBranch}
        isSwitching={panel.isSwitching}
        onConfirm={(checkout, b, s) => void panel.handleConfirmCreateBranch(checkout, b, s)}
      />
    </>
  )
}
