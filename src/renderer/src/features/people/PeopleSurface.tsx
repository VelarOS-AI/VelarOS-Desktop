// 团队页在同一目录中浏览成员与人才简历，创建后回到成员列表。
import { type ReactElement, useEffect, useState } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import type { Person, PersonTemplate } from '@velaros/ipc'
import { useSearchParams } from 'react-router-dom'
import { Streamdown } from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { PersonAvatar } from './PersonAvatar'
import { PersonCreateDialog } from './PersonCreateDialog'
import { usePeople } from './usePeople'

import styles from '@/styles/features/people/PeopleSurface.module.css'

const cx = StyleUtils.bindCx(styles)

type PeopleDialog = { kind: 'profile' | 'create' | 'member'; id: string }

export function PeopleSurface(): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready' ? account.snapshot.account.id : null)
  const [searchParams, setSearchParams] = useSearchParams()
  const view = searchParams.get('view') === 'library' ? 'library' : 'members'
  const isLibrary = view === 'library'
  const [category, setCategory] = useState('')
  const [profileQuery, setProfileQuery] = useState('')
  const [memberQuery, setMemberQuery] = useState('')
  const [dialog, setDialog] = useState<Nullable<PeopleDialog>>(null)
  const templates = model.catalog?.templates ?? []
  const people = model.catalog?.people ?? []
  const categories = [
    ...new Set(templates.flatMap((template) => template.categoryPath.slice(0, 1))),
  ]
  const activeCategory = categories.includes(category) ? category : ''
  const normalizedProfileQuery = profileQuery.trim().toLocaleLowerCase(locale)
  const normalizedMemberQuery = memberQuery.trim().toLocaleLowerCase(locale)
  const visibleTemplates = templates.filter(
    (template) =>
      (!activeCategory || template.categoryPath[0] === activeCategory) &&
      [template.name, template.description, ...template.categoryPath, ...template.tags]
        .join(' ')
        .toLocaleLowerCase(locale)
        .includes(normalizedProfileQuery)
  )
  const visiblePeople = people.filter((person) =>
    [person.name, person.specialty, person.description, ...person.tags]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(normalizedMemberQuery)
  )
  const selectedTemplate = templates.find((template) => template.id === dialog?.id)
  const selectedPerson = people.find((person) => person.id === dialog?.id)
  useEffect(() => {
    if (!model.catalog) setDialog(null)
  }, [model.catalog])

  const changeView = (value: string): void => {
    void setSearchParams(value === 'library' ? { view: 'library' } : {})
  }

  return (
    <main className={cx('root')}>
      <Tabs value={view} onValueChange={changeView} className={cx('workspace')}>
        <header className={cx('header')}>
          <div>
            <h1>{t('teams.title')}</h1>
            <p className={cx('intro')}>{t('people.teamDescription')}</p>
          </div>
          <div className={cx('toolbar')}>
            <div className={cx('search')}>
              <MagnifyingGlassIcon size={18} aria-hidden="true" />
              <Input
                value={isLibrary ? profileQuery : memberQuery}
                onChange={(event) =>
                  isLibrary
                    ? setProfileQuery(event.target.value)
                    : setMemberQuery(event.target.value)
                }
                placeholder={t(isLibrary ? 'people.searchProfiles' : 'people.searchMembers')}
                aria-label={t(isLibrary ? 'people.searchProfiles' : 'people.searchMembers')}
              />
            </div>
            <TabsList aria-label={t('people.directoryViews')} className={cx('tabs')}>
              <TabsTrigger value="members" className={cx('tab')}>
                {t('people.members')}
                {model.catalog && <span className={cx('count')}>{people.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="library" className={cx('tab')}>
                {t('people.title')}
                {model.catalog && <span className={cx('count')}>{templates.length}</span>}
              </TabsTrigger>
            </TabsList>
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
          <div className={cx('loading')}>
            <Spin spinning />
          </div>
        ) : (
          <>
            <TabsContent value="members" className={cx('members')}>
              <section className={cx('results')} aria-label={t('people.members')}>
                <div className={cx('resultHeading')}>
                  <div>
                    <div className={cx('memberHeading')}>
                      <h2>{t('people.members')}</h2>
                      <Button size="sm" onClick={() => changeView('library')}>
                        <PlusIcon size={16} aria-hidden="true" />
                        {t('people.addMember')}
                      </Button>
                    </div>
                    <p>{t('people.membersDescription')}</p>
                  </div>
                  <span>{t('people.memberCount', { count: visiblePeople.length })}</span>
                </div>
                {visiblePeople.length ? (
                  <div className={cx('grid')}>
                    {visiblePeople.map((person) => (
                      <MemberCard
                        key={person.id}
                        person={person}
                        onOpen={() => setDialog({ kind: 'member', id: person.id })}
                      />
                    ))}
                  </div>
                ) : (
                  <div className={cx('empty')}>
                    <UsersThreeIcon size={32} aria-hidden="true" />
                    <p>{t(people.length ? 'people.noMatchingMembers' : 'people.noMembers')}</p>
                    <Button
                      variant="outline"
                      onClick={() => (people.length ? setMemberQuery('') : changeView('library'))}
                    >
                      {t(people.length ? 'people.clearSearch' : 'people.browseProfiles')}
                    </Button>
                  </div>
                )}
              </section>
            </TabsContent>
            <TabsContent value="library" className={cx('catalog')}>
              <nav className={cx('categories')} aria-label={t('people.categories')}>
                <h2>{t('people.categories')}</h2>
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
                  <div>
                    <h2>{activeCategory || t('people.allProfiles')}</h2>
                    <p>{t('people.libraryDescription')}</p>
                  </div>
                  <span>{t('people.profileCount', { count: visibleTemplates.length })}</span>
                </div>
                {visibleTemplates.length ? (
                  <div className={cx('grid')}>
                    {visibleTemplates.map((template) => (
                      <TalentCard
                        key={template.id}
                        template={template}
                        onOpen={() => setDialog({ kind: 'profile', id: template.id })}
                      />
                    ))}
                  </div>
                ) : (
                  <div className={cx('empty')}>
                    <MagnifyingGlassIcon size={32} aria-hidden="true" />
                    <p>
                      {t(
                        normalizedProfileQuery ? 'people.noMatchingProfiles' : 'people.noProfiles'
                      )}
                    </p>
                    {normalizedProfileQuery && (
                      <Button variant="outline" onClick={() => setProfileQuery('')}>
                        {t('people.clearSearch')}
                      </Button>
                    )}
                  </div>
                )}
              </section>
            </TabsContent>
          </>
        )}
      </Tabs>
      {dialog?.kind === 'profile' && selectedTemplate && (
        <SettingsPanelDialog
          open
          title={selectedTemplate.name}
          description={selectedTemplate.description}
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
          footer={
            <Button onClick={() => setDialog({ kind: 'create', id: selectedTemplate.id })}>
              {t('people.createMember')}
            </Button>
          }
        >
          <div className={cx('profile')}>
            <p className={cx('profileCategory')}>{selectedTemplate.categoryPath.join(' / ')}</p>
            <h3>{t('people.strengths')}</h3>
            <div className={cx('tags')}>
              {selectedTemplate.tags.map((tag) => (
                <Tag key={tag} variant="secondary">
                  {tag}
                </Tag>
              ))}
            </div>
            <Streamdown mode="static" controls={false} className={cx('methodology')}>
              {selectedTemplate.configuration.instructions}
            </Streamdown>
          </div>
        </SettingsPanelDialog>
      )}
      {dialog?.kind === 'create' && selectedTemplate && (
        <PersonCreateDialog
          template={selectedTemplate}
          onClose={() => setDialog(null)}
          onCreated={() => {
            setDialog(null)
            setMemberQuery('')
            changeView('members')
          }}
        />
      )}
      {dialog?.kind === 'member' && selectedPerson && (
        <SettingsPanelDialog
          open
          title={selectedPerson.name}
          description={selectedPerson.specialty}
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
        >
          <div className={cx('profile')}>
            <PersonAvatar name={selectedPerson.name} />
            <p>{selectedPerson.description}</p>
            <div className={cx('tags')}>
              {selectedPerson.tags.map((tag) => (
                <Tag key={tag} variant="secondary">
                  {tag}
                </Tag>
              ))}
            </div>
            <Streamdown mode="static" controls={false} className={cx('methodology')}>
              {selectedPerson.configuration.instructions}
            </Streamdown>
          </div>
        </SettingsPanelDialog>
      )}
    </main>
  )
}

function MemberCard({ person, onOpen }: { person: Person; onOpen(): void }): ReactElement {
  const { t } = useI18n()
  return (
    <article className={cx('card')}>
      <div className={cx('identity')}>
        <PersonAvatar name={person.name} />
        <div>
          <h3>{person.name}</h3>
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
        onClick={onOpen}
        aria-label={t('people.viewMember', { name: person.name })}
      />
    </article>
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
      <h3>{template.name}</h3>
      <button
        type="button"
        className={cx('cardAction')}
        onClick={onOpen}
        aria-label={t('people.viewProfileOf', { name: template.name })}
      />
      <p className={cx('description')}>{template.description}</p>
      <div className={cx('tags')}>
        {template.tags.slice(0, 3).map((tag) => (
          <Tag key={tag} variant="outline">
            {tag}
          </Tag>
        ))}
      </div>
    </article>
  )
}
