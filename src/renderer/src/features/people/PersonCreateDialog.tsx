// 人员创建只选择通用模板与姓名，目录负责提供模板名称和职责。
import { type ReactElement, useId, useState } from 'react'
import type { Person, PersonCreateRequest, PersonTemplate, PersonTemplateId } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

interface PersonCreateDialogProps {
  templates: readonly PersonTemplate[]
  creating: boolean
  error: Nullable<AppError>
  onCreate(request: PersonCreateRequest): Promise<Nullable<Person>>
  onCreated(person: Person): void
  onClose(): void
}

export function PersonCreateDialog({
  templates,
  creating,
  error,
  onCreate,
  onCreated,
  onClose,
}: PersonCreateDialogProps): ReactElement {
  const { t, locale } = useI18n()
  const fieldId = useId()
  const [templateId, setTemplateId] = useState<PersonTemplateId>(templates[0]!.id)
  const [name, setName] = useState('')
  const template = templates.find((candidate) => candidate.id === templateId)!
  const create = async (): Promise<void> => {
    const person = await onCreate({ templateId, name: name.trim() })
    if (person) onCreated(person)
  }

  return (
    <SettingsPanelDialog
      open
      onOpenChange={(open) => {
        if (!open && !creating) onClose()
      }}
      title={t('people.createTitle')}
      size="md"
      footer={
        <>
          <Button variant="outline" disabled={creating} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={creating || !name.trim()} onClick={() => void create()}>
            {t(creating ? 'people.creating' : 'people.create')}
          </Button>
        </>
      }
    >
      <Stack gap="lg">
        {error && <p role="alert">{translateAppErrorMessage(locale, error)}</p>}
        <Stack gap="xs">
          <Label htmlFor={`${fieldId}-template`}>{t('people.template')}</Label>
          <Select<PersonTemplateId>
            id={`${fieldId}-template`}
            value={templateId}
            disabled={creating}
            onChange={setTemplateId}
            options={templates.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
          />
          <p>{template.description}</p>
        </Stack>
        <Stack gap="xs">
          <Label htmlFor={`${fieldId}-name`}>{t('people.name')}</Label>
          <Input
            id={`${fieldId}-name`}
            value={name}
            maxLength={80}
            autoComplete="off"
            disabled={creating}
            placeholder={t('people.namePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </Stack>
      </Stack>
    </SettingsPanelDialog>
  )
}
