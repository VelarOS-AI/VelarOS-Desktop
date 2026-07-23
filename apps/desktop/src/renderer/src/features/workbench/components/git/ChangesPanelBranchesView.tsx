import { type FormEvent, memo, type ReactElement } from 'react'
import { GitBranchIcon } from '@phosphor-icons/react'

import type { SystemWorkspaceGitSummary, WorkspaceGitBranch } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'

import { ChangesPanelBranchBox } from '@/features/workbench/components/git/ChangesPanelBranchBox'
import { ChangesPanelBranchList } from '@/features/workbench/components/git/ChangesPanelBranchList'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelBranchesViewProps {
  t: WorkbenchI18nContextValue['t']
  branch: string
  status: Nullable<SystemWorkspaceGitSummary['status']>
  branches: WorkspaceGitBranch[]
  logBranch: string
  onSelectLogBranch: (name: string) => void
  branchOptions: Array<SelectOption<string>>
  isBranchBusy: boolean
  branchBlockedReason: Nullable<string>
  hasUnsavedOpenTabs: boolean
  newBranchName: string
  onNewBranchNameChange: (value: string) => void
  pendingBranchAction: Nullable<string>
  onCreateBranch: (event: FormEvent) => void
  onSwitchBranch: (branch: string) => void
}

export const ChangesPanelBranchesView = memo(function ChangesPanelBranchesView({
  t,
  branch,
  status,
  branches,
  logBranch,
  onSelectLogBranch,
  branchOptions,
  isBranchBusy,
  branchBlockedReason,
  hasUnsavedOpenTabs,
  newBranchName,
  onNewBranchNameChange,
  pendingBranchAction,
  onCreateBranch,
  onSwitchBranch,
}: ChangesPanelBranchesViewProps): ReactElement {
  return (
    <div className={styles.gitBranchesView}>
      <section className={styles.gitBranchesMain}>
        <div className={styles.gitBranchSummary}>
          <GitBranchIcon size={15} />
          <Text truncate>{branch}</Text>
          {!!status?.upstream && <small>{status.upstream}</small>}
        </div>
        <ChangesPanelBranchBox
          t={t}
          currentBranch={status?.branch}
          branchOptions={branchOptions}
          isBranchBusy={isBranchBusy}
          branchBlockedReason={branchBlockedReason}
          hasUnsavedOpenTabs={hasUnsavedOpenTabs}
          newBranchName={newBranchName}
          onNewBranchNameChange={onNewBranchNameChange}
          pendingBranchAction={pendingBranchAction}
          onCreateBranch={onCreateBranch}
          onSwitchBranch={onSwitchBranch}
        />
        <ChangesPanelBranchList
          t={t}
          branches={branches}
          logBranch={logBranch}
          onSelectLogBranch={onSelectLogBranch}
        />
      </section>
    </div>
  )
})
