import { type ReactElement, type ReactNode, useState } from 'react'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderPlusIcon } from '@phosphor-icons/react/dist/csr/FolderPlus'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { UserPlusIcon } from '@phosphor-icons/react/dist/csr/UserPlus'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { useNavigate } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { Log } from '@velaros-ai/velaros/core'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { PersonAvatar } from '@/features/people/PersonAvatar'
import type { useExecutionResources } from '@/features/people/useExecutionResources'
import { usePeople } from '@/features/people/usePeople'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarResourcesProps {
  resources: ReturnType<typeof useExecutionResources>
}

export function ChatTopBarResources({ resources }: ChatTopBarResourcesProps): ReactElement {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const message = useGlobalMessage()
  const { session, actions } = useChatAppShell()
  const people = usePeople()
  const [picker, setPicker] = useState<Nullable<'person' | 'project'>>(null)
  const [query, setQuery] = useState('')
  const instances = people.people ?? []
  const selected = instances.find((person) => person.id === session.personId)
  const personName = session.personId
    ? (selected?.name ?? t(people.loading ? 'common.loading' : 'workbench.personUnavailable'))
    : null
  const projects = resources.overview?.projectRoots ?? []
  const activeProject = projects.find((project) => project.active) ?? projects[0]
  const projectLabel = activeProject ? projectName(activeProject.path) : null
  const search = query.trim().toLocaleLowerCase(locale)
  const visiblePeople = instances.filter((person) =>
    [
      person.name,
      person.specialty,
      person.description,
      ...person.tags,
      ...person.configuration.capabilities,
    ]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(search)
  )
  const boundProjectPaths = new Set(projects.map((project) => project.path))
  const recentProjects = resources.recentProjects.filter((path) =>
    path.toLocaleLowerCase(locale).includes(search)
  )

  const changePicker = (next: typeof picker): void => {
    setPicker(next)
    setQuery('')
    if (next === 'project') void resources.loadRecentProjects()
  }
  const choosePerson = (id: Nullable<string>): void => {
    try {
      actions.setSessionPersonId(id, session.currentSessionId)
      changePicker(null)
    } catch (error) {
      Log.tag('Workbench').caught('选择人员失败', error)
      message.error({
        title: t('workspace.operationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  }
  const chooseProject = async (select: () => Promise<boolean>): Promise<void> => {
    if (!(await select())) return
    setQuery('')
    await resources.loadRecentProjects()
  }

  return (
    <div className={styles.bindings} data-tour-id="workbench-tools">
      <BindingPicker
        open={picker === 'person'}
        onOpenChange={(open) => changePicker(open ? 'person' : null)}
        label={t('workbench.bindPerson')}
        title={t('workbench.person')}
        name={personName}
        icon={
          selected ? (
            <PersonAvatar seed={selected.templateId} portrait={selected.portrait} />
          ) : (
            <UserPlusIcon size={18} />
          )
        }
      >
        <Input
          size="sm"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('workbench.searchPeople')}
          aria-label={t('workbench.searchPeople')}
        />
        <div className={styles.resourceList} role="group" aria-label={t('people.members')}>
          {visiblePeople.map((person) => (
            <button
              type="button"
              key={person.id}
              className={styles.resourceRow}
              aria-pressed={person.id === session.personId}
              onClick={() => choosePerson(person.id)}
            >
              <PersonAvatar seed={person.templateId} portrait={person.portrait} />
              <span className={styles.resourceText}>
                <strong>{person.name}</strong>
                <small>{person.specialty}</small>
              </span>
              {person.id === session.personId && <CheckIcon size={15} />}
            </button>
          ))}
          {people.loading && <p className={styles.resourceNote}>{t('common.loading')}</p>}
          {people.error && (
            <p className={styles.resourceNote} role="alert">
              {translateAppErrorMessage(locale, people.error)}
            </p>
          )}
          {!visiblePeople.length && !people.loading && !people.error && (
            <p className={styles.resourceNote}>
              {t(instances.length ? 'people.noMatchingMembers' : 'people.noMembers')}
            </p>
          )}
        </div>
        <div className={styles.pickerActions}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              changePicker(null)
              void navigate({
                pathname: '/teams',
                search: new URLSearchParams({
                  view: 'library',
                  bindTo: session.currentSessionId,
                }).toString(),
              })
            }}
          >
            <PlusIcon size={15} />
            {t('people.addMember')}
          </Button>
          {session.personId && (
            <Button size="sm" variant="ghost" onClick={() => choosePerson(null)}>
              {t('workbench.unbindPerson')}
            </Button>
          )}
        </div>
      </BindingPicker>
      <BindingPicker
        open={picker === 'project'}
        onOpenChange={(open) => changePicker(open ? 'project' : null)}
        label={t('workbench.addProject')}
        title={t('workbench.chooseProject')}
        showHeading={false}
        name={projectLabel}
        extraCount={projects.length - 1}
        icon={activeProject ? <FolderSimpleIcon size={18} /> : <FolderPlusIcon size={18} />}
      >
        <Input
          size="sm"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('workbench.searchProjects')}
          aria-label={t('workbench.searchProjects')}
        />
        <section
          className={styles.projectSection}
          role="group"
          aria-label={t('workbench.projects')}
        >
          <header className={styles.projectSectionHeader}>
            <h3>{t('workbench.projects')}</h3>
            <Button
              size="sm"
              variant="ghost"
              className={styles.directoryButton}
              title={t('workbench.chooseDirectory')}
              disabled={resources.busy}
              onClick={() => void chooseProject(resources.addProject)}
            >
              <PlusIcon size={15} />
              {t('workbench.addProject')}
            </Button>
          </header>
          <div className={styles.resourceList}>
            {projects.map((project) => (
              <div key={project.path} className={styles.projectRow}>
                <button
                  type="button"
                  className={styles.resourceRow}
                  title={project.path}
                  aria-label={t('workbench.selectProject', { name: projectName(project.path) })}
                  aria-pressed={project === activeProject}
                  disabled={resources.busy}
                  onClick={() => void chooseProject(() => resources.selectProject(project.path))}
                >
                  {project === activeProject ? (
                    <FolderOpenIcon size={18} weight="fill" />
                  ) : (
                    <FolderSimpleIcon size={18} />
                  )}
                  <span className={styles.resourceText}>
                    <strong>{projectName(project.path)}</strong>
                  </span>
                </button>
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  hoverBackground={false}
                  className={styles.removeProjectButton}
                  label={t('workbench.removeProject')}
                  title={t('workbench.removeProject')}
                  disabled={resources.busy}
                  onClick={() => void resources.removeProject(project.path)}
                >
                  <XIcon size={14} />
                </IconButton>
              </div>
            ))}
            {!projects.length && !resources.loading && !resources.error && (
              <p className={styles.resourceNote}>{t('workbench.noBoundProjects')}</p>
            )}
            {resources.error && (
              <p className={styles.resourceNote} role="alert">
                {translateAppErrorMessage(locale, resources.error)}
              </p>
            )}
          </div>
        </section>
        <section
          className={styles.projectSection}
          role="group"
          aria-label={t('workbench.recentProjects')}
        >
          <header className={styles.projectSectionHeader}>
            <h3>{t('workbench.recentProjects')}</h3>
          </header>
          <div className={styles.resourceList}>
            {recentProjects.map((path) => {
              const bound = boundProjectPaths.has(path)
              return (
                <button
                  type="button"
                  key={path}
                  className={styles.resourceRow}
                  title={path}
                  disabled={resources.busy}
                  onClick={() => void chooseProject(() => resources.selectProject(path))}
                >
                  <FolderSimpleIcon size={18} />
                  <span className={styles.resourceText}>
                    <strong>{projectName(path)}</strong>
                    <small>{path}</small>
                  </span>
                  {bound && <span className={styles.recentBoundLabel}>{t('workbench.bound')}</span>}
                </button>
              )
            })}
            {!recentProjects.length && (
              <p className={styles.resourceNote}>
                {t(
                  resources.busy
                    ? 'common.loading'
                    : search
                      ? 'workbench.noMatchingProjects'
                      : 'workbench.noRecentProjects'
                )}
              </p>
            )}
          </div>
        </section>
      </BindingPicker>
    </div>
  )
}

interface BindingPickerProps {
  open: boolean
  onOpenChange(open: boolean): void
  label: string
  title: string
  showHeading?: boolean
  name: Nullable<string>
  icon: ReactNode
  extraCount?: number
  children: ReactNode
}

function BindingPicker({
  open,
  onOpenChange,
  label,
  title,
  showHeading = true,
  name,
  icon,
  extraCount = 0,
  children,
}: BindingPickerProps): ReactElement {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <Button
          size={name ? 'sm' : 'icon-sm'}
          variant="ghost"
          className={styles.bindingTrigger}
          aria-label={name ? `${title} · ${name}` : label}
          title={name ?? label}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-active={open}
          onClick={() => onOpenChange(!open)}
        >
          {icon}
          {name && <span className={styles.bindingName}>{name}</span>}
          {extraCount > 0 && <span className={styles.bindingCount}>+{extraCount}</span>}
        </Button>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={8}
        widthStrategy="content"
        className={styles.resourcePanel}
        role="dialog"
        aria-label={title}
      >
        {showHeading && <strong className={styles.resourceHeading}>{title}</strong>}
        {children}
      </PopoverContent>
    </Popover>
  )
}

function projectName(path: string): string {
  return path.replace(/\\/gu, '/').split('/').filter(Boolean).at(-1) ?? path
}
