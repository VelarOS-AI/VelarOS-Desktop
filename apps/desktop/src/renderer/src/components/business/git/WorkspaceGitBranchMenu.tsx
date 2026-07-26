import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import {
  ArrowUpRightIcon,
  CaretDownIcon,
  CaretRightIcon,
  ClipboardTextIcon,
  FolderIcon,
  GitBranchIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { isBlank, isEmpty } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { AnchoredPopover } from '@velaros-ai/ui/primitives/overlays/AnchoredPopover'
import {
  getTopBarControlMainButtonClassName,
  getTopBarControlMainClassName,
  getTopBarControlPanelClassName,
} from '@velaros-ai/ui/product/layout/TopBarControlFrame'
import type { WorkspaceGitBranch } from '@velaros-ai/workspace/contracts'

import type { SystemWorkspaceGitSummary } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import { GitChangeStats } from './GitChangeStats'
import type { WorkspaceGitCommitControlLayout } from './WorkspaceGitCommitControl'

import styles from '@/styles/components/business/git/WorkspaceGitControl.module.css'

const cx = StyleUtils.bindCx(styles)

const LIST_ROW_PADDING_PX = 10
const BRANCH_TREE_INDENT_STEP_PX = 14
const CONTEXT_MENU_VIEWPORT_PADDING_PX = 8

interface BranchTrieNode {
  segment: string
  /** 带 local/remote 命名空间的完整路径，避免同名组共享折叠状态。 */
  pathPrefix: string
  branch?: WorkspaceGitBranch
  children: Map<string, BranchTrieNode>
}

export interface WorkspaceGitBranchMenuAction {
  id: string
  label: string
  icon: ReactNode
  disabled?: boolean
  keywords?: readonly string[]
  onSelect: () => void
}

interface BranchContextMenuState {
  branch: WorkspaceGitBranch
  x: number
  y: number
}

function insertBranchTrie(
  root: Map<string, BranchTrieNode>,
  branch: WorkspaceGitBranch,
  namespace: 'local' | 'remote'
): void {
  const parts = branch.name.split('/').filter((part) => !isEmpty(part))
  if (isEmpty(parts)) return

  let level = root
  let pathAcc = ''

  for (let index = 0; index < parts.length; index++) {
    const segment = parts[index]
    pathAcc = pathAcc ? `${pathAcc}/${segment}` : segment

    let node = level.get(segment)
    if (!node) {
      node = {
        segment,
        pathPrefix: `${namespace}:${pathAcc}`,
        children: new Map(),
      }
      level.set(segment, node)
    }

    if (index === parts.length - 1) node.branch = branch
    level = node.children
  }
}

function buildBranchTrie(
  branches: WorkspaceGitBranch[],
  namespace: 'local' | 'remote'
): Map<string, BranchTrieNode> {
  const root = new Map<string, BranchTrieNode>()
  for (const branch of branches) insertBranchTrie(root, branch, namespace)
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
    if (node.children.size > 0) groupKeys.push(key)
    else if (node.branch) leafKeys.push(key)
  }
  return { groupKeys, leafKeys }
}

