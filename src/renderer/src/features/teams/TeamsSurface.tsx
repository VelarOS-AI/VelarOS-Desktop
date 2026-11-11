// 团队页管理已创建人员；协作执行归当前会话，不在这里建立另一套工作台。
import { type ReactElement, useEffect, useState } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { useNavigate } from 'react-router-dom'
import { Streamdown } from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { PersonAvatar } from '@/features/people/PersonAvatar'
import { usePeople } from '@/features/people/usePeople'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function TeamsSurface(): ReactElement {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready' ? account.snapshot.account.id : null)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const people = model.catalog?.people ?? []
  const selected = people.find((person) => person.id === selectedId)
  useEffect(() => {
    if (!model.catalog) setSelectedId(null)
  }, [model.catalog])
  const normalized = query.trim().toLocaleLowerCase(locale)
  const visible = people.filter((person) =>
    [person.name, person.specialty, person.description, ...person.tags]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(normalized)
  )
  return (
    <main className={cx('root')}>
      <header className={cx('header')}>
        <h1>{t('teams.title')}</h1>
        <Button onClick={() => void navigate('/people')}>{t('people.addMember')}</Button>
      </header>
      <div className={cx('search')}>
        <MagnifyingGlassIcon size={18} aria-hidden="true" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t('people.searchMembers')}
          placeholder={t('people.searchMembers')}
        />
      </div>
      {model.error && (
        <div className={cx('notice')} role="alert">
          {translateAppErrorMessage(locale, model.error)}
          <Button variant="ghost" onClick={() => void model.refresh()}>
            {t('common.refresh')}
          </Button>
        </div>
      )}
      {model.loading && !model.catalog ? (
        <Spin spinning />
      ) : (
        <section className={cx('results')} aria-label={t('people.members')}>
          {visible.length ? (
            <div className={cx('grid')}>
              {visible.map((person) => (
                <article key={person.id} className={cx('card')}>
                  <div className={cx('identity')}>
                    <PersonAvatar name={person.name} />
                    <div>
                      <h2>{person.name}</h2>
                      <p>{person.specialty}</p>
                    </div>
                  </div>
                  <p className={cx('description')}>{person.description}</p>
                  <div className={cx('tags')}>
                    {person.tags.slice(0, 3).map((tag) => (
                      <Tag key={tag} variant="outline">
                        {tag}
                      </Tag>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={cx('cardAction')}
                    aria-label={t('people.viewMember', { name: person.name })}
                    onClick={() => setSelectedId(person.id)}
                  />
                </article>
              ))}
            </div>
          ) : (
            <div className={cx('empty')}>
              {t(people.length ? 'people.noMatchingMembers' : 'people.noMembers')}
            </div>
          )}
        </section>
      )}
      {selected && (
        <SettingsPanelDialog
          open
          title={selected.name}
          description={selected.specialty}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null)
          }}
        >
          <div className={cx('profile')}>
            <PersonAvatar name={selected.name} />
            <p>{selected.description}</p>
            <div className={cx('tags')}>
              {selected.tags.map((tag) => (
                <Tag key={tag} variant="secondary">
                  {tag}
                </Tag>
              ))}
            </div>
            <Streamdown mode="static" controls={false}>
              {selected.configuration.instructions}
            </Streamdown>
          </div>
        </SettingsPanelDialog>
      )}
    </main>
  )
}
