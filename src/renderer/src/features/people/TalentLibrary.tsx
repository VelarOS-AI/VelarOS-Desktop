import { type ReactElement, useId, useRef, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { CloudIcon } from '@phosphor-icons/react/dist/csr/Cloud'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { UserPlusIcon } from '@phosphor-icons/react/dist/csr/UserPlus'
import type { PersonTemplate } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages'

import { ProfileSkills } from './ProfileSkills'
import { PeopleProfile } from './PeopleProfile'
import { TalentLibrarySkeleton } from './PeopleSkeleton'
import { PersonAvatar } from './PersonAvatar'
import { PersonFormDialog } from './PersonFormDialog'
import { PersonTemplateCreate } from './PersonTemplateCreate'
import type { usePersonTemplates } from './usePersonTemplates'

import styles from '@/styles/features/people/PeopleSurface.module.css'

interface TalentLibraryProps {
  active: boolean
  library: ReturnType<typeof usePersonTemplates>
  onCreated(personId: string): void
}

const AllCategoriesValue = 'all'
const LocalSource = { icon: FolderOpenIcon, label: 'people.template.local' } as const
const ProfileSources = {
  server: { icon: CloudIcon, label: 'people.template.remote' },
  github: { icon: GithubLogoIcon, label: 'people.template.githubSource' },
  local: LocalSource,
  custom: LocalSource,
} satisfies Record<PersonTemplate['origin'], { icon: typeof FolderOpenIcon; label: MessageKey }>

function profileSubtitle(template: PersonTemplate): string {
  if (template.origin === 'github' && template.githubSource) {
    const { repository, commit } = template.githubSource
    return [repository, commit.slice(0, 7)].join(' · ')
  }
  const category = template.categoryPath.join(' / ')
  return template.origin === 'server'
    ? [template.suggestedName, category].filter(Boolean).join(' · ')
    : category
}

export function TalentLibrary({
  active,
  library,
  onCreated,
}: TalentLibraryProps): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const timers = useTimerScope('TalentLibrary')
  const categoryId = useId()
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(AllCategoriesValue)
  const [profileId, setProfileId] = useState<Nullable<string>>(null)
  const [adding, setAdding] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const addProfile = useRef<HTMLButtonElement>(null)
  const { templates: loadedTemplates, initialLoading, loading, refresh } = library
  const templates = loadedTemplates ?? []

  const categoryNames = new Set(templates.flatMap((template) => template.categoryPath.slice(0, 1)))
  const allCategories = { value: AllCategoriesValue, name: '', label: t('people.allCategories') }
  const categories = [
    allCategories,
    ...[...categoryNames].map((name) => ({ value: `category:${name}`, name, label: name })),
  ]
  const selectedCategory = categories.find(({ value }) => value === category) ?? allCategories
  const query = search.trim().toLocaleLowerCase(locale)
  const profiles = templates.filter(
    (template) =>
      (!selectedCategory.name || template.categoryPath[0] === selectedCategory.name) &&
      (!query ||
        [
          template.name,
          template.description,
          profileSubtitle(template),
          ...template.tags,
          ...(template.origin === 'server' ? [] : (template.skillSummaries ?? [])),
        ]
          .join(' ')
          .toLocaleLowerCase(locale)
          .includes(query))
  )
  const profile = active ? templates.find((template) => template.id === profileId) : undefined

  const closeProfile = (): void => {
    setAdding(false)
    setProfileId(null)
  }

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.search}>
          <SearchField
            ref={searchInput}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('people.searchProfiles')}
            aria-label={t('people.searchProfiles')}
          />
        </div>
        <Label htmlFor={categoryId} className={styles.visuallyHidden}>
          {t('people.categories')}
        </Label>
        <Select
          id={categoryId}
          className={styles.category}
          options={categories}
          value={selectedCategory.value}
          onChange={setCategory}
        />
        {active && (
          <PersonTemplateCreate
            onImported={(template) => {
              library.rememberImported(template)
              setSearch('')
              setCategory(AllCategoriesValue)
              opener.current = null
              setProfileId(template.id)
            }}
          />
        )}
        <IconButton
          label={t('common.refresh')}
          variant="ghost"
          size="icon"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <ArrowClockwiseIcon size={17} aria-hidden="true" />
        </IconButton>
      </div>
      {profiles.length > 0 ? (
        <>
          <p className={styles.results} role="status">
            {t('people.profileResults', { count: profiles.length })}
          </p>
          <ul className={styles.profiles} aria-label={t('people.title')}>
            {profiles.map((template) => {
              const { icon: SourceIcon, label } = ProfileSources[template.origin]
              const sourceLabel = t(label)
              const sourceId = `resume-source-${template.id}`
              return (
                <li key={template.id}>
                  <Button
                    type="button"
                    variant="ghost"
                    className={styles.profileCard}
                    aria-haspopup="dialog"
                    aria-label={t('people.viewProfileOf', { name: template.name })}
                    aria-describedby={sourceId}
                    onClick={(event) => {
                      opener.current = event.currentTarget
                      setProfileId(template.id)
                      setAdding(false)
                    }}
                  >
                    <span className={styles.memberTop}>
                      <PersonAvatar seed={template.id} portrait={template.portrait} size="md" />
                      <span className={styles.memberIdentity}>
                        <strong>{template.name}</strong>
                        <span>{profileSubtitle(template)}</span>
                      </span>
                      <ArrowUpRightIcon className={styles.cardArrow} size={16} aria-hidden="true" />
                    </span>
                    <span className={styles.cardDescription}>{template.description}</span>
                    <span className={styles.profileMeta}>
                      <span className={styles.tags}>
                        {template.tags.slice(0, 3).map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </span>
                      <span
                        className={styles.sourceBadge}
                        id={sourceId}
                        data-origin={template.origin}
                        title={sourceLabel}
                      >
                        <SourceIcon size={14} aria-hidden="true" />
                        <span className={styles.visuallyHidden}>{sourceLabel}</span>
                      </span>
                    </span>
                  </Button>
                </li>
              )
            })}
          </ul>
        </>
      ) : initialLoading && templates.length === 0 ? (
        <TalentLibrarySkeleton />
      ) : (
        loadedTemplates !== null && (
          <Empty
            className={styles.empty}
            imageSize="sm"
            image={<MagnifyingGlassIcon size={24} aria-hidden="true" />}
            title={
              <h2>{t(templates.length ? 'people.noMatchingProfiles' : 'people.noProfiles')}</h2>
            }
            extra={
              templates.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setCategory(AllCategoriesValue)
                    searchInput.current?.focus()
                  }}
                >
                  {t('people.clearFilters')}
                </Button>
              )
            }
          />
        )
      )}
      {profile && (
        <PeopleProfile
          key={profile.id}
          name={profile.name}
          tags={profile.tags}
          avatar={<PersonAvatar seed={profile.id} portrait={profile.portrait} size="lg" />}
          specialty={profileSubtitle(profile)}
          description={profile.description}
          instructions={
            profile.origin === 'github' || profile.origin === 'local'
              ? (profile.cover ?? '')
              : profile.configuration.instructions
          }
          overview={
            profile.origin !== 'server' &&
            (profile.githubSource || profile.skillSummaries?.length) ? (
              <div className={styles.memberInfo}>
                {profile.githubSource?.path && (
                  <code className={styles.sourcePath}>{profile.githubSource.path}</code>
                )}
                {!!profile.skillSummaries?.length && (
                  <ProfileSkills summaries={profile.skillSummaries} expanded />
                )}
              </div>
            ) : undefined
          }
          backLabel={t('people.backToLibrary')}
          onClose={closeProfile}
          onReturnFocus={() => {
            if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
            else searchInput.current?.focus({ preventScroll: true })
          }}
          actions={
            <Button ref={addProfile} onClick={() => setAdding(true)}>
              <UserPlusIcon size={17} aria-hidden="true" />
              {t('people.addProfile')}
            </Button>
          }
        >
          {adding && (
            <PersonFormDialog
              mode="create"
              template={profile}
              onClose={() => {
                setAdding(false)
                timers.nextFrame(() => addProfile.current?.focus())
              }}
              onSaved={(person) => {
                closeProfile()
                onCreated(person.id)
              }}
            />
          )}
        </PeopleProfile>
      )}
    </>
  )
}
