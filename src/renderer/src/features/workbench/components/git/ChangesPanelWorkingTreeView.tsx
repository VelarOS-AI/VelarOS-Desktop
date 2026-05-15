import { memo, type ReactElement } from 'react'
import { GitBranchIcon } from '@phosphor-icons/react'

import { Paragraph, ScrollArea, Text } from '@velaros/ui-foundation'

import type { SystemWorkspaceGitSummary } from '@shared/types'
import type { WorkspaceGitFileAction } from '@shared/types'
import { ChangesPanelChangeGroups } from '@/features/workbench/components/git/ChangesPanelChangeGroups'
import { ChangesPanelFileDiffPreview } from '@/features/workbench/components/git/ChangesPanelFileDiffPreview'
import type { WorkbenchGitDiffPreview } from '@/features/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelWorkingTreeViewProps {
  t: I18nContextValue['t']
  branch: string
  summary: SystemWorkspaceGitSummary | null
  status: SystemWorkspaceGitSummary['status'] | null
  changeItems: WorkbenchGitChangeItem[]
  selectedItem: WorkbenchGitChangeItem | null
  pendingFileAction: string | null
  diffPreview: WorkbenchGitDiffPreview | null
  isLoadingDiff: boolean
  diffError: string | null
  diffRows: WorkbenchUnifiedDiffRow[]
  onOpenChange: (item: WorkbenchGitChangeItem) => void
  onFileAction: (item: WorkbenchGitChangeItem, action: WorkspaceGitFileAction) => void
}

export const ChangesPanelWorkingTreeView = memo(function ChangesPanelWorkingTreeView({
  t,
  branch,
  summary,
  status,
  changeItems,
  selectedItem,
  pendingFileAction,
  diffPreview,
  isLoadingDiff,
  diffError,
  diffRows,
  onOpenChange,
  onFileAction,
}: ChangesPanelWorkingTreeViewProps): ReactElement {
  return (
    <div className={styles.gitWorkingTreeView}>
      <ScrollArea className={styles.gitWorkingTreeList}>
        <div className={styles.gitSummaryPanel}>
          <div className={styles.gitBranchSummary}>
            <GitBranchIcon size={15} />
            <Text truncate>{branch}</Text>
            {summary?.lineStats.changedFiles ? (
              <span className={styles.gitLineStats}>
                <Text>+{summary.lineStats.additions}</Text>
                <Text>-{summary.lineStats.deletions}</Text>
              </span>
            ) : null}
          </div>
          {status?.isClean ? (
            <Paragraph spacing="none" tone="muted" className={styles.gitCleanState}>
              {t('workbench.gitClean')}
            </Paragraph>
          ) : (
            <ChangesPanelChangeGroups
              changeItems={changeItems}
              selectedItem={selectedItem}
              t={t}
              pendingFileAction={pendingFileAction}
              onOpenChange={onOpenChange}
              onFileAction={onFileAction}
            />
          )}
        </div>
      </ScrollArea>
      <ChangesPanelFileDiffPreview
        t={t}
        diffPreview={diffPreview}
        isLoadingDiff={isLoadingDiff}
        diffError={diffError}
        selectedItem={selectedItem}
        diffRows={diffRows}
      />
    </div>
  )
})
