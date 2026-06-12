import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'

type MemoryDeleteDialogProps =
  | {
      mode: 'single'
      open: boolean
      memoryTitle: string
      submitting: boolean
      onOpenChange: (open: boolean) => void
      onConfirm: () => void
    }
  | {
      mode: 'batch'
      open: boolean
      count: number
      submitting: boolean
      onOpenChange: (open: boolean) => void
      onConfirm: () => void
    }

export function MemoryDeleteDialog(props: MemoryDeleteDialogProps): ReactElement {
  const { t } = useI18n()
  const { open, submitting, onOpenChange, onConfirm } = props

  const title =
    props.mode === 'single'
      ? t('memory.deleteDialogTitle', { title: props.memoryTitle })
      : t('memory.deleteBatchTitle', { count: props.count })

  const description =
    props.mode === 'single'
      ? t('memory.deleteDialogDescription')
      : t('memory.deleteBatchDescription')

  const confirmDisabled = submitting || (props.mode === 'batch' && props.count === 0)

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      chroming="soft"
      size="md"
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
          <Button variant="destructive" size="sm" disabled={confirmDisabled} onClick={onConfirm}>
            {t('memory.deleteConfirmAction')}
          </Button>
        </>
      }
    >
      {null}
    </SettingsPanelDialog>
  )
}
