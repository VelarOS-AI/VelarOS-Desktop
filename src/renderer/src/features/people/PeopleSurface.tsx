// 人才中心统一成员与简历的列表、详情和招募流程，选择只属于当前账号界面。
import { type ReactElement, type ReactNode, useEffect, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { useSearchParams } from 'react-router-dom'
import { Streamdown } from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import { PersonMemoryDrawer } from '@/features/memory/PersonMemoryDrawer'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { PersonAvatar } from './PersonAvatar'
import { PersonCreateDialog } from './PersonCreateDialog'
import { usePeople } from './usePeople'
import { usePersonTemplates } from './usePersonTemplates'

import styles from '@/styles/features/people/PeopleSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function PeopleSurface(): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready' ? account.snapshot.account.id : null)
  const [searchParams, setSearchParams] = useSearchParams()
  const view = searchParams.get('view') === 'library' ? 'library' : 'members'
  const isLibrary = view === 'library'
  const library = usePersonTemplates(
    account.status === 'ready' ? account.snapshot.account.id : null,
    isLibrary
  )
  const active = isLibrary ? library : model
  const loaded = isLibrary ? library.templates !== null : model.people !== null
  const [category, setCategory] = useState('')
  const [profileQuery, setProfileQuery] = useState('')
  const [memberQuery, setMemberQuery] = useState('')
  const [selectedMemberId, setSelectedMemberId] = useState<Nullable<string>>(null)
  const [selectedTemplateId, setSelectedTemplateId] = useState<Nullable<string>>(null)
  const [creatingTemplateId, setCreatingTemplateId] = useState<Nullable<string>>(null)
  const [memoryPersonId, setMemoryPersonId] = useState<Nullable<string>>(null)
  const templates = library.templates ?? []
  const people = model.people ?? []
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
  const selectedPerson =
    visiblePeople.find((person) => person.id === selectedMemberId) ?? visiblePeople[0]
  const selectedTemplate =
    visibleTemplates.find((template) => template.id === selectedTemplateId) ?? visibleTemplates[0]
  const creatingTemplate = templates.find((template) => template.id === creatingTemplateId)
  const memoryPerson = people.find((person) => person.id === memoryPersonId)

  useEffect(() => {
    if (model.people) return
    setSelectedMemberId(null)
    setSelectedTemplateId(null)
    setCreatingTemplateId(null)
    setMemoryPersonId(null)
  }, [model.people])

  const changeView = (value: string): void => {
    setMemoryPersonId(null)
    void setSearchParams(value === 'library' ? { view: 'library' } : {})
  }

  return (
    <main className={cx('root')} aria-label={t('people.directoryTitle')}>
      <Tabs value={view} onValueChange={changeView} className={cx('workspace')}>
        <header className={cx('header')}>
          <TabsList aria-label={t('people.directoryViews')} className={cx('tabs')}>
            <TabsTrigger value="members" className={cx('tab')}>
              {t('people.members')}
              <span className={cx('count')}>{model.people?.length ?? '—'}</span>
            </TabsTrigger>
            <TabsTrigger value="library" className={cx('tab')}>
              {t('people.title')}
              <span className={cx('count')}>{library.templates?.length ?? '—'}</span>
            </TabsTrigger>
          </TabsList>
          <div className={cx('search')}>
            <MagnifyingGlassIcon size={18} aria-hidden="true" />
            <Input
              value={isLibrary ? profileQuery : memberQuery}
              onChange={(event) =>
                isLibrary ? setProfileQuery(event.target.value) : setMemberQuery(event.target.value)
              }
              placeholder={t(isLibrary ? 'people.searchProfiles' : 'people.searchMembers')}
              aria-label={t(isLibrary ? 'people.searchProfiles' : 'people.searchMembers')}
            />
          </div>
        </header>
        {active.error && (
          <div className={cx('notice')} role="alert">
            <p>{translateAppErrorMessage(locale, active.error)}</p>
            <Button variant="ghost" size="sm" onClick={() => void active.refresh()}>
              {t('common.refresh')}
            </Button>
          </div>
        )}
        {active.loading && !loaded ? (
          <div className={cx('loading')}>
            <Spin spinning />
          </div>
        ) : active.error && !loaded ? null : (
          <>
            <TabsContent value="members" className={cx('content')}>
              <section className={cx('section')} aria-label={t('people.members')}>
                <div className={cx('sectionHeading')}>
                  <h2>{t('people.members')}</h2>
                </div>
                {selectedPerson ? (
                  <div className={cx('directory')}>
                    <nav className={cx('roster')} aria-label={t('people.members')}>
                      {visiblePeople.map((person) => (
                        <Button
                          key={person.id}
                          variant="ghost"
                          className={cx('row')}
                          aria-pressed={person.id === selectedPerson.id}
                          aria-label={t('people.viewMember', { name: person.name })}
                          onClick={() => setSelectedMemberId(person.id)}
                        >
                          <PersonAvatar seed={person.id} size="md" />
                          <span className={cx('rowIdentity')}>
                            <strong>{person.name}</strong>
                            <span>{person.specialty}</span>
                          </span>
                        </Button>
                      ))}
                    </nav>
                    <ProfileDetails
                      name={selectedPerson.name}
                      specialty={selectedPerson.specialty}
                      description={selectedPerson.description}
                      instructions={selectedPerson.configuration.instructions}
                      avatar={<PersonAvatar seed={selectedPerson.id} size="lg" />}
                      actions={
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setMemoryPersonId(selectedPerson.id)}
                        >
                          {t('people.memory.view')}
                        </Button>
                      }
                    />
                  </div>
                ) : (
                  <div className={cx('empty')}>
                    <UsersThreeIcon size={36} aria-hidden="true" />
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
            <TabsContent value="library" className={cx('content')}>
              <section className={cx('section')} aria-label={t('people.profiles')}>
                <div className={cx('sectionHeading')}>
                  <h2>{t('people.profiles')}</h2>
                  <div className={cx('sectionActions')}>
                    <IconButton
                      label={t('common.refresh')}
                      variant="ghost"
                      size="icon-sm"
                      disabled={library.loading}
                      onClick={() => void library.refresh()}
                    >
                      <ArrowClockwiseIcon size={16} />
                    </IconButton>
                    <Button
                      className={cx('recruit')}
                      disabled={!selectedTemplate}
                      onClick={() => setCreatingTemplateId(selectedTemplate!.id)}
                    >
                      {t('people.recruit')}
                    </Button>
                  </div>
                </div>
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
                {selectedTemplate ? (
                  <div className={cx('directory')}>
                    <nav className={cx('roster')} aria-label={t('people.profiles')}>
                      {visibleTemplates.map((template) => (
                        <Button
                          key={template.id}
                          variant="ghost"
                          className={cx('row')}
                          aria-pressed={template.id === selectedTemplate.id}
                          aria-label={t('people.viewProfileOf', { name: template.name })}
                          onClick={() => setSelectedTemplateId(template.id)}
                        >
                          <span className={cx('rowIdentity')}>
                            <strong>{template.name}</strong>
                            <span>{template.categoryPath.join(' / ')}</span>
                          </span>
                        </Button>
                      ))}
                    </nav>
                    <ProfileDetails
                      name={selectedTemplate.name}
                      specialty={selectedTemplate.categoryPath.join(' / ')}
                      description={selectedTemplate.description}
                      instructions={selectedTemplate.configuration.instructions}
                    />
                  </div>
                ) : (
                  <div className={cx('empty')}>
                    <MagnifyingGlassIcon size={36} aria-hidden="true" />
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
      {!isLibrary && memoryPerson && account.status === 'ready' && (
        <PersonMemoryDrawer
          key={`${account.snapshot.account.id}:${memoryPerson.id}`}
          personId={memoryPerson.id}
          personName={memoryPerson.name}
          onClose={() => setMemoryPersonId(null)}
        />
      )}
      {creatingTemplate && (
        <PersonCreateDialog
          template={creatingTemplate}
          onClose={() => setCreatingTemplateId(null)}
          onCreated={(person) => {
            setCreatingTemplateId(null)
            setSelectedMemberId(person.id)
            setMemberQuery('')
            changeView('members')
          }}
        />
      )}
    </main>
  )
}

function ProfileDetails({
  name,
  specialty,
  description,
  instructions,
  avatar,
  actions,
}: {
  name: string
  specialty: string
  description: string
  instructions: string
  avatar?: ReactNode
  actions?: ReactNode
}): ReactElement {
  return (
    <section className={cx('detail')} aria-label={name}>
      <div className={cx('detailIdentity')}>
        {avatar}
        <div className={cx('detailName')}>
          <h3>{name}</h3>
          <p>{specialty}</p>
        </div>
        {actions}
      </div>
      <p className={cx('description')}>{description}</p>
      <Streamdown mode="static" controls={false} className={cx('methodology')}>
        {instructions}
      </Streamdown>
    </section>
  )
}
