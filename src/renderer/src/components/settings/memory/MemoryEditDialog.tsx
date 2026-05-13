import type { ReactElement } from 'react'
import { Button, Input, Label, Select, SettingsPanelDialog, Stack, Textarea } from '@velaros/ui-foundation'
import { useI18n, type MessageKey } from '@/i18n'
import type { MemoryDraft } from '@components/business/memory'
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
}: MemoryEditDialogProps): ReactElement {
  const { t } = useI18n()

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(dialogTitleKey)}
      description={t(dialogDescriptionKey)}
      chroming="soft"
      size="lg"
      footer={
        <>
          
            <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button size="sm" disabled={submitting} onClick={onSave}>
            {t(dialogActionKey)}
          </Button>
        </>
      }
    >
      <Stack gap="lg" className={styles.editDialogStack}>
        <Stack gap="sm" className={styles.memoryFormField}>
          <Label htmlFor="memory-edit-kind">
            {t('memory.fieldKind')}
          </Label>
          <Select
            id="memory-edit-kind"
            size="sm"
            value={draft.kind}
            options={draftKindOptions}
            onChange={(value) => onDraftChange({ kind: value })}
          />
        </Stack>

        <Stack gap="sm" className={styles.memoryFormField}>
          <Label htmlFor="memory-edit-title">
            {t('memory.fieldTitle')}
          </Label>
          <Input
            id="memory-edit-title"
            size="sm"
            value={draft.title}
            onChange={(event) => {
              onDraftChange({ title: event.target.value })
            }}
          />
        </Stack>

        <Stack gap="sm" className={styles.memoryFormField}>
          <Label htmlFor="memory-edit-summary">
            {t('memory.fieldSummary')}
          </Label>
          <Textarea
            id="memory-edit-summary"
            size="sm"
            rows={3}
            value={draft.summary}
            onChange={(event) => {
              onDraftChange({ summary: event.target.value })
            }}
          />
        </Stack>

        <Stack gap="sm" className={styles.memoryFormField}>
          <Label htmlFor="memory-edit-content">
            {t('memory.fieldContent')}
          </Label>
          <Textarea
            id="memory-edit-content"
            size="sm"
            rows={9}
            value={draft.content}
            onChange={(event) => {
              onDraftChange({ content: event.target.value })
            }}
          />
        </Stack>

        <Stack gap="sm" className={styles.memoryFormField}>
          <Label htmlFor="memory-edit-tags">
            {t('memory.fieldTags')}
          </Label>
          <Input
            id="memory-edit-tags"
            size="sm"
            value={draft.tagsText}
            placeholder={t('memory.fieldTagsHint')}
            onChange={(event) => {
              onDraftChange({ tagsText: event.target.value })
            }}
          />
        </Stack>
      </Stack>
    </SettingsPanelDialog>
  )
}
