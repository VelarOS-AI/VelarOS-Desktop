import React, { useRef, useState } from 'react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  CheckIcon,
  GitBranchIcon,
  GitCommitIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import type {
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  WorkspaceGitBranch,
} from '@shared/types'
import {
  AnchoredPopover,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useWorkspaceGitActions } from '@/hooks/workspace/useWorkspaceGitActions'
import { useWorkspaceGitSummary } from '@/hooks/workspace/useWorkspaceGitSummary'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/TopBar.module.css'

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

const cx = StyleUtils.bindCx(styles)
const DefaultNewBranchPrefix = 'velar/'
const RootBranchGroupKey = '__root__'
type GitPendingAction = 'commit' | 'switch' | 'create' | 'update' | 'upload' | null

interface GitBranchGroup {
  branches: WorkspaceGitBranch[]
  key: string
  label: string
}

function renderChangeStats(
  lineStats: Pick<SystemWorkspaceGitSummary['lineStats'], 'additions' | 'deletions'>
): React.ReactElement {
  return (
    <span className={styles.gitStats}>
      <span className={styles.gitStatsAdded}>+{lineStats.additions}</span>
      <span className={styles.gitStatsRemoved}>-{lineStats.deletions}</span>
    </span>
  )
}

export function WorkspaceGitCommitControlPreview({
  branch = 'main',
  additions = 979,
  deletions = 457,
  changedFiles = 3,
  dirty,
  disabled = false,
  pendingAction = null,
}: WorkspaceGitCommitControlPreviewProps): React.ReactElement {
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

function formatSwitchSuccessDescription(
  result: SystemWorkspaceGitSwitchBranchResult,
  unknownLabel: string,
  t: ReturnType<typeof useI18n>['t']
): string {
  const parts = [
    t('topBar.gitSwitchSuccessDescription', {
      from: result.previousBranch ?? unknownLabel,
      to: result.branch,
    }),
  ]

  if (result.autoCommit) {
    parts.push(
      t('topBar.gitSwitchAutoCommitDescription', {
        files: result.autoCommit.changedFiles,
      })
    )
  }

  if (result.restoredAutoCommit) {
    parts.push(
      t('topBar.gitSwitchRestoreDescription', {
        files: result.restoredAutoCommit.changedFiles,
      })
    )
  }

  return parts.join(' · ')
}

function getBranchDirectory(branchName: string): string {
  const slashIndex = branchName.lastIndexOf('/')
  return slashIndex > 0 ? branchName.slice(0, slashIndex) : ''
}

function getBranchDisplayName(branchName: string): string {
  const slashIndex = branchName.lastIndexOf('/')
  return slashIndex >= 0 && slashIndex < branchName.length - 1
    ? branchName.slice(slashIndex + 1)
    : branchName
}

function groupBranchesByDirectory(branches: WorkspaceGitBranch[]): GitBranchGroup[] {
  const groups = new Map<string, GitBranchGroup>()

  branches.forEach((entry) => {
    const directory = getBranchDirectory(entry.name)
    const key = directory || RootBranchGroupKey
    const existing = groups.get(key)

    if (existing) {
      existing.branches.push(entry)
      return
    }

    groups.set(key, {
      branches: [entry],
      key,
      label: directory,
    })
  })

  return Array.from(groups.values()).sort((left, right) => {
    if (left.key === RootBranchGroupKey) {
      return -1
    }

    if (right.key === RootBranchGroupKey) {
      return 1
    }

    return 0
  })
}

export function WorkspaceGitCommitControl({
  sessionId,
  refreshKey,
  disabled = false,
  onRepositoryChanged,
}: WorkspaceGitCommitControlProps): React.ReactElement | null {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const [pendingAction, setPendingAction] = useState<GitPendingAction>(null)
  const [pendingBranch, setPendingBranch] = useState<string | null>(null)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [gitActionMenuOpen, setGitActionMenuOpen] = useState(false)
  const [branchSearch, setBranchSearch] = useState('')
  const [expandedBranchGroups, setExpandedBranchGroups] = useState<Set<string>>(() => new Set())
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [newBranchName, setNewBranchName] = useState(DefaultNewBranchPrefix)
  const branchSearchInputRef = useRef<HTMLInputElement | null>(null)
  const openCreateDialogAfterMenuCloseRef = useRef(false)
  const gitActions = useWorkspaceGitActions(sessionId)
  const { summary, refresh } = useWorkspaceGitSummary(sessionId, {
    refreshKey,
  })
  const status = summary?.status ?? null

  if (!summary?.repository || !status) {
    return null
  }

  const isDirty = !status.isClean
  const isBusy = pendingAction !== null
  const isCommitting = pendingAction === 'commit'
  const isSwitching = pendingAction === 'switch'
  const isCreatingBranch = pendingAction === 'create'
  const isGitRemoteActionPending = pendingAction === 'update' || pendingAction === 'upload'
  const isDisabled = disabled || !isDirty || isBusy
  const branch = status.branch ?? t('common.unknown')
  const branches =
    summary.branches.length || !status.branch
      ? summary.branches
      : [
          {
            name: status.branch,
            current: true,
            upstream: status.upstream,
          },
        ]
  const normalizedBranchSearch = branchSearch.trim()
  const filteredBranches = normalizedBranchSearch
    ? branches.filter((entry) =>
        entry.name.toLowerCase().includes(normalizedBranchSearch.toLowerCase())
      )
    : branches
  const groupedBranches = groupBranchesByDirectory(filteredBranches)
  const normalizedNewBranchName = newBranchName.trim()
  const createBranchError = !normalizedNewBranchName
    ? t('topBar.gitCreateBranchNameRequired')
    : normalizedNewBranchName.endsWith('/')
      ? t('topBar.gitCreateBranchCannotEndSlash')
      : normalizedNewBranchName.startsWith('-')
        ? t('topBar.gitCreateBranchCannotStartDash')
        : branches.some((entry) => entry.name === normalizedNewBranchName)
          ? t('topBar.gitCreateBranchExists')
          : null
  const canConfirmCreateBranch = !isBusy && !createBranchError
  const tooltip = isSwitching
    ? t('topBar.gitSwitchPendingTooltip', { branch: pendingBranch ?? branch })
    : isCommitting
      ? t('topBar.gitCommitPendingTooltip', { branch })
      : isDirty
        ? t('topBar.gitDirtyTooltip', { files: status.changedFiles })
        : t('topBar.gitCleanTooltip', { branch })

  const handleCommit = async (): Promise<void> => {
    if (isDisabled) {
      return
    }

    setGitActionMenuOpen(false)
    setPendingAction('commit')
    try {
      const result = await gitActions.commitChanges(locale)
      await refresh()
      await onRepositoryChanged?.()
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
      setPendingAction(null)
    }
  }

  const setGitActionMenuOpenState = (nextOpen: boolean): void => {
    if (isBusy) {
      return
    }

    setGitActionMenuOpen(nextOpen)
  }

  const setBranchMenuOpenState = (nextOpen: boolean): void => {
    if (isBusy) {
      return
    }

    setBranchMenuOpen(nextOpen)
    if (!nextOpen) {
      setBranchSearch('')
    }
  }

  const handleGitRemoteAction = async (
    action: SystemWorkspaceGitActionRequest['action']
  ): Promise<void> => {
    if (disabled || isBusy) {
      return
    }

    setGitActionMenuOpenState(false)
    setPendingAction(action)
    try {
      const result = await gitActions.performRemoteAction(action)
      await refresh()
      await onRepositoryChanged?.()
      message.success({
        title:
          action === 'update'
            ? t('topBar.gitUpdateSuccessTitle')
            : t('topBar.gitUploadSuccessTitle'),
        description: t('topBar.gitRemoteActionSuccessDescription', {
          branch: result.action.branch,
        }),
        duration: 3500,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title:
          action === 'update' ? t('topBar.gitUpdateErrorTitle') : t('topBar.gitUploadErrorTitle'),
        description: appError.message.trim() || t('topBar.gitRemoteActionErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await refresh()
    } finally {
      setPendingAction(null)
    }
  }

  const handleSwitchBranch = async (
    targetBranch: string,
    options: { create?: boolean } = {}
  ): Promise<void> => {
    if (disabled || isBusy || (!options.create && targetBranch === status.branch)) {
      return
    }

    setBranchMenuOpenState(false)
    setPendingAction('switch')
    setPendingBranch(targetBranch)
    try {
      const result = await gitActions.switchBranch(targetBranch, locale, options)
      await refresh()
      await onRepositoryChanged?.()
      message.success({
        title: t('topBar.gitSwitchSuccessTitle'),
        description: formatSwitchSuccessDescription(result, t('common.unknown'), t),
        duration: 4200,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('topBar.gitSwitchErrorTitle'),
        description: appError.message.trim() || t('topBar.gitSwitchErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await refresh()
    } finally {
      setPendingAction(null)
      setPendingBranch(null)
    }
  }

  const toggleBranchGroup = (groupKey: string): void => {
    setExpandedBranchGroups((previous) => {
      const next = new Set(previous)
      if (next.has(groupKey)) {
        next.delete(groupKey)
      } else {
        next.add(groupKey)
      }

      return next
    })
  }

  const openCreateBranchDialog = (): void => {
    setNewBranchName(normalizedBranchSearch || DefaultNewBranchPrefix)
    openCreateDialogAfterMenuCloseRef.current = true
    setBranchMenuOpenState(false)
    window.requestAnimationFrame(() => {
      setCreateDialogOpen(true)
    })
  }

  const handleConfirmCreateBranch = async (checkout: boolean): Promise<void> => {
    if (!canConfirmCreateBranch) {
      return
    }

    setCreateDialogOpen(false)
    if (checkout) {
      await handleSwitchBranch(normalizedNewBranchName, {
        create: true,
      })
      return
    }

    setPendingAction('create')
    try {
      const result = await gitActions.createBranch(normalizedNewBranchName)
      await refresh()
      message.success({
        title: t('topBar.gitCreateSuccessTitle'),
        description: t('topBar.gitCreateSuccessDescription', {
          branch: result.branch,
        }),
        duration: 3500,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('topBar.gitCreateErrorTitle'),
        description: appError.message.trim() || t('topBar.gitCreateErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await refresh()
    } finally {
      setPendingAction(null)
    }
  }

  const renderBranchItem = (entry: WorkspaceGitBranch): React.ReactElement => {
    const isCurrentBranch = entry.current || entry.name === status.branch
    const description = isCurrentBranch
      ? isDirty
        ? t('topBar.gitBranchDirtyDescription', {
            files: status.changedFiles,
          })
        : t('topBar.gitBranchCurrent')
      : entry.upstream
        ? t('topBar.gitBranchRemote', { upstream: entry.upstream })
        : t('topBar.gitBranchNoRemote')

    return (
      <button
        key={entry.name}
        type="button"
        className={cx('gitBranchItem', isCurrentBranch && 'gitBranchItemCurrent')}
        disabled={isCurrentBranch || isBusy}
        title={entry.name}
        onClick={() => {
          void handleSwitchBranch(entry.name)
        }}
      >
        <GitBranchIcon size={13} className={styles.gitBranchItemIcon} />
        <span className={styles.gitBranchItemMeta}>
          <span className={styles.gitBranchItemName}>{getBranchDisplayName(entry.name)}</span>
          <span className={styles.gitBranchItemDescription}>{description}</span>
        </span>
        {isCurrentBranch && <CheckIcon size={11} weight="bold" />}
      </button>
    )
  }

  return (
    <>
      <div
        className={cx(
          'gitControl',
          isDirty ? 'gitControlDirty' : 'gitControlClean',
          isBusy && 'gitControlCommitting'
        )}
        title={tooltip}
        aria-label={tooltip}
      >
        <AnchoredPopover
          open={branchMenuOpen}
          onOpenChange={setBranchMenuOpenState}
          anchorClassName={styles.gitBranchAnchor}
          className={styles.gitBranchMenu}
          side="bottom"
          align="start"
          sideOffset={6}
          widthStrategy="anchor"
          onCloseAutoFocus={(event) => {
            if (!openCreateDialogAfterMenuCloseRef.current) {
              return
            }

            event.preventDefault()
            openCreateDialogAfterMenuCloseRef.current = false
          }}
          anchor={({ getAnchorProps }) => {
            const branchButtonDisabled = disabled || isBusy

            return (
              <button
                {...getAnchorProps<HTMLButtonElement>({
                  disabled: branchButtonDisabled,
                })}
                type="button"
                className={styles.gitBranchButton}
                disabled={branchButtonDisabled}
                aria-label={t('topBar.gitSwitchBranchTooltip')}
              >
                <span className={styles.gitSummary}>
                  {isSwitching ? (
                    <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />
                  ) : (
                    <GitBranchIcon size={14} weight="bold" />
                  )}
                  <span className={styles.gitBranch}>{branch}</span>
                  {isDirty && renderChangeStats(summary.lineStats)}
                </span>
                <CaretDownIcon size={13} className={styles.gitBranchCaret} />
              </button>
            )
          }}
        >
          <div className={styles.gitBranchSearchRow}>
            <MagnifyingGlassIcon size={14} className={styles.gitBranchSearchIcon} />
            <input
              ref={branchSearchInputRef}
              autoFocus
              value={branchSearch}
              className={styles.gitBranchSearchInput}
              placeholder={t('topBar.gitBranchSearchPlaceholder')}
              disabled={isBusy}
              onChange={(event) => setBranchSearch(event.target.value)}
            />
          </div>

          <div className={styles.gitBranchList}>
            {filteredBranches.length ? (
              groupedBranches.map((group) => {
                if (group.key === RootBranchGroupKey) {
                  return (
                    <React.Fragment key={group.key}>
                      {group.branches.map(renderBranchItem)}
                    </React.Fragment>
                  )
                }

                const isGroupCollapsed =
                  !normalizedBranchSearch && !expandedBranchGroups.has(group.key)

                return (
                  <div key={group.key} className={styles.gitBranchGroup}>
                    <button
                      type="button"
                      className={styles.gitBranchGroupHeader}
                      aria-expanded={!isGroupCollapsed}
                      onClick={() => toggleBranchGroup(group.key)}
                    >
                      <CaretDownIcon
                        size={10}
                        className={cx(
                          'gitBranchGroupCaret',
                          isGroupCollapsed && 'gitBranchGroupCaretCollapsed'
                        )}
                      />
                      <span className={styles.gitBranchGroupLabel}>{group.label}</span>
                      <span className={styles.gitBranchGroupCount}>{group.branches.length}</span>
                    </button>
                    {!isGroupCollapsed && group.branches.map(renderBranchItem)}
                  </div>
                )
              })
            ) : (
              <p className={styles.gitBranchEmpty}>{t('topBar.gitBranchMenuEmpty')}</p>
            )}
          </div>

          <button
            type="button"
            className={styles.gitBranchCreateButton}
            disabled={isBusy}
            onClick={openCreateBranchDialog}
          >
            <PlusIcon size={13} />
            <span>{t('topBar.gitCreateAndSwitchBranch')}</span>
          </button>
        </AnchoredPopover>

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
                onClick={() => {
                  void handleCommit()
                }}
              >
                {isCommitting ? (
                  <SpinnerGapIcon size={15} className={styles.statusSpinIcon} />
                ) : (
                  <GitCommitIcon size={15} weight="bold" />
                )}
                {isCommitting ? t('topBar.gitCommitPending') : t('topBar.gitCommit')}
              </Button>
              <button
                {...getAnchorProps<HTMLButtonElement>({
                  disabled: disabled || isBusy,
                })}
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
            onClick={() => {
              void handleGitRemoteAction('update')
            }}
          >
            <ArrowDownIcon size={15} className={styles.gitActionMenuItemIcon} />
            <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpdate')}</span>
          </button>
          <button
            type="button"
            className={styles.gitActionMenuItem}
            disabled={isBusy}
            onClick={() => {
              void handleGitRemoteAction('upload')
            }}
          >
            <ArrowUpIcon size={15} className={styles.gitActionMenuItemIcon} />
            <span className={styles.gitActionMenuItemLabel}>{t('topBar.gitUpload')}</span>
          </button>
        </AnchoredPopover>
      </div>

      <Dialog
        open={createDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!isBusy) {
            setCreateDialogOpen(nextOpen)
          }
        }}
      >
        <DialogContent className={styles.gitCreateDialog} showClose={!isBusy}>
          <DialogHeader>
            <DialogTitle className={styles.gitCreateTitle}>
              {t('topBar.gitCreateDialogTitle')}
            </DialogTitle>
          </DialogHeader>

          <div className={styles.gitCreateForm}>
            <label className={styles.gitCreateLabel} htmlFor="git-create-branch-name">
              {t('topBar.gitCreateBranchName')}
            </label>
            <input
              id="git-create-branch-name"
              autoFocus
              className={cx('gitCreateInput', createBranchError && 'gitCreateInputError')}
              value={newBranchName}
              disabled={isBusy}
              aria-invalid={!!createBranchError}
              onChange={(event) => setNewBranchName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                }
              }}
            />
            <p className={cx('gitCreateHint', createBranchError && 'gitCreateHintError')}>
              {createBranchError ?? t('topBar.gitCreateBranchHint')}
            </p>
          </div>

          <DialogFooter className={styles.gitCreateFooter}>
            <Button
              type="button"
              variant="outline"
              className={cx('gitCreateConfirmButton', 'gitCreateSecondaryButton')}
              disabled={!canConfirmCreateBranch}
              onClick={() => {
                void handleConfirmCreateBranch(false)
              }}
            >
              {isCreatingBranch ? t('topBar.gitCreatePending') : t('topBar.gitCreateConfirm')}
            </Button>
            <Button
              type="button"
              className={styles.gitCreateConfirmButton}
              disabled={!canConfirmCreateBranch}
              onClick={() => {
                void handleConfirmCreateBranch(true)
              }}
            >
              {isSwitching ? t('topBar.gitSwitchPending') : t('topBar.gitCreateAndCheckoutConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
