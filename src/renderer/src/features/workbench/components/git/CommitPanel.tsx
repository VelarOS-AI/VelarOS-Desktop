import { type ReactElement } from 'react'

import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { CommitPanelActions } from '@/features/workbench/components/git/CommitPanelActions'
import { CommitPanelChangeGroups } from '@/features/workbench/components/git/CommitPanelChangeGroups'
import type { WorkbenchGitPanelSessionProps } from '@/features/workbench/components/git/workbenchGitPanelProps'
import { useWorkbenchCommitPanel } from '@/features/workbench/hooks/useWorkbenchCommitPanel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface CommitPanelProps {
  git: WorkbenchGitPanelSessionProps
  onOpenDiff: (item: WorkbenchGitChangeItem) => void
  onOpenFile: (path: string) => Promise<void> | void
  onDeleteFiles: (items: WorkbenchGitChangeItem[]) => Promise<void> | void
}

export function CommitPanel(props: CommitPanelProps): ReactElement {
  const vm = useWorkbenchCommitPanel(props)

  return (
    <section className={styles.commitToolPanel} onKeyDown={vm.handleCommitPanelKeyDown}>
      <div className={styles.panelHeader}>
        <div className={styles.panelTitleGroup}>
          <div className={styles.commitPanelTitleRow}>
            <span className={styles.panelTitle}>{vm.t('workbench.commitToolWindow')}</span>
            {!!vm.status?.changedFiles && (
              <span
                className={styles.commitPanelCountBadge}
                title={vm.t('workbench.gitCommitFileCount', { count: vm.status.changedFiles })}
              >
                {vm.status.changedFiles}
              </span>
            )}
          </div>
        </div>
      </div>
      {!vm.summary?.repository ? (
        <p className={styles.panelEmpty}>
          {vm.isLoading
            ? vm.t('workbench.gitLoading')
            : vm.error || vm.t('workbench.gitNoRepository')}
        </p>
      ) : (
        <>
          <div className={styles.commitListPane} tabIndex={0}>
            <ScrollArea className={styles.commitChangeScroll}>
              <div className={styles.commitChangeContent}>
                {vm.status?.isClean ? (
                  <p className={styles.gitCleanState}>{vm.t('workbench.gitClean')}</p>
                ) : (
                  <CommitPanelChangeGroups
                    t={vm.t}
                    commitGroups={vm.commitGroups}
                    expandedGroups={vm.expandedGroups}
                    selectedItem={vm.selectedItem}
                    selectedCommitPaths={vm.selectedCommitPaths}
                    pendingFileAction={vm.pendingFileAction}
                    hasUnsavedOpenTabs={vm.hasUnsavedOpenTabs}
                    toggleGroup={vm.toggleGroup}
                    toggleGroupSelection={vm.toggleGroupSelection}
                    toggleFileSelection={vm.toggleFileSelection}
                    selectChange={vm.selectChange}
                    selectChangeForContextMenu={vm.selectChangeForContextMenu}
                    selectGroupForContextMenu={vm.selectGroupForContextMenu}
                    openChangeDiff={vm.openChangeDiff}
                    openChangeFile={vm.openChangeFile}
                    rollbackSingleChange={vm.rollbackSingleChange}
                    rollbackItems={vm.rollbackItems}
                    addItemsToVersionControl={vm.addItemsToVersionControl}
                    deleteItems={vm.deleteItems}
                  />
                )}
              </div>
            </ScrollArea>
          </div>
          <form className={styles.commitForm}>
            <Textarea
              className={styles.gitCommitInput}
              variant="ghost"
              size="sm"
              rows={6}
              value={vm.commitMessage}
              placeholder={vm.commitDraft || vm.t('workbench.gitCommitPlaceholder')}
              disabled={vm.isCommitting}
              onChange={(event) => vm.setCommitMessage(event.target.value)}
            />
            {vm.hasUnsavedOpenTabs && (
              <p className={styles.gitCommitWarning}>
                {vm.t('workbench.gitUnsavedBlockedDescription')}
              </p>
            )}
            <CommitPanelActions
              t={vm.t}
              summary={vm.summary}
              status={vm.status}
              isCommitting={vm.isCommitting}
              commitAction={vm.commitAction}
              isGeneratingCommitMessage={vm.isGeneratingCommitMessage}
              hasUnsavedOpenTabs={vm.hasUnsavedOpenTabs}
              pendingFileAction={vm.pendingFileAction}
              rollbackTargetItemsLength={vm.rollbackTargetItems.length}
              rollbackChanges={vm.rollbackChanges}
              commitChanges={vm.commitChanges}
              pushChanges={vm.pushChanges}
              generateCommitMessage={vm.generateCommitMessage}
            />
          </form>
        </>
      )}
    </section>
  )
}