function getRemoteLocalBranchName(branchName: string): string {
  const slashIndex = branchName.indexOf('/')
  return slashIndex >= 0 && slashIndex < branchName.length - 1
    ? branchName.slice(slashIndex + 1)
    : branchName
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
  collapsedBranchGroups: Set<string>
  searchInputRef: React.RefObject<Nullable<HTMLInputElement>>
  openCreateDialogAfterMenuCloseRef: React.RefObject<boolean>
  onBranchSearchChange: (value: string) => void
  onToggleBranchGroup: (key: string) => void
  onSwitchBranch: (
    name: string,
    status: SystemWorkspaceGitSummary['status'],
    options?: { create?: boolean; startPoint?: string }
  ) => void
  onOpenCreateDialog: (currentSearch: string) => void
  onPushCurrentBranch?: () => void
  menuActions?: readonly WorkspaceGitBranchMenuAction[]
  toolbarActions?: readonly WorkspaceGitBranchMenuAction[]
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
  collapsedBranchGroups,
  searchInputRef,
  openCreateDialogAfterMenuCloseRef,
  onBranchSearchChange,
  onToggleBranchGroup,
  onSwitchBranch,
  onOpenCreateDialog,
  onPushCurrentBranch,
  menuActions = [],
  toolbarActions = [],
}: WorkspaceGitBranchMenuProps): ReactElement {
  const { t } = useI18n()
  const status = summary.status
  const branch = status?.branch ?? t('common.unknown')
  const showChangeStats = layout !== 'pill'
  const branchIconSize = layout === 'pill' ? 13 : 14
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const [contextMenu, setContextMenu] = useState<Nullable<BranchContextMenuState>>(null)
  const [contextMenuPosition, setContextMenuPosition] = useState({ x: 0, y: 0 })

  const branches: WorkspaceGitBranch[] =
    !isEmpty(summary.branches) || !status?.branch
      ? summary.branches
      : [
          {
            name: status.branch,
            current: true,
            upstream: status.upstream,
            kind: 'local',
          },
        ]

  const normalizedSearch = branchSearch.trim().toLowerCase()
  const searching = !isBlank(normalizedSearch)
  const filteredBranches = searching
    ? branches.filter((entry) => entry.name.toLowerCase().includes(normalizedSearch))
    : branches
  const localBranches = filteredBranches.filter((entry) => entry.kind !== 'remote')
  const remoteBranches = filteredBranches.filter((entry) => entry.kind === 'remote')
  const filteredMenuActions = searching
    ? menuActions.filter((action) =>
        [action.label, ...(action.keywords ?? [])]
          .join(' ')
          .toLowerCase()
          .includes(normalizedSearch)
      )
    : menuActions
  const createActionMatches =
    !searching ||
    [t('topBar.gitCreateConfirm'), t('topBar.gitCreateAndSwitchBranch'), 'create', 'new branch']
      .join(' ')
      .toLowerCase()
      .includes(normalizedSearch)

  useEffect(() => {
    if (!open) setContextMenu(null)
  }, [open])

  useEffect(() => {
    if (!contextMenu) return

    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && contextMenuRef.current?.contains(event.target)) return
      setContextMenu(null)
    }
    const dismissOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setContextMenu(null)
    }
    const dismissOnBlur = (): void => setContextMenu(null)

    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', dismissOnEscape)
    window.addEventListener('blur', dismissOnBlur)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', dismissOnEscape)
      window.removeEventListener('blur', dismissOnBlur)
    }
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!contextMenu) return
    const menu = contextMenuRef.current
    if (!menu) return
    const rect = menu.getBoundingClientRect()
    setContextMenuPosition({
      x: Math.max(
        CONTEXT_MENU_VIEWPORT_PADDING_PX,
        Math.min(contextMenu.x, window.innerWidth - rect.width - CONTEXT_MENU_VIEWPORT_PADDING_PX)
      ),
      y: Math.max(
        CONTEXT_MENU_VIEWPORT_PADDING_PX,
        Math.min(contextMenu.y, window.innerHeight - rect.height - CONTEXT_MENU_VIEWPORT_PADDING_PX)
      ),
    })
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [contextMenu])

  function switchRemoteBranch(entry: WorkspaceGitBranch): void {
    const localName = getRemoteLocalBranchName(entry.name)
    const localExists = branches.some(
      (candidate) => candidate.kind !== 'remote' && candidate.name === localName
    )
    onSwitchBranch(
      localName,
      status,
      localExists ? undefined : { create: true, startPoint: entry.name }
    )
  }

  function openBranchContextMenu(
    entry: WorkspaceGitBranch,
    event: ReactMouseEvent<HTMLElement>
  ): void {
    event.preventDefault()
    event.stopPropagation()
    setContextMenu({ branch: entry, x: event.clientX, y: event.clientY })
  }

  function runContextAction(action: () => void | Promise<void>): void {
    setContextMenu(null)
    void action()
  }

  function renderBranchRow(entry: WorkspaceGitBranch, paddingLeft: number): ReactElement {
    const isRemote = entry.kind === 'remote'
    const isCurrentBranch = !isRemote && (entry.current || entry.name === status?.branch)
    const rowStyle: CSSProperties = { paddingLeft }

    return (
      <Button
        key={`${entry.kind ?? 'local'}:${entry.name}`}
        variant="ghost"
        size="block"
        style={rowStyle}
        className={cx('gitBranchItem', isCurrentBranch && 'gitBranchItemCurrent')}
        disabled={isBusy}
        aria-current={isCurrentBranch ? 'true' : undefined}
        title={entry.name}
        onContextMenu={(event) => openBranchContextMenu(entry, event)}
        onClick={() => {
          if (isBusy || isCurrentBranch) return
          if (isRemote) switchRemoteBranch(entry)
          else onSwitchBranch(entry.name, status)
        }}
      >
        <GitBranchIcon
          size={14}
          weight={isCurrentBranch ? 'fill' : 'regular'}
          className={cx('gitBranchItemIcon', isCurrentBranch && 'gitBranchItemIconCurrent')}
        />
        <span className={styles.gitBranchItemMeta}>
          <span className={styles.gitBranchItemName}>{getBranchDisplayName(entry.name)}</span>
          {isCurrentBranch && !!status?.ahead && (
            <span className={styles.gitBranchAhead} title={`${status.ahead}`}>
              <ArrowUpRightIcon size={12} weight="bold" />
              {status.ahead}
            </span>
          )}
        </span>
        {isCurrentBranch && !!entry.upstream && (
          <span className={styles.gitBranchUpstream}>{entry.upstream}</span>
        )}
        <CaretRightIcon size={12} className={styles.gitBranchItemChevron} aria-hidden />
      </Button>
    )
  }

  function renderTrieNode(node: BranchTrieNode, depth: number): Nullable<ReactElement> {
    const leafPad = LIST_ROW_PADDING_PX + depth * BRANCH_TREE_INDENT_STEP_PX
    const childKeys = sortedTrieKeys(node.children)
    const hasChildren = !isEmpty(childKeys)

    if (!hasChildren) return node.branch ? renderBranchRow(node.branch, leafPad) : null

    const isExpanded = searching || !collapsedBranchGroups.has(node.pathPrefix)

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
            size={11}
            className={cx('gitBranchGroupCaret', !isExpanded && 'gitBranchGroupCaretCollapsed')}
          />
          <FolderIcon size={15} className={styles.gitBranchGroupFolder} />
          <span className={styles.gitBranchGroupLabel}>{node.segment}</span>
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

  function renderBranchSection(
    kind: 'local' | 'remote',
    label: string,
    entries: WorkspaceGitBranch[]
  ): Nullable<ReactElement> {
    if (isEmpty(entries)) return null
    const trie = buildBranchTrie(entries, kind)
    const { groupKeys, leafKeys } = partitionRootTrieKeys(trie)

    return (
      <section className={styles.gitBranchSection} aria-label={label}>
        <div className={styles.gitBranchSectionHeader}>
          <CaretDownIcon size={11} />
          <span>{label}</span>
        </div>
        {groupKeys.map((key) => renderTrieNode(trie.get(key)!, 0))}
        {leafKeys.map((key) => renderTrieNode(trie.get(key)!, 0))}
      </section>
    )
  }

  const contextBranch = contextMenu?.branch
  const contextBranchIsRemote = contextBranch?.kind === 'remote'
  const contextBranchIsCurrent =
    !!contextBranch &&
    !contextBranchIsRemote &&
    (contextBranch.current || contextBranch.name === status?.branch)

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
            {showChangeStats && isDirty && <GitChangeStats lineStats={summary.lineStats} />}
          </span>
          <CaretDownIcon
            size={layout === 'pill' ? 12 : 13}
            className={styles.gitBranchCaret}
            aria-hidden
          />
        </Button>
      )}
    >
      <div className={styles.gitBranchSearchRow}>
        <div className={styles.gitBranchSearchField}>
          <MagnifyingGlassIcon size={15} className={styles.gitBranchSearchIcon} />
          <Input
            ref={searchInputRef}
            autoFocus
            variant="ghost"
            size="sm"
            value={branchSearch}
            className={styles.gitBranchSearchInput}
            placeholder={t('topBar.gitBranchSearchPlaceholder')}
            disabled={isBusy}
            onChange={(event) => onBranchSearchChange(event.target.value)}
          />
          {toolbarActions.map((action) => (
            <button
              key={action.id}
              type="button"
              className={styles.gitBranchSearchAction}
              aria-label={action.label}
              title={action.label}
              disabled={action.disabled || isBusy}
              onClick={action.onSelect}
            >
              {action.icon}
            </button>
          ))}
        </div>
      </div>

      {(!isEmpty(filteredMenuActions) || createActionMatches) && (
        <div className={styles.gitBranchActions}>
          {filteredMenuActions.map((action) => (
            <Button
              key={action.id}
              variant="ghost"
              size="block"
              className={styles.gitBranchAction}
              disabled={action.disabled || isBusy}
              onClick={action.onSelect}
            >
              <span className={styles.gitBranchActionIcon}>{action.icon}</span>
              <span>{action.label}</span>
            </Button>
          ))}
          {createActionMatches && (
            <>
              {!isEmpty(filteredMenuActions) && <div className={styles.gitBranchActionDivider} />}
              <Button
                variant="ghost"
                size="block"
                className={styles.gitBranchAction}
                disabled={isBusy}
                onClick={() => onOpenCreateDialog(searching ? branchSearch : '')}
              >
                <span className={styles.gitBranchActionIcon}>
                  <PlusIcon size={15} />
                </span>
                <span>{t('topBar.gitCreateAndSwitchBranch')}</span>
              </Button>
            </>
          )}
        </div>
      )}

      <div className={styles.gitBranchList}>
        {renderBranchSection('local', t('topBar.gitBranchSectionLocal'), localBranches)}
        {renderBranchSection('remote', t('topBar.gitBranchSectionRemote'), remoteBranches)}
        {isEmpty(filteredBranches) && (
          <p className={styles.gitBranchEmpty}>{t('topBar.gitBranchMenuEmpty')}</p>
        )}
      </div>

      {!!contextBranch && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label={t('topBar.gitBranchContextMenu', { branch: contextBranch.name })}
          className={styles.gitBranchContextMenu}
          style={{ left: contextMenuPosition.x, top: contextMenuPosition.y }}
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            disabled={contextBranchIsCurrent || isBusy}
            onClick={() =>
              runContextAction(() => {
                if (contextBranchIsRemote) switchRemoteBranch(contextBranch)
                else onSwitchBranch(contextBranch.name, status)
              })
            }
          >
            <GitBranchIcon size={15} />
            <span>
              {contextBranchIsRemote
                ? t('topBar.gitBranchCheckoutRemote')
                : t('topBar.gitSwitchBranch')}
            </span>
          </button>
          {!contextBranchIsRemote && (
            <button
              type="button"
              role="menuitem"
              disabled={isBusy}
              onClick={() => runContextAction(() => onOpenCreateDialog(''))}
            >
              <PlusIcon size={15} />
              <span>{t('topBar.gitCreateAndSwitchBranch')}</span>
            </button>
          )}
          {contextBranchIsCurrent && !!onPushCurrentBranch && (
            <button
              type="button"
              role="menuitem"
              disabled={isBusy}
              onClick={() => runContextAction(onPushCurrentBranch)}
            >
              <ArrowUpRightIcon size={15} />
              <span>{t('topBar.gitUpload')}</span>
            </button>
          )}
          <div className={styles.gitBranchContextDivider} />
          <button
            type="button"
            role="menuitem"
            onClick={() =>
              runContextAction(() => navigator.clipboard.writeText(contextBranch.name))
            }
          >
            <ClipboardTextIcon size={15} />
            <span>{t('topBar.gitBranchCopyName')}</span>
          </button>
        </div>
      )}
    </AnchoredPopover>
  )
}
