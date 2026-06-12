import { type ReactElement } from 'react'
import {
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  CrosshairIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { getFilePresentationVariant } from '@velaros/ui/utils/filePresentation'

import {
  type CommitPanelGroupId,
  commitPanelStatusTitle,
} from '@/features/workbench/models/git/commitPanel.model'
import {
  getWorkbenchGitChangeDisplayPath,
  getWorkbenchGitChangeItemTone,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'
import type { I18nContextValue } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface CommitPanelLabeledGroup {
  id: CommitPanelGroupId
  label: string
  items: WorkbenchGitChangeItem[]
}

export interface CommitPanelChangeGroupsProps {
  t: I18nContextValue['t']
  commitGroups: readonly CommitPanelLabeledGroup[]
  expandedGroups: ReadonlySet<CommitPanelGroupId>
  selectedItem: Nullable<WorkbenchGitChangeItem>
  selectedCommitPaths: ReadonlySet<string>
  pendingFileAction: Nullable<string>
  hasUnsavedOpenTabs: boolean
  toggleGroup: (groupId: CommitPanelGroupId) => void
  toggleGroupSelection: (items: WorkbenchGitChangeItem[]) => void
  toggleFileSelection: (item: WorkbenchGitChangeItem) => void
  selectChange: (item: WorkbenchGitChangeItem) => void
  openChangeDiff: (item: WorkbenchGitChangeItem) => void
  openChangeFile: (item: WorkbenchGitChangeItem) => void
  rollbackSingleChange: (item: WorkbenchGitChangeItem) => void | Promise<void>
}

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
  openChangeDiff,
  openChangeFile,
  rollbackSingleChange,
}: CommitPanelChangeGroupsProps): ReactElement {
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
            <div className={styles.commitGroupRow} data-active={isSelected ? 'true' : 'false'}>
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
                data-checked={isGroupSelected ? 'true' : 'false'}
                data-partial={isGroupPartial ? 'true' : 'false'}
                onClick={() => toggleGroupSelection(group.items)}
              >
                {isGroupSelected ? <CheckIcon size={9} weight="bold" /> : null}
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
            {isExpanded ? (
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
                    openChangeDiff,
                    openChangeFile,
                    rollbackSingleChange,
                  })
                )}
              </div>
            ) : null}
            {index < commitGroups.length - 1 ? (
              <span className={styles.commitGroupSpacer} aria-hidden="true" />
            ) : null}
          </section>
        )
      })}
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
  t: I18nContextValue['t']
  toggleFileSelection: (item: WorkbenchGitChangeItem) => void
  selectChange: (item: WorkbenchGitChangeItem) => void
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
      data-active={selectedItem?.path === item.path ? 'true' : 'false'}
      data-selected={isSelectedForCommit ? 'true' : 'false'}
      title={commitPanelStatusTitle(item)}
    >
      <button
        type="button"
        className={sheet.commitFileCheckbox}
        title={displayPath}
        aria-label={displayPath}
        data-checked={isSelectedForCommit ? 'true' : 'false'}
        onClick={() => toggleFileSelection(item)}
      >
        {isSelectedForCommit ? <CheckIcon size={9} weight="bold" /> : null}
      </button>
      <button
        type="button"
        className={sheet.commitFileMain}
        onClick={() => selectChange(item)}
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
