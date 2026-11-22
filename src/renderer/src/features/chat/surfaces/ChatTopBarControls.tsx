import { type ReactElement, useState } from 'react'
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { SquaresFourIcon } from '@phosphor-icons/react/dist/csr/SquaresFour'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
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

import { ChatTopBarOverflowMenu } from './ChatTopBarOverflowMenu'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarControlsProps {
  resources: ReturnType<typeof useExecutionResources>
  filesOpen: boolean
  onFilesOpenChange(open: boolean): void
  debugOpen: boolean
  onToggleDebugPane(open: boolean): void
}

function projectName(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? path
}

export function ChatTopBarControls({
  resources,
  filesOpen,
  onFilesOpenChange,
  debugOpen,
  onToggleDebugPane,
}: ChatTopBarControlsProps): ReactElement {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const message = useGlobalMessage()
  const { session, actions } = useChatAppShell()
  const people = usePeople()
  const [open, setOpen] = useState(false)
  const [picker, setPicker] = useState<Nullable<'person' | 'project'>>(null)
  const pickingPerson = picker === 'person'
  const pickingProject = picker === 'project'
  const [query, setQuery] = useState('')
  const instances = people.people ?? []
  const selected = instances.find((person) => person.id === session.personId)
  const visible = instances.filter((person) =>
    [person.name, person.specialty]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale))
  )
  const projects = resources.overview?.projectRoots ?? []
  const visibleProjects = resources.recentProjects.filter((path) =>
    path.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale))
  )

  const changeOpen = (next: boolean): void => {
    setOpen(next)
    if (!next) {
      setPicker(null)
      setQuery('')
    }
  }
  const choosePerson = (id: Nullable<string>): void => {
    try {
      actions.setSessionPersonId(id)
      setPicker(null)
      setQuery('')
    } catch (error) {
      Log.tag('Workbench').caught('选择人员失败', error)
      message.error({
        title: t('workspace.operationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  }
  const openProject = async (path: string): Promise<void> => {
    if (!(await resources.selectProject(path))) return
    onFilesOpenChange(true)
    changeOpen(false)
  }
  const bindProject = async (): Promise<void> => {
    if (!(await resources.addProject())) return
    setPicker(null)
    setQuery('')
    onFilesOpenChange(true)
  }
  const chooseProject = async (path: string): Promise<void> => {
    if (!(await resources.selectProject(path))) return
    setPicker(null)
    setQuery('')
    onFilesOpenChange(true)
  }

  return (
    <div className={styles.controls}>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverAnchor asChild>
          <IconButton
            size="icon-sm"
            variant="ghost"
            label={t('workbench.resources')}
            title={t('workbench.resources')}
            aria-expanded={open}
            aria-haspopup="dialog"
            data-active={open}
            data-tour-id="workbench-tools"
            onClick={() => changeOpen(!open)}
          >
            <SquaresFourIcon size={18} />
          </IconButton>
        </PopoverAnchor>
        <PopoverContent
          align="end"
          sideOffset={8}
          widthStrategy="content"
          className={styles.resourcePanel}
          role="dialog"
          aria-label={t('workbench.resources')}
        >
          <header className={styles.resourceHeader}>
            <div>
              {picker && (
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  label={t('workbench.back')}
                  onClick={() => {
                    setPicker(null)
                    setQuery('')
                  }}
                >
                  <ArrowLeftIcon size={16} />
                </IconButton>
              )}
              <strong>
                {t(
                  pickingPerson
                    ? 'workbench.person'
                    : pickingProject
                      ? 'workbench.chooseProject'
                      : 'workbench.resources'
                )}
              </strong>
            </div>
            <IconButton
              size="icon-sm"
              variant="ghost"
              label={t('common.close')}
              onClick={() => changeOpen(false)}
            >
              <XIcon size={15} />
            </IconButton>
          </header>
          {pickingPerson ? (
            <div className={styles.personPicker}>
              <Input
                size="sm"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('workbench.searchPeople')}
                aria-label={t('workbench.searchPeople')}
              />
              <div className={styles.resourceList}>
                {visible.map((person) => (
                  <button
                    type="button"
                    key={person.id}
                    className={styles.resourceRow}
                    aria-pressed={person.id === session.personId}
                    onClick={() => choosePerson(person.id)}
                  >
                    <PersonAvatar seed={person.id} />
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
                {!visible.length && !people.loading && !people.error && (
                  <p className={styles.resourceNote}>
                    {t(instances.length ? 'people.noMatchingMembers' : 'people.noMembers')}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className={styles.catalogButton}
                onClick={() => {
                  changeOpen(false)
                  void navigate('/teams?view=library')
                }}
              >
                <PlusIcon size={15} />
                {t('people.addMember')}
              </Button>
            </div>
          ) : pickingProject ? (
            <div className={styles.personPicker}>
              <Input
                size="sm"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('workbench.searchProjects')}
                aria-label={t('workbench.searchProjects')}
              />
              <div className={styles.resourceList}>
                {visibleProjects.map((path) => (
                  <button
                    type="button"
                    key={path}
                    className={styles.resourceRow}
                    title={path}
                    disabled={resources.busy}
                    aria-pressed={projects.some((project) => project.path === path)}
                    onClick={() => void chooseProject(path)}
                  >
                    <FolderSimpleIcon size={20} />
                    <span className={styles.resourceText}>
                      <strong>{projectName(path)}</strong>
                      <small>{path}</small>
                    </span>
                    {projects.some((project) => project.path === path) && <CheckIcon size={15} />}
                  </button>
                ))}
                {resources.busy && <p className={styles.resourceNote}>{t('common.loading')}</p>}
                {!visibleProjects.length && !resources.busy && (
                  <p className={styles.resourceNote}>
                    {t(
                      resources.recentProjects.length
                        ? 'workbench.noMatchingProjects'
                        : 'workbench.noRecentProjects'
                    )}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className={styles.catalogButton}
                disabled={resources.busy}
                onClick={() => void bindProject()}
              >
                <PlusIcon size={15} />
                {t('workbench.chooseDirectory')}
              </Button>
            </div>
          ) : (
            <>
              <section className={styles.resourceSection} aria-label={t('workbench.currentPerson')}>
                <div className={styles.sectionHeading}>
                  <span>{t('workbench.currentPerson')}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={styles.bindButton}
                    onClick={() => setPicker('person')}
                  >
                    {!session.personId && <PlusIcon size={14} />}
                    {t(session.personId ? 'workbench.changePerson' : 'workbench.bindPerson')}
                  </Button>
                </div>
                {session.personId ? (
                  <div className={styles.bindingRow}>
                    {selected ? <PersonAvatar seed={selected.id} /> : <UserCircleIcon size={28} />}
                    <span className={styles.resourceText}>
                      <strong>
                        {selected?.name ??
                          t(people.loading ? 'common.loading' : 'workbench.personUnavailable')}
                      </strong>
                      {selected?.specialty && <small>{selected.specialty}</small>}
                    </span>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('workbench.unbindPerson')}
                      onClick={() => choosePerson(null)}
                    >
                      <XIcon size={14} />
                    </IconButton>
                  </div>
                ) : (
                  <p className={styles.resourceNote}>{t('workbench.noPerson')}</p>
                )}
              </section>
              <section className={styles.resourceSection} aria-label={t('workbench.projects')}>
                <div className={styles.sectionHeading}>
                  <span>{t('workbench.projects')}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={styles.bindButton}
                    disabled={resources.busy}
                    onClick={() => {
                      setPicker('project')
                      void resources.loadRecentProjects()
                    }}
                  >
                    <PlusIcon size={14} />
                    {t('workbench.addProject')}
                  </Button>
                </div>
                <div className={styles.resourceList}>
                  {projects.map((project) => (
                    <div key={project.path} className={styles.projectRow}>
                      <button
                        type="button"
                        className={styles.resourceRow}
                        title={project.path}
                        aria-label={t('workbench.openProject', { name: projectName(project.path) })}
                        onClick={() => void openProject(project.path)}
                      >
                        <FolderSimpleIcon size={20} />
                        <span className={styles.resourceText}>
                          <strong>{projectName(project.path)}</strong>
                        </span>
                        <ArrowUpRightIcon size={14} />
                      </button>
                      <IconButton
                        size="icon-sm"
                        variant="ghost"
                        label={t('workbench.removeProject')}
                        disabled={resources.busy}
                        onClick={() => void resources.removeProject(project.path)}
                      >
                        <XIcon size={14} />
                      </IconButton>
                    </div>
                  ))}
                  {!projects.length && !resources.loading && !resources.error && (
                    <p className={styles.resourceNote}>{t('workbench.noProjects')}</p>
                  )}
                  {resources.loading && (
                    <p className={styles.resourceNote}>{t('common.loading')}</p>
                  )}
                  {resources.error && (
                    <p className={styles.resourceNote} role="alert">
                      {translateAppErrorMessage(locale, resources.error)}
                    </p>
                  )}
                </div>
              </section>
            </>
          )}
        </PopoverContent>
      </Popover>
      <IconButton
        size="icon-sm"
        variant="ghost"
        label={t(filesOpen ? 'workbench.hideFiles' : 'workbench.showFiles')}
        title={t(filesOpen ? 'workbench.hideFiles' : 'workbench.showFiles')}
        aria-pressed={filesOpen}
        data-active={filesOpen}
        onClick={() => onFilesOpenChange(!filesOpen)}
      >
        {filesOpen ? <FolderOpenIcon size={18} /> : <FolderSimpleIcon size={18} />}
      </IconButton>
      <ChatTopBarOverflowMenu
        sessionId={session.currentSessionId}
        sessionStarted={session.hasStartedChatSession}
        debugOpen={debugOpen}
        onToggleDebugPane={onToggleDebugPane}
        onOpenBrowser={resources.showBrowser}
        browserBusy={resources.busy}
      />
    </div>
  )
}
