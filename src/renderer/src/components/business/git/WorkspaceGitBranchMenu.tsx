import { Fragment, useRef, type ReactElement } from 'react'
import {
  CaretDownIcon,
  CheckIcon,
  GitBranchIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import type { SystemWorkspaceGitSummary, WorkspaceGitBranch } from '@shared/types'
import { AnchoredPopover } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/TopBar.module.css'

const cx = StyleUtils.bindCx(styles)
const RootBranchGroupKey = '__root__'

interface GitBranchGroup {
  branches: WorkspaceGitBranch[]
  key: string
  label: string
}

function getBranchDirectory(branchName: string): string {
  const slashIndex = branchName.lastIndexOf('/')
  return slashIndex > 0 ? branchName.slice(0, slashIndex) : ''
}

export function getBranchDisplayName(branchName: string): string {
  const slashIndex = branchName.lastIndexOf('/')
  return slashIndex >= 0 && slashIndex < branchName.length - 1
    ? branchName.slice(slashIndex + 1)
    : branchName
}

export function groupBranchesByDirectory(branches: WorkspaceGitBranch[]): GitBranchGroup[] {
  const groups = new Map<string, GitBranchGroup>()

  branches.forEach((entry) => {
    const directory = getBranchDirectory(entry.name)
    const key = directory || RootBranchGroupKey
    const existing = groups.get(key)

    if (existing) {
      existing.branches.push(entry)
      return
    }

    groups.set(key, { branches: [entry], key, label: directory })
  })

  return Array.from(groups.values()).sort((left, right) => {
    if (left.key === RootBranchGroupKey) return -1
    if (right.key === RootBranchGroupKey) return 1
    return 0
  })
}

export interface WorkspaceGitBranchMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  summary: SystemWorkspaceGitSummary
  isDirty: boolean
  isBusy: boolean
  isSwitching: boolean
  disabled: boolean
  branchSearch: string
  expandedBranchGroups: Set<string>
  searchInputRef: React.RefObject<HTMLInputElement | null>
  openCreateDialogAfterMenuCloseRef: React.RefObject<boolean>
  onBranchSearchChange: (v: string) => void
  onToggleBranchGroup: (key: string) => void
  onSwitchBranch: (
    name: string,
    status: SystemWorkspaceGitSummary['status'],
    options?: { create?: boolean }
  ) => void
  onOpenCreateDialog: (currentSearch: string) => void
}

export function WorkspaceGitBranchMenu({
  open,
  onOpenChange,
  summary,
  isDirty,
  isBusy,
  isSwitching,
  disabled,
  branchSearch,
  expandedBranchGroups,
  searchInputRef,
  openCreateDialogAfterMenuCloseRef,
  onBranchSearchChange,
  onToggleBranchGroup,
  onSwitchBranch,
  onOpenCreateDialog,
}: WorkspaceGitBranchMenuProps): ReactElement {
  const { t } = useI18n()
  const status = summary.status
  const branch = status?.branch ?? t('common.unknown')

  const branches =
    summary.branches.length || !status?.branch
      ? summary.branches
      : [{ name: status.branch, current: true, upstream: status.upstream }]

  const normalizedSearch = branchSearch.trim()
  const filteredBranches = normalizedSearch
    ? branches.filter((e) => e.name.toLowerCase().includes(normalizedSearch.toLowerCase()))
    : branches
  const groupedBranches = groupBranchesByDirectory(filteredBranches)

  const renderBranchItem = (entry: WorkspaceGitBranch): ReactElement => {
    const isCurrentBranch = entry.current || entry.name === status?.branch
    const description = isCurrentBranch
      ? isDirty
        ? t('topBar.gitBranchDirtyDescription', { files: status?.changedFiles ?? 0 })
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
        onClick={() => onSwitchBranch(entry.name, status)}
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
    <AnchoredPopover
      open={open}
      onOpenChange={onOpenChange}
      anchorClassName={styles.gitBranchAnchor}
      className={styles.gitBranchMenu}
      side="bottom"
      align="start"
      sideOffset={6}
      widthStrategy="anchor"
      onCloseAutoFocus={(event) => {
        if (!openCreateDialogAfterMenuCloseRef.current) return
        event.preventDefault()
        openCreateDialogAfterMenuCloseRef.current = false
      }}
      anchor={({ getAnchorProps }) => (
        <button
          {...getAnchorProps<HTMLButtonElement>({ disabled: disabled || isBusy })}
          type="button"
          className={styles.gitBranchButton}
          disabled={disabled || isBusy}
          aria-label={t('topBar.gitSwitchBranchTooltip')}
        >
          <span className={styles.gitSummary}>
            {isSwitching ? (
              <span className={styles.statusSpinIcon} />
            ) : (
              <GitBranchIcon size={14} weight="bold" />
            )}
            <span className={styles.gitBranch}>{branch}</span>
            {isDirty && (
              <span className={styles.gitStats}>
                <span className={styles.gitStatsAdded}>+{summary.lineStats.additions}</span>
                <span className={styles.gitStatsRemoved}>-{summary.lineStats.deletions}</span>
              </span>
            )}
          </span>
          <CaretDownIcon size={13} className={styles.gitBranchCaret} />
        </button>
      )}
    >
      <div className={styles.gitBranchSearchRow}>
        <MagnifyingGlassIcon size={14} className={styles.gitBranchSearchIcon} />
        <input
          ref={searchInputRef}
          autoFocus
          value={branchSearch}
          className={styles.gitBranchSearchInput}
          placeholder={t('topBar.gitBranchSearchPlaceholder')}
          disabled={isBusy}
          onChange={(e) => onBranchSearchChange(e.target.value)}
        />
      </div>

      <div className={styles.gitBranchList}>
        {filteredBranches.length ? (
          groupedBranches.map((group) => {
            if (group.key === RootBranchGroupKey) {
              return <Fragment key={group.key}>{group.branches.map(renderBranchItem)}</Fragment>
            }

            const isCollapsed = !normalizedSearch && !expandedBranchGroups.has(group.key)
            return (
              <div key={group.key} className={styles.gitBranchGroup}>
                <button
                  type="button"
                  className={styles.gitBranchGroupHeader}
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggleBranchGroup(group.key)}
                >
                  <CaretDownIcon
                    size={10}
                    className={cx(
                      'gitBranchGroupCaret',
                      isCollapsed && 'gitBranchGroupCaretCollapsed'
                    )}
                  />
                  <span className={styles.gitBranchGroupLabel}>{group.label}</span>
                  <span className={styles.gitBranchGroupCount}>{group.branches.length}</span>
                </button>
                {!isCollapsed && group.branches.map(renderBranchItem)}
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
        onClick={() => onOpenCreateDialog(branchSearch)}
      >
        <PlusIcon size={13} />
        <span>{t('topBar.gitCreateAndSwitchBranch')}</span>
      </button>
    </AnchoredPopover>
  )
}
