// 模板编辑只保存未来人员的创建配置，能力引用复用当前 Feature 目录。
import { type ReactElement, useId, useState } from 'react'
import type { PersonTemplate, PersonTemplateSaveRequest } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { AppError } from '@velaros-ai/velaros/core/error'

import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { PersonToolMessages } from './peoplePresentation'

import styles from '@/styles/pages/PeoplePage.module.css'

interface PersonTemplateDialogProps {
  template: Nullable<PersonTemplate>
  saving: boolean
  error: Nullable<AppError>
  onSave(request: PersonTemplateSaveRequest): Promise<Nullable<PersonTemplate>>
  onClose(): void
}

const cx = StyleUtils.bindCx(styles)

export function PersonTemplateDialog({
  template,
  saving,
  error,
  onSave,
  onClose,
}: PersonTemplateDialogProps): ReactElement {
  const { t, locale } = useI18n()
  const id = useId()
  const catalog = useFeatureCatalog()
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [category, setCategory] = useState(template?.categoryPath.join(' / ') ?? '')
  const [tags, setTags] = useState(template?.tags.join(', ') ?? '')
  const [instructions, setInstructions] = useState(template?.configuration.instructions ?? '')
  const [responseStyle, setResponseStyle] = useState<'concise' | 'detailed'>(
    template?.configuration.preferences.responseStyle ?? 'concise'
  )
  const [capabilities, setCapabilities] = useState<string[]>([
    ...(template?.configuration.capabilities ?? []),
  ])
  const [tools, setTools] = useState<string[]>([...(template?.configuration.tools ?? [])])
  const availableFeatures = catalog.features.filter(
    (feature) => feature.installed && feature.enabled
  )
  const missingReferences = capabilities.filter(
    (reference) => !availableFeatures.some((feature) => feature.id === reference)
  )
  const save = async (): Promise<void> => {
    const saved = await onSave({
      id: template?.id ?? null,
      expectedVersion: template?.version ?? 0,
      name: name.trim(),
      description: description.trim(),
      categoryPath: category
        .split('/')
        .map((part) => part.trim())
        .filter(Boolean),
      tags: [
        ...new Set(
          tags
            .split(/[,，\n]/u)
            .map((part) => part.trim())
            .filter(Boolean)
        ),
      ],
      configuration: {
        instructions: instructions.trim(),
        preferences: { responseStyle, language: 'auto' },
        capabilities,
        tools,
      },
    })
    if (saved) onClose()
  }
  return (
    <SettingsPanelDialog
      open
      size="lg"
      title={t(template ? 'people.editTemplate' : 'people.createTemplate')}
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={saving || !name.trim() || !description.trim() || !instructions.trim()}
            onClick={() => void save()}
          >
            {t(saving ? 'people.savingTemplate' : 'people.saveTemplate')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        {error && <p role="alert">{translateAppErrorMessage(locale, error)}</p>}
        <Stack gap="xs">
          <Label htmlFor={`${id}-name`}>{t('people.templateName')}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={80}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor={`${id}-description`}>{t('people.templateDescription')}</Label>
          <Textarea
            id={`${id}-description`}
            rows={2}
            value={description}
            maxLength={2000}
            disabled={saving}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor={`${id}-instructions`}>{t('people.instructions')}</Label>
          <Textarea
            id={`${id}-instructions`}
            rows={6}
            value={instructions}
            maxLength={32000}
            disabled={saving}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </Stack>
        <details className={cx('advanced')}>
          <summary className={cx('advancedSummary')}>{t('people.configuration')}</summary>
          <div className={cx('advancedContent')}>
            <div className={cx('formGrid')}>
              <Stack gap="xs">
                <Label htmlFor={`${id}-category`}>{t('people.categoryPath')}</Label>
                <Input
                  id={`${id}-category`}
                  value={category}
                  disabled={saving}
                  onChange={(event) => setCategory(event.target.value)}
                />
              </Stack>
              <Stack gap="xs">
                <Label htmlFor={`${id}-tags`}>{t('people.skillTags')}</Label>
                <Input
                  id={`${id}-tags`}
                  value={tags}
                  disabled={saving}
                  onChange={(event) => setTags(event.target.value)}
                />
              </Stack>
            </div>
            <Stack gap="xs">
              <Label htmlFor={`${id}-response`}>{t('people.responseStyle')}</Label>
              <Select<'concise' | 'detailed'>
                id={`${id}-response`}
                value={responseStyle}
                disabled={saving}
                onChange={setResponseStyle}
                options={[
                  { value: 'concise', label: t('people.concise') },
                  { value: 'detailed', label: t('people.detailed') },
                ]}
              />
            </Stack>
            <SettingsSection title={t('people.capabilities')}>
              <SettingsCard>
                {!availableFeatures.length && !missingReferences.length && (
                  <SettingsRow title={t('people.noAvailableCapabilities')} />
                )}
                {availableFeatures.map((feature) => (
                  <SettingsRow
                    key={feature.id}
                    title={feature.name}
                    action={
                      <Switch
                        checked={capabilities.includes(feature.id)}
                        disabled={saving}
                        aria-label={feature.name}
                        onCheckedChange={(checked) =>
                          setCapabilities((current) =>
                            checked
                              ? [...current, feature.id]
                              : current.filter((item) => item !== feature.id)
                          )
                        }
                      />
                    }
                  />
                ))}
                {missingReferences.map((reference) => (
                  <SettingsRow
                    key={reference}
                    title={reference}
                    description={t('people.unavailableCapability')}
                    action={
                      <Switch
                        checked
                        disabled={saving}
                        aria-label={reference}
                        onCheckedChange={() =>
                          setCapabilities((current) => current.filter((item) => item !== reference))
                        }
                      />
                    }
                  />
                ))}
              </SettingsCard>
            </SettingsSection>
            <SettingsSection title={t('people.toolsTitle')}>
              <SettingsCard>
                {Object.entries(PersonToolMessages).map(([tool, key]) => (
                  <SettingsRow
                    key={tool}
                    title={t(key)}
                    action={
                      <Switch
                        checked={tools.includes(tool)}
                        disabled={saving}
                        aria-label={t(key)}
                        onCheckedChange={(checked) =>
                          setTools((current) =>
                            checked ? [...current, tool] : current.filter((item) => item !== tool)
                          )
                        }
                      />
                    }
                  />
                ))}
              </SettingsCard>
            </SettingsSection>
          </div>
        </details>
      </Stack>
    </SettingsPanelDialog>
  )
}
