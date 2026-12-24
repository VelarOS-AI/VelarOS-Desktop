// 新建和复制只追加补充说明，编辑使用成员当前的完整工作要求。
import { type ReactElement, useId, useState } from 'react'
import type { Person, PersonTemplate } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { isFeatureEnabled } from '@/features/features/featureAvailability'
import { useLocalizedFeatureCatalog } from '@/features/features/useLocalizedFeatureCatalog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { PersonAvatar } from './PersonAvatar'
import { usePersonMutation } from './usePersonMutation'

import styles from '@/styles/features/people/PersonFormDialog.module.css'

const cx = StyleUtils.bindCx(styles)

type PersonFormProps = (
  | { mode: 'create'; template: PersonTemplate }
  | { mode: 'copy' | 'edit'; template: Person }
) & {
  onClose(): void
  onSaved(person: Person): void
}

export function PersonFormDialog({
  mode,
  template,
  onClose,
  onSaved,
}: PersonFormProps): ReactElement {
  const { t, locale } = useI18n()
  const fields = useId()
  const editing = mode === 'edit'
  const [filter, setFilter] = useState('')
  const [name, setName] = useState(() => {
    if (mode === 'copy') return t('people.copyName', { name: template.name }).slice(0, 80)
    if (mode === 'create' && template.origin === 'server') return template.suggestedName
    return template.name
  })
  const [instructions, setInstructions] = useState(
    editing ? template.configuration.instructions : ''
  )
  const [responseStyle, setResponseStyle] = useState(
    template.configuration.preferences.responseStyle
  )
  const [capabilities, setCapabilities] = useState<readonly string[]>(
    template.configuration.capabilities
  )
  const [expanded, setExpanded] = useState(false)
  const catalog = useLocalizedFeatureCatalog(editing || expanded)
  const model = usePersonMutation(onSaved)
  const save = () => {
    const options = { name: name.trim(), responseStyle, capabilities }
    if (mode === 'edit') {
      return model.submit(() =>
        rendererIpc.people.updatePerson({
          ...options,
          personId: template.id,
          expectedRevision: template.revision ?? 0,
          instructions,
        })
      )
    }
    const creation = { ...options, extraInstructions: instructions }
    return model.submit(() =>
      mode === 'copy'
        ? rendererIpc.people.clonePerson({ ...creation, sourcePersonId: template.id })
        : rendererIpc.people.createPerson({ ...creation, templateId: template.id })
    )
  }
  const choices = catalog.features.filter(
    (feature) => !!feature.generation && isFeatureEnabled(feature)
  )
  const byId = new Map(catalog.features.map((feature) => [feature.id, feature]))
  const missing = template.configuration.capabilities.filter((id) => !byId.get(id)?.installed)
  const query = filter.trim().toLocaleLowerCase(locale)
  const results = [
    ...choices.map(({ id, text }) => ({ id, ...text })),
    ...missing.map((id) => ({ id, ...(byId.get(id)?.text ?? { name: id, description: '' }) })),
  ].filter(({ id, name, description }) =>
    [id, name, description].join(' ').toLocaleLowerCase(locale).includes(query)
  )

  const options = (
    <div className={cx('options')}>
      <div className={cx('field')}>
        <Label htmlFor={`${fields}-instructions`}>
          {t(editing ? 'people.instructions' : 'people.personalInstructions')}
        </Label>
        <Textarea
          id={`${fields}-instructions`}
          value={instructions}
          className={editing ? cx('instructions') : undefined}
          maxLength={editing ? 32000 : 8000}
          disabled={model.busy}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </div>
      <div className={cx('field')}>
        <Label htmlFor={`${fields}-style`}>{t('people.responseStyle')}</Label>
        <Select
          id={`${fields}-style`}
          value={responseStyle}
          disabled={model.busy}
          onChange={(value) => setResponseStyle(value === 'detailed' ? 'detailed' : 'concise')}
          options={[
            { value: 'concise', label: t('people.styleConcise') },
            { value: 'detailed', label: t('people.styleDetailed') },
          ]}
        />
      </div>
      <fieldset className={cx('field')} disabled={model.busy}>
        <legend>{t('people.defaultFeatures')}</legend>
        <SearchField
          value={filter}
          placeholder={t('people.findFeature')}
          aria-label={t('people.findFeature')}
          onChange={(event) => setFilter(event.target.value)}
        />
        {catalog.failed ? (
          <Button size="sm" variant="outline" onClick={() => void catalog.refresh()}>
            {t('settings.featureRetry')}
          </Button>
        ) : catalog.loading ? (
          <p role="status">{t('settings.featuresLoading')}</p>
        ) : (
          <div className={cx('choices')}>
            {results.map(({ id, name }) => (
              <label key={id} className={cx('feature')}>
                <input
                  type="checkbox"
                  disabled={capabilities.length >= 128 && !capabilities.includes(id)}
                  checked={capabilities.includes(id)}
                  onChange={(event) =>
                    setCapabilities((current) =>
                      event.target.checked
                        ? [...current, id]
                        : current.filter((value) => value !== id)
                    )
                  }
                />
                <span>{name}</span>
                {missing.includes(id) && <small>{t('people.missingFeature')}</small>}
              </label>
            ))}
            {!results.length && <p>{t('settings.featureNoResults')}</p>}
          </div>
        )}
      </fieldset>
    </div>
  )
  return (
    <SettingsPanelDialog
      open
      title={t(
        editing ? 'people.editMember' : mode === 'copy' ? 'people.duplicate' : 'people.createMember'
      )}
      description={
        editing ? t('people.editHint') : mode === 'copy' ? t('people.copyHint') : undefined
      }
      size={editing ? 'lg' : 'md'}
      onOpenChange={(open) => {
        if (!open && !model.busy) onClose()
      }}
      footer={
        <>
          {editing && (
            <Button variant="outline" disabled={model.busy} onClick={onClose}>
              {t('common.cancel')}
            </Button>
          )}
          <Button
            disabled={model.busy || !name.trim() || (editing && !instructions.trim())}
            onClick={() => void save()}
          >
            {t(editing ? 'common.save' : 'people.createMember')}
          </Button>
        </>
      }
    >
      <div className={cx('form')}>
        <div className={cx('identity')}>
          <PersonAvatar
            seed={mode === 'create' ? template.id : template.templateId}
            portrait={template.portrait}
          />
          <div>
            <strong>{mode === 'create' ? template.name : template.specialty}</strong>
            <p>{template.description}</p>
          </div>
        </div>
        <div className={cx('field')}>
          <Label htmlFor={`${fields}-name`}>{t('people.memberName')}</Label>
          <Input
            id={`${fields}-name`}
            value={name}
            maxLength={80}
            disabled={model.busy}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {editing ? (
          options
        ) : (
          <details
            className={cx('customize')}
            onToggle={(event) => setExpanded(event.currentTarget.open)}
          >
            <summary>{t('people.personalize')}</summary>
            {options}
          </details>
        )}
        {model.error && <p role="alert">{translateAppErrorMessage(locale, model.error)}</p>}
      </div>
    </SettingsPanelDialog>
  )
}
