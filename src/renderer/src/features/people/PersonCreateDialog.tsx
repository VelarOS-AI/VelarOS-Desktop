// 从系统或自定义模板创建独立人员；已有人员的配置始终只读。
import { type ReactElement, useId, useState } from 'react'
import type { Person, PersonCreateRequest, PersonTemplate, PersonTemplateId } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n/core/I18nContext'

import { PersonTemplateMessages } from './peoplePresentation'

interface PersonCreateDialogProps {
  templates: readonly PersonTemplate[]
  creating: boolean
  onCreate(request: PersonCreateRequest): Promise<Nullable<Person>>
  onCreated(person: Person): void
  onClose(): void
}

export function PersonCreateDialog({
  templates,
  creating,
  onCreate,
  onCreated,
  onClose,
}: PersonCreateDialogProps): ReactElement {
  const { t } = useI18n()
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
      description={t('people.createDescription')}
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
        <Stack gap="xs">
          <Label htmlFor={`${fieldId}-template`}>{t('people.template')}</Label>
          <Select<PersonTemplateId>
            id={`${fieldId}-template`}
            value={templateId}
            disabled={creating}
            onChange={setTemplateId}
            options={templates.map((item) => ({
              value: item.id,
              label: PersonTemplateMessages[item.id]
                ? t(PersonTemplateMessages[item.id]!.title)
                : item.name,
            }))}
          />
          <p>
            {PersonTemplateMessages[template.id]
              ? t(PersonTemplateMessages[template.id]!.description)
              : template.description}
          </p>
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
