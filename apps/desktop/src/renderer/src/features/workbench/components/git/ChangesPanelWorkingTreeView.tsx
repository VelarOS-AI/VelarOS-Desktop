import { memo, type ReactElement } from 'react'
import { GitBranchIcon } from '@phosphor-icons/react'

import type { SystemWorkspaceGitSummary } from '@velaros/core/types'
import type { WorkspaceGitFileAction } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'
import type { WorkbenchGitDiffPreview } from '@velaros/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@velaros/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@velaros/workbench/models/git/workbenchGitModel'
import type { WorkbenchThemeId } from '@velaros/workbench/models/settings/workbenchPreferences'

import { ChangesPanelChangeGroups } from '@/features/workbench/components/git/ChangesPanelChangeGroups'
import { ChangesPanelFileDiffPreview } from '@/features/workbench/components/git/ChangesPanelFileDiffPreview'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelWorkingTreeViewProps {
  t: WorkbenchI18nContextValue['t']
  branch: string
  summary: Nullable<SystemWorkspaceGitSummary>
  status: Nullable<SystemWorkspaceGitSummary['status']>
  changeItems: WorkbenchGitChangeItem[]
  selectedItem: Nullable<WorkbenchGitChangeItem>
  pendingFileAction: Nullable<string>
  diffPreview: Nullable<WorkbenchGitDiffPreview>
  isLoadingDiff: boolean
  diffError: Nullable<string>
  diffRows: WorkbenchUnifiedDiffRow[]
  workbenchTheme: WorkbenchThemeId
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
  workbenchTheme,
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
            {!!summary?.lineStats.changedFiles && (
              <span className={styles.gitLineStats}>
                <Text>+{summary.lineStats.additions}</Text>
                <Text>-{summary.lineStats.deletions}</Text>
              </span>
            )}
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
        workbenchTheme={workbenchTheme}
      />
    </div>
  )
})
