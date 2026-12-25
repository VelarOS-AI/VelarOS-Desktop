// 人才中心统一呈现本机成员和公开岗位，成员创建后直接打开对应档案。
import { lazy, Suspense, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { UserPlusIcon } from '@phosphor-icons/react/dist/csr/UserPlus'
import { StackIcon } from '@phosphor-icons/react/dist/csr/Stack'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { useSearchParams } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { TabsContent } from '@velaros-ai/ui/primitives/layout/Tabs'

import { DesktopPage } from '@/components/shell/DesktopPage'
import { useLocalizedFeatureCatalog } from '@/features/features/useLocalizedFeatureCatalog'
import {
  DesktopFeatureIds,
  hasEnabledFeature,
  visiblePersonCapabilities,
} from '@/features/features/featureAvailability'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { MemberOverview } from './MemberOverview'
import { PeopleProfile } from './PeopleProfile'
import { PersonAvatar } from './PersonAvatar'
import { TalentLibrary } from './TalentLibrary'
import { usePeople } from './usePeople'
import { usePersonTemplates } from './usePersonTemplates'

import styles from '@/styles/features/people/PeopleSurface.module.css'

const MemoryPanel = lazy(() =>
  import('@/features/memory/MemoryPanel').then((module) => ({ default: module.MemoryPanel }))
)

interface PeopleSurfaceProps {
  onBindToSession?(personId: string): void
  onStartConversation(personId: string): void
}

export function PeopleSurface({
  onStartConversation,
  onBindToSession,
}: PeopleSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const members = usePeople()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = searchParams.get('view') === 'library' ? 'library' : 'members'
  const isLibrary = view === 'library'
  const library = usePersonTemplates(isLibrary)
  const active = isLibrary ? library : members
  const sortId = useId()
  const [sort, setSort] = useState('newest')
  const [memberQuery, setMemberQuery] = useState('')
  const [memberId, setMemberId] = useState<Nullable<string>>(null)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const memberOpener = useRef<HTMLButtonElement>(null)
  const memberSearch = useRef<HTMLInputElement>(null)
  const people = members.people ?? []
  const catalog = useLocalizedFeatureCatalog(!isLibrary && people.length > 0)
  const memoryEnabled = hasEnabledFeature(catalog.features, DesktopFeatureIds.memory)
  useEffect(() => {
    if (!memoryEnabled) setMemoryOpen(false)
  }, [memoryEnabled])
  const features = new Map(catalog.features.map((feature) => [feature.id, feature]))
  const query = memberQuery.trim().toLocaleLowerCase(locale)
  const visiblePeople = people
    .map((person) => ({
      person,
      capabilities: visiblePersonCapabilities(person.configuration.capabilities, features),
    }))
    .filter(({ person, capabilities }) =>
      [
        person.name,
        person.specialty,
        person.description,
        ...person.tags,
        ...capabilities.flatMap((id) => {
          const text = features.get(id)?.text
          return [id, text?.name, text?.description]
        }),
      ]
        .join(' ')
        .toLocaleLowerCase(locale)
        .includes(query)
    )
  visiblePeople.sort(({ person: a }, { person: b }) => {
    switch (sort) {
      case 'name':
        return a.name.localeCompare(b.name, locale)
      case 'specialty':
        return a.specialty.localeCompare(b.specialty, locale)
      default:
        return b.createdAt - a.createdAt
    }
  })
  const member = isLibrary ? undefined : people.find((person) => person.id === memberId)

  const changeView = (value: string): void => {
    setMemoryOpen(false)
    const next = new URLSearchParams(searchParams)
    if (value === 'library') next.set('view', value)
    else next.delete('view')
    void setSearchParams(next, { replace: Boolean(onBindToSession) })
  }

  const closeMember = (): void => {
    setMemoryOpen(false)
    setMemberId(null)
  }

  const showCreated = (id: string) => {
    memberOpener.current = null
    setMemberQuery('')
    setMemberId(id)
    if (isLibrary) changeView('members')
  }

  return (
    <DesktopPage
      scroll="content"
      title={t('people.directoryTitle')}
      description={t('people.directoryDescription')}
      titleId="people-directory-title"
      tabs={{
        value: view,
        onValueChange: changeView,
        label: t('people.directoryViews'),
        items: [
          { value: 'members', label: t('people.members') },
          { value: 'library', label: t('people.title'), tourId: 'talent-library' },
        ],
      }}
    >
      {active.error && (
        <div className={styles.notice} role="alert">
          <p>{translateAppErrorMessage(locale, active.error)}</p>
          <Button variant="outline" size="sm" onClick={() => void active.refresh()}>
            {t('common.refresh')}
          </Button>
        </div>
      )}
      <TabsContent value="members" forceMount className={styles.content}>
        {members.people === null && members.loading && (
          <div className={styles.loading} role="status" aria-label={t('common.loading')}>
            <Spin spinning />
          </div>
        )}
        {members.people && (
          <>
            {people.length > 0 && (
              <div className={styles.toolbar}>
                <div className={styles.memberSearch}>
                  <SearchField
                    ref={memberSearch}
                    value={memberQuery}
                    onChange={(event) => setMemberQuery(event.target.value)}
                    placeholder={t('people.searchMembers')}
                    aria-label={t('people.searchMembers')}
                  />
                </div>
                <Label htmlFor={sortId} className={styles.visuallyHidden}>
                  {t('people.memberSort')}
                </Label>
                <Select
                  id={sortId}
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: 'newest', label: t('people.newest') },
                    { value: 'name', label: t('people.byName') },
                    { value: 'specialty', label: t('people.bySpecialty') },
                  ]}
                />
                <Button onClick={() => changeView('library')}>
                  <UserPlusIcon size={16} aria-hidden="true" />
                  {t('people.recruit')}
                </Button>
              </div>
            )}
            {people.length > 0 && (
              <p role="status" className={styles.results}>
                {t('people.memberResults', { count: visiblePeople.length })}
              </p>
            )}
            {visiblePeople.length > 0 ? (
              <ul className={styles.members} aria-label={t('people.members')}>
                {visiblePeople.map(({ person, capabilities }) => (
                  <li key={person.id} className={styles.memberCard}>
                    <Button
                      variant="ghost"
                      className={styles.memberRow}
                      aria-haspopup="dialog"
                      aria-label={t('people.viewMember', { name: person.name })}
                      onClick={(event) => {
                        memberOpener.current = event.currentTarget
                        setMemberId(person.id)
                      }}
                    >
                      <span className={styles.memberTop}>
                        <PersonAvatar
                          seed={person.templateId}
                          portrait={person.portrait}
                          size="lg"
                        />
                        <span className={styles.memberIdentity}>
                          <strong>{person.name}</strong>
                          <span>{person.specialty}</span>
                        </span>
                      </span>
                      <span className={styles.cardDescription}>{person.description}</span>
                      <span className={styles.tags}>
                        {person.tags.slice(0, 3).map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </span>
                    </Button>
                    <div className={styles.memberFooter}>
                      <span>
                        <StackIcon size={15} aria-hidden="true" />
                        {capabilities.length
                          ? t('people.featureCount', {
                              count: capabilities.length,
                            })
                          : t('people.noDefaults')}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t(
                          onBindToSession ? 'people.bindMemberToCurrentChat' : 'people.talkTo',
                          { name: person.name }
                        )}
                        onClick={() => (onBindToSession ?? onStartConversation)(person.id)}
                      >
                        <ChatCircleIcon size={16} aria-hidden="true" />
                        {t(onBindToSession ? 'people.bindToCurrentChat' : 'people.chat')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty
                className={styles.empty}
                imageSize="sm"
                image={
                  people.length ? (
                    <MagnifyingGlassIcon size={24} aria-hidden="true" />
                  ) : (
                    <span className={styles.portraits}>
                      {['a', 'b', 'c'].map((seed) => (
                        <PersonAvatar key={seed} seed={seed} size="lg" />
                      ))}
                    </span>
                  )
                }
                title={
                  <h2>{t(people.length ? 'people.noMatchingMembers' : 'people.noMembersTitle')}</h2>
                }
                description={people.length === 0 ? t('people.firstMemberHint') : undefined}
                extra={
                  people.length ? (
                    <Button variant="outline" onClick={() => setMemberQuery('')}>
                      {t('people.clearSearch')}
                    </Button>
                  ) : (
                    <Button onClick={() => changeView('library')}>
                      {t('people.browseProfiles')}
                    </Button>
                  )
                }
              />
            )}
          </>
        )}
      </TabsContent>
      <TabsContent value="library" forceMount className={styles.content}>
        <TalentLibrary active={isLibrary} library={library} onCreated={showCreated} />
      </TabsContent>
      {member && (
        <PeopleProfile
          key={member.id}
          name={member.name}
          specialty={member.specialty}
          description={member.description}
          instructions={member.configuration.instructions}
          avatar={<PersonAvatar seed={member.templateId} portrait={member.portrait} size="lg" />}
          tags={member.tags}
          overview={
            <MemberOverview
              member={member}
              features={features}
              catalog={catalog}
              onCopied={showCreated}
              onRemoved={closeMember}
            />
          }
          backLabel={t('people.backToMembers')}
          onClose={closeMember}
          onReturnFocus={() =>
            (memberOpener.current?.isConnected
              ? memberOpener.current
              : memberSearch.current
            )?.focus()
          }
          actions={
            <>
              {memoryEnabled && (
                <Button variant="outline" onClick={() => setMemoryOpen((open) => !open)}>
                  <BrainIcon size={16} aria-hidden="true" />
                  {t(memoryOpen ? 'people.memory.backToProfile' : 'people.memory.view')}
                </Button>
              )}
              <Button
                variant={onBindToSession ? 'outline' : 'default'}
                onClick={() => onStartConversation(member.id)}
              >
                <ChatCircleIcon size={17} aria-hidden="true" />
                {t(onBindToSession ? 'sidebar.newChat' : 'people.startConversation')}
              </Button>
              {onBindToSession && (
                <Button onClick={() => onBindToSession(member.id)}>
                  {t('people.bindToCurrentChat')}
                </Button>
              )}
            </>
          }
          body={
            memoryEnabled && memoryOpen ? (
              <Suspense fallback={null}>
                <MemoryPanel
                  key={member.id}
                  personId={member.id}
                  title={t('people.memory.title', { name: member.name })}
                />
              </Suspense>
            ) : null
          }
        />
      )}
    </DesktopPage>
  )
}
