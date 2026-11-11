// 人才库只呈现可选简历；成员身份和长期记忆在招募到团队时建立。
import { type ReactElement, useEffect, useState } from 'react'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { BriefcaseIcon } from '@phosphor-icons/react/dist/csr/Briefcase'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import type { PersonTemplate } from '@velaros/ipc'
import { useSearchParams } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { TalentRecruitDialog } from './TalentRecruitDialog'
import { usePeople } from './usePeople'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

export function PeopleSurface(): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready' ? account.snapshot.account.id : null)
  const [search] = useSearchParams()
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] =
    useState<Nullable<{ kind: 'profile' | 'recruit'; templateId: string }>>(null)
  const templates = model.catalog?.templates ?? []
  const categories = [
    ...new Set(templates.flatMap((template) => template.categoryPath.slice(0, 1))),
  ]
  const activeCategory = categories.includes(category) ? category : ''
  const normalizedQuery = query.trim().toLocaleLowerCase(locale)
  const visible = templates.filter(
    (template) =>
      (!activeCategory || template.categoryPath[0] === activeCategory) &&
      (!normalizedQuery ||
        [template.name, template.description, ...template.categoryPath, ...template.tags]
          .join(' ')
          .toLocaleLowerCase(locale)
          .includes(normalizedQuery))
  )
  const selected = templates.find((template) => template.id === dialog?.templateId)
  useEffect(() => {
    if (!model.catalog) setDialog(null)
  }, [model.catalog])
  return (
    <main className={cx('root')}>
      <header className={cx('header')}>
        <h1>{t('people.title')}</h1>
        <div className={cx('search')}>
          <MagnifyingGlassIcon size={18} aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('people.searchProfiles')}
            aria-label={t('people.searchProfiles')}
          />
        </div>
      </header>
      {model.error && (
        <div className={cx('notice')} role="alert">
          <p>{translateAppErrorMessage(locale, model.error)}</p>
          <Button variant="ghost" size="sm" onClick={() => void model.refresh()}>
            {t('common.refresh')}
          </Button>
        </div>
      )}
      {model.loading && !model.catalog ? (
        <Spin spinning />
      ) : (
        <div className={cx('catalog')}>
          <nav className={cx('categories')} aria-label={t('people.categories')}>
            <Button
              variant="ghost"
              className={cx('category')}
              aria-pressed={!activeCategory}
              onClick={() => setCategory('')}
            >
              <span>{t('people.allProfiles')}</span>
              <span className={cx('count')}>{templates.length}</span>
            </Button>
            {categories.map((name) => (
              <Button
                key={name}
                variant="ghost"
                className={cx('category')}
                aria-pressed={activeCategory === name}
                onClick={() => setCategory(name)}
              >
                <span>{name}</span>
                <span className={cx('count')}>
                  {templates.filter((template) => template.categoryPath[0] === name).length}
                </span>
              </Button>
            ))}
          </nav>
          <section className={cx('results')} aria-label={t('people.profiles')}>
            <div className={cx('resultHeading')}>
              <h2>{activeCategory || t('people.allProfiles')}</h2>
              <span>{t('people.profileCount', { count: visible.length })}</span>
            </div>
            {visible.length ? (
              <div className={cx('grid')}>
                {visible.map((template) => (
                  <TalentCard
                    key={template.id}
                    template={template}
                    onOpen={() => setDialog({ kind: 'profile', templateId: template.id })}
                  />
                ))}
              </div>
            ) : (
              <div className={cx('empty')}>
                {t(normalizedQuery ? 'people.noMatchingProfiles' : 'people.noProfiles')}
              </div>
            )}
          </section>
        </div>
      )}
      {dialog?.kind === 'profile' && selected && (
        <SettingsPanelDialog
          open
          title={selected.name}
          description={selected.description}
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
          footer={
            <Button onClick={() => setDialog({ kind: 'recruit', templateId: selected.id })}>
              {t('people.recruitToTeam')}
            </Button>
          }
        >
          <div className={cx('profile')}>
            <p className={cx('profileCategory')}>{selected.categoryPath.join(' / ')}</p>
            <h3>{t('people.strengths')}</h3>
            <div className={cx('tags')}>
              {selected.tags.map((tag) => (
                <Tag key={tag} variant="secondary">
                  {tag}
                </Tag>
              ))}
            </div>
          </div>
        </SettingsPanelDialog>
      )}
      {dialog?.kind === 'recruit' && selected && (
        <TalentRecruitDialog
          template={selected}
          templates={templates}
          initialTeamId={search.get('team')}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  )
}

function TalentCard({
  template,
  onOpen,
}: {
  template: PersonTemplate
  onOpen(): void
}): ReactElement {
  const { t } = useI18n()
  return (
    <article className={cx('card')}>
      <div className={cx('cardHeading')}>
        <span className={cx('avatar')}>
          <BriefcaseIcon size={24} weight="duotone" aria-hidden="true" />
        </span>
        <div>
          <h3>{template.name}</h3>
          <span className={cx('cardCategory')}>{template.categoryPath.at(-1)}</span>
        </div>
      </div>
      <p className={cx('description')}>{template.description}</p>
      <div className={cx('tags')}>
        {template.tags.slice(0, 3).map((tag) => (
          <Tag key={tag} variant="outline">
            {tag}
          </Tag>
        ))}
      </div>
      <Button
        variant="ghost"
        className={cx('profileLink')}
        onClick={onOpen}
        aria-label={t('people.viewProfileOf', { name: template.name })}
      >
        {t('people.viewProfile')}
        <ArrowRightIcon size={15} aria-hidden="true" />
      </Button>
    </article>
  )
}
