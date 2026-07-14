import {
  getWorkbenchGitChangeDisplayPath,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'

export type CommitPanelGroupId = 'changed' | 'untracked'

export type CommitPanelPrimaryAction = 'commit' | 'push'

export interface CommitPanelSelectionModifiers {
  toggle?: boolean
  range?: boolean
}

export interface CommitPanelSelectionResult {
  paths: ReadonlySet<string>
  anchorPath: string
}

export interface CommitPanelContextMenuCapabilities {
  showSingleFileActions: boolean
  showAddToVersionControl: boolean
}

export function commitPanelStatusTitle(item: WorkbenchGitChangeItem): string {
  return `${item.indexStatus}${item.workTreeStatus} ${getWorkbenchGitChangeDisplayPath(item)}`.trim()
}

export interface CommitPanelItemPartition {
  tracked: WorkbenchGitChangeItem[]
  untracked: WorkbenchGitChangeItem[]
}

export function partitionCommitPanelChangeItems(
  items: readonly WorkbenchGitChangeItem[]
): CommitPanelItemPartition {
  const tracked: WorkbenchGitChangeItem[] = []
  const untracked: WorkbenchGitChangeItem[] = []
  for (const item of items) {
    if (item.group === 'untracked') {
      untracked.push(item)
    } else {
      tracked.push(item)
    }
  }
  return { tracked, untracked }
}

export interface CommitPanelGroupItems {
  id: CommitPanelGroupId
  items: WorkbenchGitChangeItem[]
}

export function buildCommitPanelGroups(
  items: readonly WorkbenchGitChangeItem[]
): CommitPanelGroupItems[] {
  const { tracked, untracked } = partitionCommitPanelChangeItems(items)
  const groups: CommitPanelGroupItems[] = []
  if (!tracked.isEmpty) {
    groups.push({ id: 'changed', items: tracked })
  }
  if (!untracked.isEmpty) {
    groups.push({ id: 'untracked', items: untracked })
  }
  return groups
}

export function deriveCommitPanelSelectedItem(
  changeItems: readonly WorkbenchGitChangeItem[],
  selectedChangePath: Nullable<string>,
  selectedFilePath: Nullable<string>
): Nullable<WorkbenchGitChangeItem> {
  return toNullable(
    optionalWhen(
      selectedChangePath,
      changeItems.find((item) => item.path === selectedChangePath)
    ) ??
      optionalWhen(
        selectedFilePath,
        changeItems.find((item) => item.path === selectedFilePath)
      ) ??
      changeItems[0]
  )
}

export function deriveRollbackTargetItems(
  changeItems: readonly WorkbenchGitChangeItem[],
  selectedCommitPaths: ReadonlySet<string>,
  selectedItem: Nullable<WorkbenchGitChangeItem>
): WorkbenchGitChangeItem[] {
  if (selectedCommitPaths.size)
    return changeItems.filter((item) => selectedCommitPaths.has(item.path))

  return selectedItem ? [selectedItem] : []
}

export function deriveSelectedCommitItems(
  changeItems: readonly WorkbenchGitChangeItem[],
  selectedCommitPaths: ReadonlySet<string>
): WorkbenchGitChangeItem[] {
  return changeItems.filter((item) => selectedCommitPaths.has(item.path))
}

export function deriveCommitPanelGitPaths(items: readonly WorkbenchGitChangeItem[]): string[] {
  const paths = new Set<string>()
  for (const item of items) {
    if (item.originalPath) {
      paths.add(item.originalPath)
    }
    paths.add(item.path)
  }
  return [...paths]
}

export function deriveVisibleCommitPanelItems(
  groups: ReadonlyArray<{ id: CommitPanelGroupId; items: readonly WorkbenchGitChangeItem[] }>,
  expandedGroups: ReadonlySet<CommitPanelGroupId>
): WorkbenchGitChangeItem[] {
  return groups.flatMap((group) => (expandedGroups.has(group.id) ? [...group.items] : []))
}

export function pruneCommitPanelSelectedPaths(
  current: ReadonlySet<string>,
  changeItems: readonly WorkbenchGitChangeItem[]
): ReadonlySet<string> {
  if (!current.size) return current

  const existingPaths = new Set(changeItems.map((item) => item.path))
  const next = new Set([...current].filter((path) => existingPaths.has(path)))
  return next.size === current.size ? current : next
}

export function resolveRelativeCommitPanelPath(
  visibleChangeItems: readonly WorkbenchGitChangeItem[],
  selectedItem: Nullable<WorkbenchGitChangeItem>,
  offset: number
): Nullable<string> {
  if (!visibleChangeItems.length) return null

  const selectedIndex = selectedItem
    ? visibleChangeItems.findIndex((item) => item.path === selectedItem.path)
    : -1
  const nextIndex =
    selectedIndex < 0
      ? offset > 0
        ? 0
        : visibleChangeItems.length - 1
      : Math.min(Math.max(selectedIndex + offset, 0), visibleChangeItems.length - 1)

  return toNullable(visibleChangeItems[nextIndex]?.path)
}

export function resolveCommitPanelSelection(
  visibleChangeItems: readonly WorkbenchGitChangeItem[],
  currentPaths: ReadonlySet<string>,
  anchorPath: Nullable<string>,
  targetPath: string,
  modifiers: CommitPanelSelectionModifiers = {}
): CommitPanelSelectionResult {
  if (modifiers.range && anchorPath) {
    const anchorIndex = visibleChangeItems.findIndex((item) => item.path === anchorPath)
    const targetIndex = visibleChangeItems.findIndex((item) => item.path === targetPath)
    if (anchorIndex >= 0 && targetIndex >= 0) {
      const rangePaths = visibleChangeItems
        .slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
        .map((item) => item.path)
      return {
        paths: modifiers.toggle ? new Set([...currentPaths, ...rangePaths]) : new Set(rangePaths),
        anchorPath,
      }
    }
  }

  if (modifiers.toggle) {
    const next = new Set(currentPaths)
    if (next.has(targetPath)) {
      next.delete(targetPath)
    } else {
      next.add(targetPath)
    }
    return { paths: next, anchorPath: targetPath }
  }

  return { paths: new Set([targetPath]), anchorPath: targetPath }
}

export function deriveCommitPanelContextItems(
  changeItems: readonly WorkbenchGitChangeItem[],
  selectedPaths: ReadonlySet<string>,
  contextItem: WorkbenchGitChangeItem
): WorkbenchGitChangeItem[] {
  if (!selectedPaths.has(contextItem.path)) return [contextItem]
  return changeItems.filter((item) => selectedPaths.has(item.path))
}

export function deriveCommitPanelGroupContextItems(
  groupItems: readonly WorkbenchGitChangeItem[],
  selectedPaths: ReadonlySet<string>
): WorkbenchGitChangeItem[] {
  const selectedItems = groupItems.filter((item) => selectedPaths.has(item.path))
  return selectedItems.isEmpty ? [...groupItems] : selectedItems
}

export function resolveCommitPanelContextMenuCapabilities(
  targetKind: 'item' | 'group',
  contextItems: readonly WorkbenchGitChangeItem[]
): CommitPanelContextMenuCapabilities {
  return {
    showSingleFileActions: targetKind === 'item',
    showAddToVersionControl: contextItems.some((item) => item.group === 'untracked'),
  }
}

export function isCommitPanelEditableKeyboardTarget(
  tagName: string,
  isContentEditable: boolean
): boolean {
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || isContentEditable
}
