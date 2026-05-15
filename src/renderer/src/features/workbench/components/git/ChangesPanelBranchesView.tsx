import { type FormEvent, memo, type ReactElement } from 'react'
import { GitBranchIcon } from '@phosphor-icons/react'

import type { SelectOption } from '@velaros/ui-foundation'
import { Text } from '@velaros/ui-foundation'

import type { SystemWorkspaceGitSummary, WorkspaceGitBranch } from '@shared/types'
import { ChangesPanelBranchBox } from '@/features/workbench/components/git/ChangesPanelBranchBox'
import { ChangesPanelBranchList } from '@/features/workbench/components/git/ChangesPanelBranchList'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelBranchesViewProps {
  t: I18nContextValue['t']
  branch: string
  status: SystemWorkspaceGitSummary['status'] | null
  branches: WorkspaceGitBranch[]
  logBranch: string
  onSelectLogBranch: (name: string) => void
  branchOptions: Array<SelectOption<string>>
  isBranchBusy: boolean
  branchBlockedReason: string | null
  hasUnsavedOpenTabs: boolean
  newBranchName: string
  onNewBranchNameChange: (value: string) => void
  pendingBranchAction: string | null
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
          {status?.upstream ? <small>{status.upstream}</small> : null}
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
