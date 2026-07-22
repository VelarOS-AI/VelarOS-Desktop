import { type FormEvent, memo, type ReactElement } from 'react'
import { GitBranchIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelBranchBoxProps {
  t: WorkbenchI18nContextValue['t']
  currentBranch?: LooseOptional<string>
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

export const ChangesPanelBranchBox = memo(function ChangesPanelBranchBox({
  t,
  currentBranch,
  branchOptions,
  isBranchBusy,
  branchBlockedReason,
  hasUnsavedOpenTabs,
  newBranchName,
  onNewBranchNameChange,
  pendingBranchAction,
  onCreateBranch,
  onSwitchBranch,
}: ChangesPanelBranchBoxProps): ReactElement {
  return (
    <section className={styles.gitBranchBox}>
      <Select
        value={currentBranch}
        options={branchOptions}
        size="sm"
        disabled={!branchOptions.length || isBranchBusy || !!branchBlockedReason}
        placeholder={t('workbench.gitBranchSwitchPlaceholder')}
        onChange={(value) => void onSwitchBranch(value)}
      />
      <form className={styles.gitBranchCreateRow} onSubmit={(event) => void onCreateBranch(event)}>
        <Input
          size="sm"
          value={newBranchName}
          placeholder={t('workbench.gitBranchCreatePlaceholder')}
          disabled={isBranchBusy || hasUnsavedOpenTabs}
          onChange={(event) => onNewBranchNameChange(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={isBranchBusy || hasUnsavedOpenTabs || !newBranchName.trim()}
        >
          {pendingBranchAction === 'create' ? (
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
          ) : (
            <GitBranchIcon size={14} />
          )}
          {t('workbench.gitBranchCreate')}
        </Button>
      </form>
      {!!branchBlockedReason && (
        <Paragraph spacing="none" tone="muted" className={styles.gitBranchHint}>
          {branchBlockedReason}
        </Paragraph>
      )}
    </section>
  )
})
