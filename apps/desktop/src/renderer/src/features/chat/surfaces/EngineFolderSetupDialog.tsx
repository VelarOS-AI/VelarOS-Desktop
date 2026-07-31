import { type ReactElement, useEffect, useState } from 'react'
import { CheckCircleIcon, FolderOpenIcon, RobotIcon } from '@phosphor-icons/react'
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

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/EngineFolderSetupDialog.module.css'

interface EngineFolderSetupDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  onConfirm(engineId: AgentEngineId, workspaceRoot: string): Promise<void>
}

const EngineChoices: ReadonlyArray<{ id: AgentEngineId; name: string }> = [
  { id: 'codex', name: 'Codex' },
  { id: 'claude-code', name: 'Claude Code' },
]

export function EngineFolderSetupDialog({
  open,
  onOpenChange,
  onConfirm,
}: EngineFolderSetupDialogProps): ReactElement {
  const { t } = useI18n()
  const [engineId, setEngineId] = useState<AgentEngineId>('codex')
  const [workspaceRoot, setWorkspaceRoot] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (!open) return
    setEngineId('codex')
    setWorkspaceRoot('')
    setSubmitting(false)
    setErrorMessage('')
  }, [open])

  const chooseFolder = async (): Promise<void> => {
    setErrorMessage('')
    try {
      const selected = Result.unwrap(await rendererIpc.workspace.pickDirectory())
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
      await onConfirm(engineId, workspaceRoot)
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
          <DialogTitle>{t('workspace.engineSetupTitle')}</DialogTitle>
          <DialogDescription>{t('workspace.engineSetupDescription')}</DialogDescription>
        </DialogHeader>

        <div className={styles.section}>
          <span className={styles.label}>{t('workspace.engineSelectLabel')}</span>
          <div className={styles.engineGrid}>
            {EngineChoices.map((engine) => {
              const selected = engine.id === engineId
              return (
                <button
                  key={engine.id}
                  type="button"
                  className={styles.engineChoice}
                  data-selected={selected}
                  aria-pressed={selected}
                  onClick={() => {
                    setEngineId(engine.id)
                    setErrorMessage('')
                  }}
                >
                  <RobotIcon size={20} weight="duotone" aria-hidden="true" />
                  <span>{engine.name}</span>
                  {selected && (
                    <CheckCircleIcon
                      className={styles.check}
                      size={18}
                      weight="fill"
                      aria-hidden="true"
                    />
                  )}
                </button>
              )
            })}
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
