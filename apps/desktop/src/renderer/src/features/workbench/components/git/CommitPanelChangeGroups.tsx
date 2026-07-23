import { type MouseEvent, type ReactElement, useState } from 'react'
import {
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  CrosshairIcon,
  GitDiffIcon,
  PlusCircleIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { getFilePresentationVariant } from '@velaros/ui/utils/filePresentation'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'
import {
  type CommitPanelGroupId,
  type CommitPanelSelectionModifiers,
  commitPanelStatusTitle,
  deriveCommitPanelContextItems,
  deriveCommitPanelGroupContextItems,
  resolveCommitPanelContextMenuCapabilities,
} from '@velaros/workbench/models/git/commitPanel.model'
import {
  getWorkbenchGitChangeDisplayPath,
  getWorkbenchGitChangeItemTone,
  type WorkbenchGitChangeItem,
} from '@velaros/workbench/models/git/workbenchGitModel'

import { WorkbenchContextMenu } from '@/features/workbench/components/chrome/WorkbenchContextMenu'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface CommitPanelLabeledGroup {
  id: CommitPanelGroupId
  label: string
  items: WorkbenchGitChangeItem[]
}

export interface CommitPanelChangeGroupsProps {
  t: WorkbenchI18nContextValue['t']
  commitGroups: readonly CommitPanelLabeledGroup[]
  expandedGroups: ReadonlySet<CommitPanelGroupId>
  selectedItem: Nullable<WorkbenchGitChangeItem>
  selectedCommitPaths: ReadonlySet<string>
  pendingFileAction: Nullable<string>
  hasUnsavedOpenTabs: boolean
  toggleGroup: (groupId: CommitPanelGroupId) => void
  toggleGroupSelection: (items: WorkbenchGitChangeItem[]) => void
  toggleFileSelection: (item: WorkbenchGitChangeItem) => void
  selectChange: (item: WorkbenchGitChangeItem, modifiers?: CommitPanelSelectionModifiers) => void
  selectChangeForContextMenu: (item: WorkbenchGitChangeItem) => void
  selectGroupForContextMenu: (items: WorkbenchGitChangeItem[]) => void
  openChangeDiff: (item: WorkbenchGitChangeItem) => void
  openChangeFile: (item: WorkbenchGitChangeItem) => void
  rollbackSingleChange: (item: WorkbenchGitChangeItem) => void | Promise<void>
  rollbackItems: (items: WorkbenchGitChangeItem[]) => void | Promise<void>
  addItemsToVersionControl: (items: WorkbenchGitChangeItem[]) => void | Promise<void>
  deleteItems: (items: WorkbenchGitChangeItem[]) => void | Promise<void>
}

type CommitPanelContextMenuTarget =
  | { kind: 'item'; item: WorkbenchGitChangeItem }
  | { kind: 'group'; group: CommitPanelLabeledGroup }

export function CommitPanelChangeGroups({
  t,
  commitGroups,
  expandedGroups,
  selectedItem,
  selectedCommitPaths,
  pendingFileAction,
  hasUnsavedOpenTabs,
  toggleGroup,
  toggleGroupSelection,
  toggleFileSelection,
  selectChange,
  selectChangeForContextMenu,
  selectGroupForContextMenu,
  openChangeDiff,
  openChangeFile,
  rollbackSingleChange,
  rollbackItems,
  addItemsToVersionControl,
  deleteItems,
}: CommitPanelChangeGroupsProps): ReactElement {
  const [contextMenu, setContextMenu] =
    useState<Nullable<{ x: number; y: number; target: CommitPanelContextMenuTarget }>>(null)
  const contextItems = (() => {
    if (!contextMenu) return []
    if (contextMenu.target.kind === 'item')
      return deriveCommitPanelContextItems(
        commitGroups.flatMap((group) => group.items),
        selectedCommitPaths,
        contextMenu.target.item
      )

    return deriveCommitPanelGroupContextItems(contextMenu.target.group.items, selectedCommitPaths)
  })()
  const contextPrimaryItem =
    contextMenu?.target.kind === 'item' ? contextMenu.target.item : contextItems[0]
  const contextMenuLabel =
    contextMenu?.target.kind === 'group'
      ? contextMenu.target.group.label
      : (contextMenu?.target.item.fileName ?? '')
  const contextMenuCapabilities = resolveCommitPanelContextMenuCapabilities(
    contextMenu?.target.kind ?? 'item',
    contextItems
  )

  function openItemContextMenu(item: WorkbenchGitChangeItem, event: MouseEvent<HTMLElement>): void {
    event.preventDefault()
    event.stopPropagation()
    selectChangeForContextMenu(item)
    setContextMenu({ x: event.clientX, y: event.clientY, target: { kind: 'item', item } })
  }

  function openGroupContextMenu(
    group: CommitPanelLabeledGroup,
    event: MouseEvent<HTMLElement>
  ): void {
    event.preventDefault()
    event.stopPropagation()
    selectGroupForContextMenu(group.items)
    setContextMenu({ x: event.clientX, y: event.clientY, target: { kind: 'group', group } })
  }

  return (
    <div className={styles.commitGroupList}>
      {commitGroups.map((group, index) => {
        const isExpanded = expandedGroups.has(group.id)
        const isSelected = group.items.some((item) => item.path === selectedItem?.path)
        const selectedGroupCount = group.items.filter((item) =>
          selectedCommitPaths.has(item.path)
        ).length
        const isGroupSelected = selectedGroupCount === group.items.length
        const isGroupPartial = selectedGroupCount > 0 && !isGroupSelected

        return (
          <section key={group.id} className={styles.commitGroup}>
            <div
              className={styles.commitGroupRow}
              data-active={isSelected}
              onContextMenu={(event) => openGroupContextMenu(group, event)}
            >
              <button
                type="button"
                className={styles.commitDisclosureButton}
                title={isExpanded ? t('workbench.treeCollapseAll') : t('workbench.treeExpandAll')}
                aria-label={
                  isExpanded ? t('workbench.treeCollapseAll') : t('workbench.treeExpandAll')
                }
                onClick={() => toggleGroup(group.id)}
              >
                {isExpanded ? <CaretDownIcon size={11} /> : <CaretRightIcon size={11} />}
              </button>
              <button
                type="button"
                className={styles.commitGroupCheckbox}
                title={group.label}
                aria-label={group.label}
                data-checked={isGroupSelected}
                data-partial={isGroupPartial}
                onClick={() => toggleGroupSelection(group.items)}
              >
                {isGroupSelected && <CheckIcon size={9} weight="bold" />}
              </button>
              <button
                type="button"
                className={styles.commitGroupMain}
                onClick={() => toggleGroup(group.id)}
              >
                <span className={styles.commitGroupTitle}>{group.label}</span>
                <span className={styles.commitGroupCount}>
                  {t('workbench.commitGroupFileCount', { count: group.items.length })}
                </span>
              </button>
            </div>
            {isExpanded && (
              <div className={styles.commitFileList}>
                {group.items.map((item) =>
                  renderCommitPanelFileRow({
                    styles,
                    item,
                    selectedItem,
                    selectedCommitPaths,
                    pendingFileAction,
                    hasUnsavedOpenTabs,
                    t,
                    toggleFileSelection,
                    selectChange,
                    openContextMenu: openItemContextMenu,
                    openChangeDiff,
                    openChangeFile,
                    rollbackSingleChange,
                  })
                )}
              </div>
            )}
            {index < commitGroups.length - 1 && (
              <span className={styles.commitGroupSpacer} aria-hidden="true" />
            )}
          </section>
        )
      })}
      {!!contextMenu && (
        <WorkbenchContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          ariaLabel={contextMenuLabel}
          onDismiss={() => setContextMenu(null)}
          items={[
            ...(contextMenuCapabilities.showSingleFileActions
              ? [
                  {
                    id: 'jump-to-source',
                    label: t('workbench.gitJumpToSource'),
                    icon: <CrosshairIcon size={14} />,
                    onSelect: () => contextPrimaryItem && openChangeFile(contextPrimaryItem),
                  },
                ]
              : []),
            ...(contextMenuCapabilities.showAddToVersionControl
              ? [
                  {
                    id: 'add-to-version-control',
                    label: t('workbench.gitAddToVersionControl'),
                    icon: <PlusCircleIcon size={14} />,
                    disabled: !!pendingFileAction,
                    onSelect: () => addItemsToVersionControl(contextItems),
                  },
                ]
              : []),
            {
              id: 'rollback',
              label: t('workbench.gitRollback'),
              icon: <ClockCounterClockwiseIcon size={14} />,
              disabled: !!pendingFileAction || hasUnsavedOpenTabs,
              onSelect: () => rollbackItems(contextItems),
            },
            ...(contextMenuCapabilities.showSingleFileActions
              ? [
                  {
                    id: 'show-diff',
                    label: t('workbench.gitShowDiff'),
                    icon: <GitDiffIcon size={14} />,
                    onSelect: () => contextPrimaryItem && openChangeDiff(contextPrimaryItem),
                  },
                ]
              : []),
            {
              id: 'delete',
              label: t('workbench.deleteEntry'),
              icon: <TrashIcon size={14} />,
              separatorBefore: true,
              disabled:
                !!pendingFileAction ||
                hasUnsavedOpenTabs ||
                contextItems.every(
                  (item) => item.indexStatus === 'D' || item.workTreeStatus === 'D'
                ),
              onSelect: () => deleteItems(contextItems),
            },
          ]}
        />
      )}
    </div>
  )
}

function renderCommitPanelFileRow({
  styles: sheet,
  item,
  selectedItem,
  selectedCommitPaths,
  pendingFileAction,
  hasUnsavedOpenTabs,
  t,
  toggleFileSelection,
  selectChange,
  openContextMenu,
  openChangeDiff,
  openChangeFile,
  rollbackSingleChange,
}: {
  styles: typeof styles
  item: WorkbenchGitChangeItem
  selectedItem: Nullable<WorkbenchGitChangeItem>
  selectedCommitPaths: ReadonlySet<string>
  pendingFileAction: Nullable<string>
  hasUnsavedOpenTabs: boolean
  t: WorkbenchI18nContextValue['t']
  toggleFileSelection: (item: WorkbenchGitChangeItem) => void
  selectChange: (item: WorkbenchGitChangeItem, modifiers?: CommitPanelSelectionModifiers) => void
  openContextMenu: (item: WorkbenchGitChangeItem, event: MouseEvent<HTMLElement>) => void
  openChangeDiff: (item: WorkbenchGitChangeItem) => void
  openChangeFile: (item: WorkbenchGitChangeItem) => void
  rollbackSingleChange: (item: WorkbenchGitChangeItem) => void | Promise<void>
}): ReactElement {
  const fileKind = getFilePresentationVariant({ fileName: item.fileName })
  const isSelectedForCommit = selectedCommitPaths.has(item.path)
  const displayPath = getWorkbenchGitChangeDisplayPath(item)

  return (
    <div
      key={`${item.group}:${item.path}:${item.statusCode}`}
      className={sheet.commitFileRow}
      data-git-tone={getWorkbenchGitChangeItemTone(item)}
      data-active={selectedItem?.path === item.path}
      data-selected={isSelectedForCommit}
      title={commitPanelStatusTitle(item)}
      onContextMenu={(event) => openContextMenu(item, event)}
    >
      <button
        type="button"
        className={sheet.commitFileCheckbox}
        title={displayPath}
        aria-label={displayPath}
        data-checked={isSelectedForCommit}
        onClick={() => toggleFileSelection(item)}
      >
        {isSelectedForCommit && <CheckIcon size={9} weight="bold" />}
      </button>
      <button
        type="button"
        className={sheet.commitFileMain}
        onClick={(event) =>
          selectChange(item, {
            toggle: event.metaKey || event.ctrlKey,
            range: event.shiftKey,
          })
        }
        onDoubleClick={() => openChangeDiff(item)}
      >
        <span className={sheet.commitFileIcon} data-kind={fileKind}>
          <FileTypeIcon fileName={item.fileName} size={14} />
        </span>
        <span className={sheet.commitFileName}>{item.fileName}</span>
        <span className={sheet.commitFilePath}>{displayPath}</span>
      </button>
      <span className={sheet.commitFileStatus}>{item.statusCode}</span>
      <button
        type="button"
        className={sheet.commitFileRollbackButton}
        title={t('workbench.gitRollback')}
        aria-label={t('workbench.gitRollback')}
        disabled={!!pendingFileAction || hasUnsavedOpenTabs}
        onClick={() => void rollbackSingleChange(item)}
      >
        {pendingFileAction === `discard:${item.path}` ? (
          <SpinnerGapIcon size={12} className={sheet.spinIcon} />
        ) : (
          <ClockCounterClockwiseIcon size={12} />
        )}
      </button>
      <button
        type="button"
        className={sheet.commitFileLocateButton}
        title={t('workbench.openChangedFile')}
        aria-label={t('workbench.openChangedFile')}
        onClick={() => openChangeFile(item)}
      >
        <CrosshairIcon size={12} />
      </button>
    </div>
  )
}
