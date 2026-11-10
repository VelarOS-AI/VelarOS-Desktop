// 配置副本创建新人员，明确保留独立且初始为空的记忆主体。
import { type ReactElement, useId, useState } from 'react'
import type { Person, PersonCloneRequest } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

interface PersonCloneDialogProps {
  person: Person
  creating: boolean
  error: Nullable<AppError>
  onClone(request: PersonCloneRequest): Promise<Nullable<Person>>
  onCreated(person: Person): void
  onClose(): void
}

export function PersonCloneDialog({
  person,
  creating,
  error,
  onClone,
  onCreated,
  onClose,
}: PersonCloneDialogProps): ReactElement {
  const { t, locale } = useI18n()
  const id = useId()
  const [name, setName] = useState('')
  const clone = async (): Promise<void> => {
    const created = await onClone({ sourcePersonId: person.id, name: name.trim() })
    if (created) onCreated(created)
  }
  return (
    <SettingsPanelDialog
      open
      size="md"
      title={t('people.copyConfigurationTitle')}
      description={t('people.copyConfigurationDescription')}
      onOpenChange={(open) => {
        if (!open && !creating) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={creating} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={creating || !name.trim()} onClick={() => void clone()}>
            {t(creating ? 'people.creating' : 'people.copyConfiguration')}
          </Button>
        </>
      }
    >
      <Stack gap="xs">
        {error && <p role="alert">{translateAppErrorMessage(locale, error)}</p>}
        <Label htmlFor={id}>{t('people.name')}</Label>
        <Input
          id={id}
          value={name}
          maxLength={80}
          disabled={creating}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          placeholder={t('people.namePlaceholder')}
        />
      </Stack>
    </SettingsPanelDialog>
  )
}
