import type { ReactElement } from 'react'
import type { Person } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { usePersonMutation } from './usePersonMutation'

export function PersonDeleteDialog({
  member,
  onClose,
  onRemoved,
}: {
  member: Person
  onClose(): void
  onRemoved(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const model = usePersonMutation<void>(onRemoved)
  return (
    <SettingsPanelDialog
      open
      size="md"
      chroming="soft"
      title={t('people.deleteMember')}
      description={t('people.deleteHint', { name: member.name })}
      onOpenChange={(open) => {
        if (!open && !model.busy) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={model.busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={model.busy}
            onClick={() =>
              void model.submit(() =>
                rendererIpc.people.deletePerson({
                  personId: member.id,
                  expectedRevision: member.revision ?? 0,
                })
              )
            }
          >
            {t('people.deleteMember')}
          </Button>
        </>
      }
    >
      {model.error && <p role="alert">{translateAppErrorMessage(locale, model.error)}</p>}
    </SettingsPanelDialog>
  )
}
