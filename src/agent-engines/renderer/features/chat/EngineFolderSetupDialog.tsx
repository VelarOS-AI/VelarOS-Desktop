import { type ReactElement, useEffect, useState } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import type { AgentEngineId } from '@velaros/ipc'

import { AgentEngineBrandIcon } from '@components/brand'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { getAgentEngineDisplayName } from '../../brand/agentEngineDisplayName'
import styles from '@/styles/features/chat/EngineFolderSetupDialog.module.css'

interface EngineFolderSetupDialogProps {
  engineId: AgentEngineId
  open: boolean
  onOpenChange(open: boolean): void
  onConfirm(workspaceRoot: string): Promise<void>
}

export function EngineFolderSetupDialog({
  engineId,
  open,
  onOpenChange,
  onConfirm,
}: EngineFolderSetupDialogProps): ReactElement {
  const { t } = useI18n()
  const [workspaceRoot, setWorkspaceRoot] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (!open) return
    setWorkspaceRoot('')
    setSubmitting(false)
    setErrorMessage('')
  }, [open])

  const chooseFolder = async (): Promise<void> => {
    setErrorMessage('')
    try {
      const selected = Result.unwrap(await rendererIpc.system.pickDirectory())
      if (selected?.trim()) setWorkspaceRoot(selected.trim())
    } catch (error) {
      setErrorMessage(AppError.getMessage(error) || t('workspace.operationFailed'))
    }
  }

  const submit = async (): Promise<void> => {
    if (!workspaceRoot || submitting) return
    setSubmitting(true)
    setErrorMessage('')
    try {
      await onConfirm(workspaceRoot)
      onOpenChange(false)
    } catch (error) {
      setErrorMessage(AppError.getMessage(error) || t('workspace.operationFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className={styles.dialog} showClose={!submitting}>
        <DialogHeader>
          <DialogTitle>
            {t('workspace.engineSetupTitle', { engine: getAgentEngineDisplayName(engineId) })}
          </DialogTitle>
          <DialogDescription>{t('workspace.engineSetupDescription')}</DialogDescription>
        </DialogHeader>

        <div className={styles.section}>
          <div className={styles.engineChoice} data-selected="true">
            <AgentEngineBrandIcon engineId={engineId} size={20} />
            <span>{getAgentEngineDisplayName(engineId)}</span>
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.label}>{t('workspace.engineFolderLabel')}</span>
          <button type="button" className={styles.folderChoice} onClick={() => void chooseFolder()}>
            <FolderOpenIcon size={20} weight="duotone" aria-hidden="true" />
            <span className={workspaceRoot ? styles.folderPath : styles.folderPlaceholder}>
              {workspaceRoot || t('workspace.engineChooseFolder')}
            </span>
          </button>
          <p className={styles.hint}>{t('workspace.engineBindingHint')}</p>
        </div>

        {errorMessage && (
          <p className={styles.error} role="alert">
            {errorMessage}
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!workspaceRoot || submitting} onClick={() => void submit()}>
            {submitting ? t('workspace.engineCreating') : t('workspace.engineCreate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
