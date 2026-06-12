import { type CSSProperties, type ReactElement, type ReactNode } from 'react'
import {
  CaretDownIcon,
  CheckIcon,
  GitBranchIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@phosphor-icons/react'

import type { SystemWorkspaceGitSummary, WorkspaceGitBranch } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { HoverRevealRow } from '@velaros/ui/primitives/layout/HoverRevealRow'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  getTopBarControlMainButtonClassName,
  getTopBarControlMainClassName,
  getTopBarControlPanelClassName,
} from '../topbar'

import { GitChangeStats } from './GitChangeStats'
import type { WorkspaceGitCommitControlLayout } from './WorkspaceGitCommitControl'

import styles from '@/styles/components/business/git/WorkspaceGitControl.module.css'

const cx = StyleUtils.bindCx(styles)

const LIST_ROW_PADDING_PX = 8
const BRANCH_TREE_INDENT_STEP_PX = 10

interface BranchTrieNode {
  segment: string
  /** 当前片段的完整路径前缀，用作折叠和展开键。 */
  pathPrefix: string
  branch?: WorkspaceGitBranch
  children: Map<string, BranchTrieNode>
}

function insertBranchTrie(root: Map<string, BranchTrieNode>, branch: WorkspaceGitBranch): void {
  const parts = branch.name.split('/').filter((p) => !p.isEmpty)
  if (parts.isEmpty) return

  let level = root
  let pathAcc = ''

  for (let i = 0; i < parts.length; i++) {
    const segment = parts[i]
    pathAcc = pathAcc ? `${pathAcc}/${segment}` : segment

    let node = level.get(segment)
    if (!node) {
      node = { segment, pathPrefix: pathAcc, children: new Map() }
      level.set(segment, node)
    }

    if (i === parts.length - 1) {
      node.branch = branch
    }

    level = node.children
  }
}

function buildBranchTrie(branches: WorkspaceGitBranch[]): Map<string, BranchTrieNode> {
  const root = new Map<string, BranchTrieNode>()
  for (const b of branches) {
    insertBranchTrie(root, b)
  }
  return root
}

function sortedTrieKeys(map: Map<string, BranchTrieNode>): string[] {
  return [...map.keys()].sort((a, b) => a.localeCompare(b))
}

/** Root-level folders (`fix/…`) first; flat branches (`main`) last. */
function partitionRootTrieKeys(branchTrie: Map<string, BranchTrieNode>): {
  groupKeys: string[]
  leafKeys: string[]
} {
  const groupKeys: string[] = []
  const leafKeys: string[] = []
  for (const key of sortedTrieKeys(branchTrie)) {
    const node = branchTrie.get(key)
    if (!node) continue
    if (node.children.size > 0) {
      groupKeys.push(key)
    } else if (node.branch) {
      leafKeys.push(key)
    }
  }
  return { groupKeys, leafKeys }
}

function subtreeBranchCount(node: BranchTrieNode): number {
  let total = node.branch ? 1 : 0
  for (const key of sortedTrieKeys(node.children)) {
    const child = node.children.get(key)
    if (child) total += subtreeBranchCount(child)
  }
  return total
}

export function getBranchDisplayName(branchName: string): string {
  const slashIndex = branchName.lastIndexOf('/')
  return slashIndex >= 0 && slashIndex < branchName.length - 1
    ? branchName.slice(slashIndex + 1)
    : branchName
}

export interface WorkspaceGitBranchMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  summary: SystemWorkspaceGitSummary
  isDirty: boolean
  isBusy: boolean
  isSwitching: boolean
  disabled: boolean
  layout?: WorkspaceGitCommitControlLayout
  branchSearch: string
  expandedBranchGroups: Set<string>
  searchInputRef: React.RefObject<Nullable<HTMLInputElement>>
  openCreateDialogAfterMenuCloseRef: React.RefObject<boolean>
  onBranchSearchChange: (v: string) => void
  onToggleBranchGroup: (key: string) => void
  onSwitchBranch: (
    name: string,
    status: SystemWorkspaceGitSummary['status'],
    options?: { create?: boolean }
  ) => void
  onOpenCreateDialog: (currentSearch: string) => void
  footerActions?: ReactNode
}

