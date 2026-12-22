// 从简历创建独立成员，默认内容可直接使用，个性化配置按需展开。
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

import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { PersonAvatar } from './PersonAvatar'
import { usePersonCreation } from './usePersonCreation'

import styles from '@/styles/features/people/PersonCreateDialog.module.css'

const cx = StyleUtils.bindCx(styles)
const DefaultPersonNames = [
  '林澈',
  '许诺',
  '沈安',
  '江禾',
  '陆遥',
  '苏棠',
  '程墨',
  '周屿',
  '顾宁',
  '宋知',
]

export function PersonCreateDialog({
  template,
  onClose,
  onCreated,
}: {
  template: PersonTemplate | Person
  onClose(): void
  onCreated(person: Person): void
}): ReactElement {
  const { t, locale } = useI18n()
  const fields = useId()
  const copying = 'specialty' in template
  const [filter, setFilter] = useState('')
  const [name, setName] = useState(() =>
    copying
      ? t('people.copyName', { name: template.name }).slice(0, 80)
      : template.origin === 'server'
        ? DefaultPersonNames[Math.floor(Math.random() * DefaultPersonNames.length)]
        : template.name
  )
  const [extraInstructions, setExtraInstructions] = useState('')
  const [responseStyle, setResponseStyle] = useState(
    template.configuration.preferences.responseStyle
  )
  const [capabilities, setCapabilities] = useState<readonly string[]>(
    template.configuration.capabilities
  )
  const [expanded, setExpanded] = useState(false)
  const catalog = useFeatureCatalog(expanded)
  const model = usePersonCreation(onCreated)
  const choices = catalog.features.filter((feature) => feature.installed)
  const missing = template.configuration.capabilities.filter(
    (id) => !choices.some((feature) => feature.id === id)
  )
  const query = filter.trim().toLocaleLowerCase(locale)
  const results = [
    ...choices.map(({ id, name }) => ({ id, name })),
    ...missing.map((id) => ({ id, name: id })),
  ].filter(({ id, name }) => [id, name].join(' ').toLocaleLowerCase(locale).includes(query))

  return (
    <SettingsPanelDialog
      open
      title={t(copying ? 'people.duplicate' : 'people.createMember')}
      description={copying ? t('people.copyHint') : undefined}
      size="md"
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      footer={
        <Button
          disabled={model.busy || !name.trim()}
          onClick={() =>
            void model.create({
              ...(copying ? { sourcePersonId: template.id } : { templateId: template.id }),
              name: name.trim(),
              extraInstructions,
              responseStyle,
              capabilities,
            })
          }
        >
          {t('people.createMember')}
        </Button>
      }
    >
      <div className={cx('form')}>
        <div className={cx('identity')}>
          <PersonAvatar seed={template.id} />
          <div>
            <strong>{copying ? template.specialty : template.name}</strong>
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
        <details
          className={cx('customize')}
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary>{t('people.personalize')}</summary>
          <div className={cx('options')}>
            <div className={cx('field')}>
              <Label htmlFor={`${fields}-instructions`}>{t('people.personalInstructions')}</Label>
              <Textarea
                id={`${fields}-instructions`}
                value={extraInstructions}
                maxLength={8000}
                disabled={model.busy}
                onChange={(event) => setExtraInstructions(event.target.value)}
              />
            </div>
            <div className={cx('field')}>
              <Label htmlFor={`${fields}-style`}>{t('people.responseStyle')}</Label>
              <Select
                id={`${fields}-style`}
                value={responseStyle}
                disabled={model.busy}
                onChange={(value) =>
                  setResponseStyle(value === 'detailed' ? 'detailed' : 'concise')
                }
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
        </details>
        {model.error && <p role="alert">{translateAppErrorMessage(locale, model.error)}</p>}
      </div>
    </SettingsPanelDialog>
  )
}
