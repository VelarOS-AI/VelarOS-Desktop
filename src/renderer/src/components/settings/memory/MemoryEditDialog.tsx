import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, Textarea } from '@/components/ui'
import { useI18n, type MessageKey } from '@/i18n'
import type { MemoryDraft } from '@/components/business/memory'
import styles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'

interface MemoryEditDialogProps {
  open: boolean
  submitting: boolean
  draft: MemoryDraft
  draftKindOptions: Array<{ value: MemoryDraft['kind']; label: string }>
  dialogTitleKey: MessageKey
  dialogDescriptionKey: MessageKey
  dialogActionKey: MessageKey
  onOpenChange: (open: boolean) => void
  onDraftChange: (patch: Partial<MemoryDraft>) => void
  onSave: () => void
}

export function MemoryEditDialog({
  open,
  submitting,
  draft,
  draftKindOptions,
  dialogTitleKey,
  dialogDescriptionKey,
  dialogActionKey,
  onOpenChange,
  onDraftChange,
  onSave,
}: MemoryEditDialogProps): React.ReactElement {
  const { t } = useI18n()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.dialogContent}>
        <DialogHeader>
          <DialogTitle>{t(dialogTitleKey)}</DialogTitle>
          <DialogDescription>{t(dialogDescriptionKey)}</DialogDescription>
        </DialogHeader>

        <div className={styles.formGrid}>
          <div className={styles.formRow}>
            <label className={styles.formLabel}>{t('memory.fieldKind')}</label>
            <Select
              size="sm"
              value={draft.kind}
              options={draftKindOptions}
              onChange={(value) => onDraftChange({ kind: value })}
            />
          </div>

          <div className={styles.formRow}>
            <label className={styles.formLabel}>{t('memory.fieldTitle')}</label>
            <Input
              size="sm"
              value={draft.title}
              onChange={(event) => {
                onDraftChange({ title: event.target.value })
              }}
            />
          </div>

          <div className={styles.formRow}>
            <label className={styles.formLabel}>{t('memory.fieldSummary')}</label>
            <Textarea
              size="sm"
              rows={3}
              value={draft.summary}
              onChange={(event) => {
                onDraftChange({ summary: event.target.value })
              }}
            />
          </div>

          <div className={styles.formRow}>
            <label className={styles.formLabel}>{t('memory.fieldContent')}</label>
            <Textarea
              size="sm"
              rows={9}
              value={draft.content}
              onChange={(event) => {
                onDraftChange({ content: event.target.value })
              }}
            />
          </div>

          <div className={styles.formRow}>
            <label className={styles.formLabel}>{t('memory.fieldTags')}</label>
            <Input
              size="sm"
              value={draft.tagsText}
              placeholder={t('memory.fieldTagsHint')}
              onChange={(event) => {
                onDraftChange({ tagsText: event.target.value })
              }}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={submitting}
            onClick={onSave}
          >
            {t(dialogActionKey)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
