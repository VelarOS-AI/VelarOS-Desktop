import { type FormEvent, type ReactElement, useEffect, useId, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Label } from '@velaros/ui/primitives/display/Label'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@velaros/ui/primitives/overlays/Dialog'

import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchNameDialog.module.css'

export type ChatBranchNameDialogMode = 'create' | 'rename'

interface ChatBranchNameDialogProps {
  open: boolean
  mode: ChatBranchNameDialogMode
  initialName?: string
  onOpenChange: (open: boolean) => void
  onSubmit: (name: string) => void | Promise<void>
}

function normalizeBranchName(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function ChatBranchNameDialog({
  open,
  mode,
  initialName = '',
  onOpenChange,
  onSubmit,
}: ChatBranchNameDialogProps): ReactElement {
  const { t } = useI18n()
  const inputId = useId()
  const [draft, setDraft] = useState(initialName)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<Nullable<string>>(null)
  const normalized = normalizeBranchName(draft)
  const validationError = normalized.isBlank ? t('chat.branchNameRequired') : null
  const visibleError = submitError ?? validationError

  useEffect(() => {
    if (open) {
      setDraft(initialName)
      setSubmitError(null)
    }
  }, [initialName, open])

  const handleSubmit = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault()
    if (submitting || normalized.isBlank) return

    try {
      setSubmitting(true)
      setSubmitError(null)
      await onSubmit(normalized)
      onOpenChange(false)
    } catch (error) {
      setSubmitError(AppError.getMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) {
          onOpenChange(nextOpen)
        }
      }}
    >
      <DialogContent
        className={styles.dialog}
        showClose={!submitting}
        onInteractOutside={(event) => {
          if (submitting) {
            event.preventDefault()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className={styles.title}>
            {mode === 'rename' ? t('chat.branchNamePromptRename') : t('chat.branchNamePromptCreate')}
          </DialogTitle>
        </DialogHeader>

        <form className={styles.form} onSubmit={(event) => void handleSubmit(event)}>
          <Label className={styles.label} htmlFor={inputId}>
            {t('chat.branchNamePrompt')}
          </Label>
          <Input
            id={inputId}
            autoFocus
            size="sm"
            value={draft}
            disabled={submitting}
            placeholder={t('chat.branchNamePromptPlaceholder')}
            aria-invalid={!!visibleError}
            onChange={(event) => {
              setDraft(event.target.value)
              setSubmitError(null)
            }}
          />
          <p className={styles.hint}>{visibleError ?? '\u00a0'}</p>
        </form>

        <DialogFooter className={styles.footer}>
          <Button variant="outline" size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={submitting || normalized.isBlank}
            onClick={() => void handleSubmit()}
          >
            {mode === 'rename' ? t('chat.branchRename') : t('chat.branchCreate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
