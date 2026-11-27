// 人才中心统一呈现本机成员和公开岗位，成员创建后直接打开对应档案。
import { type ReactElement, useRef, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ChatCircleIcon } from '@phosphor-icons/react/dist/csr/ChatCircle'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { useSearchParams } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { Tabs, TabsContent } from '@velaros-ai/ui/primitives/layout/Tabs'

import { PageTabsHeader } from '@/components/shell/PageTabsHeader'
import { MemoryPanel } from '@/features/memory/MemoryPanel'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { PeopleProfile } from './PeopleProfile'
import { PersonAvatar } from './PersonAvatar'
import { TalentLibrary } from './TalentLibrary'
import { usePeople } from './usePeople'
import { usePersonTemplates } from './usePersonTemplates'

import styles from '@/styles/features/people/PeopleSurface.module.css'

interface PeopleSurfaceProps {
  onStartConversation(personId: string): void
}

export function PeopleSurface({ onStartConversation }: PeopleSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const members = usePeople()
  const [searchParams, setSearchParams] = useSearchParams()
  const view = searchParams.get('view') === 'library' ? 'library' : 'members'
  const isLibrary = view === 'library'
  const library = usePersonTemplates(isLibrary)
  const active = isLibrary ? library : members
  const loaded = isLibrary ? library.templates !== null : members.people !== null
  const [memberQuery, setMemberQuery] = useState('')
  const [memberId, setMemberId] = useState<Nullable<string>>(null)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const memberOpener = useRef<HTMLButtonElement>(null)
  const memberSearch = useRef<HTMLInputElement>(null)
  const people = members.people ?? []
  const query = memberQuery.trim().toLocaleLowerCase(locale)
  const visiblePeople = people.filter((person) =>
    [person.name, person.specialty, person.description, ...person.tags]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(query)
  )
  const member = isLibrary ? undefined : people.find((person) => person.id === memberId)

  const changeView = (value: string): void => {
    setMemoryOpen(false)
    void setSearchParams(value === 'library' ? { view: 'library' } : {})
  }

  const closeMember = (): void => {
    setMemoryOpen(false)
    setMemberId(null)
  }

  return (
    <main className={styles.root} aria-labelledby="people-directory-title">
      <Tabs value={view} onValueChange={changeView} className={styles.workspace}>
        <PageTabsHeader
          className={styles.header}
          title={t('people.directoryTitle')}
          titleId="people-directory-title"
          tabsLabel={t('people.directoryViews')}
          tabs={[
            { value: 'members', label: t('people.members') },
            { value: 'library', label: t('people.title') },
          ]}
        />
        {active.error && (
          <div className={styles.notice} role="alert">
            <p>{translateAppErrorMessage(locale, active.error)}</p>
            <Button variant="outline" size="sm" onClick={() => void active.refresh()}>
              {t('common.refresh')}
            </Button>
          </div>
        )}
        {!loaded && !active.error && (
          <div className={styles.loading} role="status" aria-label={t('common.loading')}>
            <Spin spinning />
          </div>
        )}
        <TabsContent value="members" forceMount className={styles.content}>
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
                  <Button variant="outline" onClick={() => changeView('library')}>
                    {t('people.recruit')}
                  </Button>
                </div>
              )}
              {visiblePeople.length > 0 ? (
                <ul className={styles.members} aria-label={t('people.members')}>
                  {visiblePeople.map((person) => (
                    <li key={person.id}>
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
                        <PersonAvatar seed={person.id} size="md" />
                        <span className={styles.memberIdentity}>
                          <strong>{person.name}</strong>
                          <span>{person.specialty}</span>
                        </span>
                        <CaretRightIcon size={16} aria-hidden="true" />
                      </Button>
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
                      <UsersThreeIcon size={24} aria-hidden="true" />
                    )
                  }
                  title={
                    <h2>
                      {t(people.length ? 'people.noMatchingMembers' : 'people.noMembersTitle')}
                    </h2>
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
          <TalentLibrary
            active={isLibrary}
            library={library}
            onCreated={(personId) => {
              memberOpener.current = null
              setMemberQuery('')
              setMemberId(personId)
              changeView('members')
            }}
          />
        </TabsContent>
      </Tabs>
      {member && (
        <PeopleProfile
          key={member.id}
          name={member.name}
          specialty={member.specialty}
          description={member.description}
          instructions={member.configuration.instructions}
          avatar={<PersonAvatar seed={member.id} size="lg" />}
          backLabel={t('people.backToMembers')}
          onClose={closeMember}
          onReturnFocus={() => (memberOpener.current ?? memberSearch.current)?.focus()}
          actions={
            <>
              <Button variant="outline" onClick={() => setMemoryOpen((open) => !open)}>
                {t(memoryOpen ? 'people.memory.backToProfile' : 'people.memory.view')}
              </Button>
              <Button onClick={() => onStartConversation(member.id)}>
                <ChatCircleIcon size={17} aria-hidden="true" />
                {t('people.startConversation')}
              </Button>
            </>
          }
          body={
            memoryOpen ? (
              <MemoryPanel
                key={member.id}
                personId={member.id}
                title={t('people.memory.title', { name: member.name })}
              />
            ) : null
          }
        />
      )}
    </main>
  )
}
