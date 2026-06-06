import { Button } from '@velaros/ui/primitives/buttons/Button'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'
import type { ReactElement } from 'react'

import type { MessageKey } from '@/i18n'

export interface ComposerAddMenuFullAccessDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export function ComposerAddMenuFullAccessDialog({
  open,
  onOpenChange,
  onConfirm,
  t,
}: ComposerAddMenuFullAccessDialogProps): ReactElement {
  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('chat.composerPermissionFullAccessConfirmTitle')}
      description={t('chat.composerPermissionFullAccessConfirmDescription')}
      chroming="soft"
      size="md"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>
            {t('chat.composerPermissionFullAccessConfirmAction')}
          </Button>
        </>
      }
    >
      {null}
    </SettingsPanelDialog>
  )
}
