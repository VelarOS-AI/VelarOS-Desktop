import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import type { WorkspaceGitBranch } from '@velaros-ai/workspace/contracts'
import type { ReactElement } from 'react'

import { type SystemWorkspaceGitSummary } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import styles from '@/styles/components/business/git/WorkspaceGitControl.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorkspaceGitCreateBranchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  newBranchName: string
  onNewBranchNameChange: (name: string) => void
  branches: WorkspaceGitBranch[]
  status: SystemWorkspaceGitSummary['status']
  isBusy: boolean
  isCreatingBranch: boolean
  isSwitching: boolean
  onConfirm: (
    checkout: boolean,
    branches: WorkspaceGitBranch[],
    status: SystemWorkspaceGitSummary['status']
  ) => void
}

export function WorkspaceGitCreateBranchDialog({
  open,
  onOpenChange,
  newBranchName,
  onNewBranchNameChange,
  branches,
  status,
  isBusy,
  isCreatingBranch,
  isSwitching,
  onConfirm,
}: WorkspaceGitCreateBranchDialogProps): ReactElement {
  const { t } = useI18n()
  const trimmed = newBranchName.trim()
  const createBranchError = !trimmed
    ? t('topBar.gitCreateBranchNameRequired')
    : trimmed.endsWith('/')
      ? t('topBar.gitCreateBranchCannotEndSlash')
      : trimmed.startsWith('-')
        ? t('topBar.gitCreateBranchCannotStartDash')
        : branches.some((b) => b.name === trimmed)
          ? t('topBar.gitCreateBranchExists')
          : null
  const canConfirm = !isBusy && !createBranchError

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isBusy) onOpenChange(nextOpen)
      }}
    >
      <DialogContent className={styles.gitCreateDialog} showClose={!isBusy}>
        <DialogHeader>
          <DialogTitle className={styles.gitCreateTitle}>
            {t('topBar.gitCreateDialogTitle')}
          </DialogTitle>
        </DialogHeader>

        <div className={styles.gitCreateForm}>
          <Label className={styles.gitCreateLabel} htmlFor="git-create-branch-name">
            {t('topBar.gitCreateBranchName')}
          </Label>
          <Input
            id="git-create-branch-name"
            autoFocus
            size="sm"
            className={cx('gitCreateInput', createBranchError ? 'gitCreateInputError' : false)}
            value={newBranchName}
            disabled={isBusy}
            aria-invalid={!!createBranchError}
            onChange={(e) => onNewBranchNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
          <p className={cx('gitCreateHint', createBranchError ? 'gitCreateHintError' : false)}>
            {createBranchError ?? t('topBar.gitCreateBranchHint')}
          </p>
        </div>

        <DialogFooter className={styles.gitCreateFooter}>
          <Button
            variant="outline"
            className={cx('gitCreateConfirmButton', 'gitCreateSecondaryButton')}
            disabled={!canConfirm}
            onClick={() => onConfirm(false, branches, status)}
          >
            {isCreatingBranch ? t('topBar.gitCreatePending') : t('topBar.gitCreateConfirm')}
          </Button>
          <Button
            className={styles.gitCreateConfirmButton}
            disabled={!canConfirm}
            onClick={() => onConfirm(true, branches, status)}
          >
            {isSwitching ? t('topBar.gitSwitchPending') : t('topBar.gitCreateAndCheckoutConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