export function WorkspaceGitBranchMenu({
  open,
  onOpenChange,
  summary,
  isDirty,
  isBusy,
  isSwitching,
  disabled,
  layout = 'segmented',
  branchSearch,
  expandedBranchGroups,
  searchInputRef,
  openCreateDialogAfterMenuCloseRef,
  onBranchSearchChange,
  onToggleBranchGroup,
  onSwitchBranch,
  onOpenCreateDialog,
  footerActions,
}: WorkspaceGitBranchMenuProps): ReactElement {
  const { t } = useI18n()
  const status = summary.status
  const branch = status?.branch ?? t('common.unknown')
  const showChangeStats = layout !== 'pill'
  const branchIconSize = layout === 'pill' ? 13 : 14

  const branches =
    !summary.branches.isEmpty || !status?.branch
      ? summary.branches
      : [{ name: status.branch, current: true, upstream: status.upstream }]

  const normalizedSearch = branchSearch.trim()
  const searching = !normalizedSearch.isBlank
  const filteredBranches = searching
    ? branches.filter((e) => e.name.toLowerCase().includes(normalizedSearch.toLowerCase()))
    : branches

  const branchTrie = buildBranchTrie(filteredBranches)

  function renderBranchRow(entry: WorkspaceGitBranch, paddingLeft: number): ReactElement {
    const isCurrentBranch = entry.current || entry.name === status?.branch

    const rowStyle: CSSProperties = { paddingLeft }

    return (
      <HoverRevealRow<HTMLButtonElement>
        key={entry.name}
        disabled={isBusy}
        revealClassName={styles.gitBranchHoverPreview}
        revealPaddingLeft={paddingLeft}
        reveal={
          <>
            <GitBranchIcon size={13} className={styles.gitBranchHoverPreviewIcon} />
            <span className={styles.gitBranchHoverPreviewName}>{entry.name}</span>
            {isCurrentBranch ? (
              <CheckIcon size={11} weight="bold" className={styles.gitBranchHoverPreviewCheck} />
            ) : null}
          </>
        }
      >
        {(hoverRevealProps) => (
          <Button
            {...hoverRevealProps}
            variant="ghost"
            size="block"
            style={rowStyle}
            className={cx('gitBranchItem', isCurrentBranch && 'gitBranchItemCurrent')}
            disabled={isBusy}
            aria-disabled={isCurrentBranch || isBusy}
            title={entry.name}
            onClick={() => {
              if (isCurrentBranch || isBusy) return
              onSwitchBranch(entry.name, status)
            }}
          >
            <GitBranchIcon size={13} className={styles.gitBranchItemIcon} />
            <span className={styles.gitBranchItemMeta}>
              <span className={styles.gitBranchItemName}>{getBranchDisplayName(entry.name)}</span>
            </span>
            {isCurrentBranch && <CheckIcon size={11} weight="bold" />}
          </Button>
        )}
      </HoverRevealRow>
    )
  }

  function renderTrieNode(node: BranchTrieNode, depth: number): Nullable<ReactElement> {
    const leafPad = LIST_ROW_PADDING_PX + depth * BRANCH_TREE_INDENT_STEP_PX

    const childKeys = sortedTrieKeys(node.children)
    const hasChildren = !childKeys.isEmpty

    if (!hasChildren) {
      if (!node.branch) return null
      return renderBranchRow(node.branch, leafPad)
    }

    const isExpanded = searching || expandedBranchGroups.has(node.pathPrefix)
    const descendantCount = subtreeBranchCount(node)

    return (
      <div key={node.pathPrefix} className={styles.gitBranchGroup}>
        <Button
          variant="ghost"
          size="block"
          className={styles.gitBranchGroupHeader}
          style={{ paddingLeft: leafPad }}
          aria-expanded={isExpanded}
          onClick={() => onToggleBranchGroup(node.pathPrefix)}
        >
          <CaretDownIcon
            size={10}
            className={cx('gitBranchGroupCaret', !isExpanded && 'gitBranchGroupCaretCollapsed')}
          />
          <span className={styles.gitBranchGroupLabel}>{node.segment}</span>
          <span className={styles.gitBranchGroupCount}>{descendantCount}</span>
        </Button>
        {isExpanded && (
          <div className={styles.gitBranchTreeNest}>
            {node.branch && renderBranchRow(node.branch, leafPad + BRANCH_TREE_INDENT_STEP_PX)}
            {childKeys.map((key) => renderTrieNode(node.children.get(key)!, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={onOpenChange}
      anchorClassName={getTopBarControlMainClassName(cx('gitBranchAnchor'))}
      className={getTopBarControlPanelClassName(cx('gitBranchMenu'))}
      side="bottom"
      align="start"
      sideOffset={6}
      widthStrategy="content"
      onCloseAutoFocus={(event) => {
        if (!openCreateDialogAfterMenuCloseRef.current) return
        event.preventDefault()
        openCreateDialogAfterMenuCloseRef.current = false
      }}
      anchor={({ getAnchorProps }) => (
        <Button
          {...getAnchorProps<HTMLButtonElement>({ disabled: disabled || isBusy })}
          variant="ghost"
          size="sm"
          className={getTopBarControlMainButtonClassName(cx('gitBranchButton'))}
          disabled={disabled || isBusy}
          aria-label={t('topBar.gitSwitchBranchTooltip')}
        >
          <span className={styles.gitSummary}>
            {isSwitching ? (
              <span className={styles.statusSpinIcon} />
            ) : (
              <GitBranchIcon
                size={branchIconSize}
                weight={layout === 'pill' ? 'regular' : 'bold'}
              />
            )}
            <span className={styles.gitBranch}>{getBranchDisplayName(branch)}</span>
            {showChangeStats && isDirty ? <GitChangeStats lineStats={summary.lineStats} /> : null}
          </span>
          <CaretDownIcon size={layout === 'pill' ? 12 : 13} className={styles.gitBranchCaret} aria-hidden />
        </Button>
      )}
    >
      <div className={styles.gitBranchSearchRow}>
        <MagnifyingGlassIcon size={14} className={styles.gitBranchSearchIcon} />
        <Input
          ref={searchInputRef}
          autoFocus
          variant="ghost"
          size="sm"
          value={branchSearch}
          className={styles.gitBranchSearchInput}
          placeholder={t('topBar.gitBranchSearchPlaceholder')}
          disabled={isBusy}
          onChange={(e) => onBranchSearchChange(e.target.value)}
        />
      </div>

      <div className={styles.gitBranchList}>
        {filteredBranches.length ? (
          (() => {
            const { groupKeys, leafKeys } = partitionRootTrieKeys(branchTrie)
            return (
              <>
                {groupKeys.map((key) => renderTrieNode(branchTrie.get(key)!, 0))}
                {leafKeys.map((key) => renderTrieNode(branchTrie.get(key)!, 0))}
              </>
            )
          })()
        ) : (
          <p className={styles.gitBranchEmpty}>{t('topBar.gitBranchMenuEmpty')}</p>
        )}
      </div>

      <Button
        variant="ghost"
        size="sm"
        className={cx(
          'gitBranchCreateButton',
          footerActions ? 'gitBranchCreateButtonWithActions' : false
        )}
        disabled={isBusy}
        onClick={() => onOpenCreateDialog(branchSearch)}
      >
        <PlusIcon size={13} />
        <span>{t('topBar.gitCreateConfirm')}</span>
      </Button>

      {footerActions}
    </AnchoredPopover>
  )
}
