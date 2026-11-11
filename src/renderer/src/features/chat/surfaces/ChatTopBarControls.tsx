import { type ReactElement, useState } from 'react'
import { BrowserIcon } from '@phosphor-icons/react/dist/csr/Browser'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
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
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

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
  const { state: account } = useCloudAccount()
  const { session, actions } = useChatAppShell()
  const people = usePeople(account.status === 'ready' ? account.snapshot.account.id : null)
  const [personOpen, setPersonOpen] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const instances = people.catalog?.people ?? []
  const selected = instances.find((person) => person.id === session.personId)
  const visible = instances.filter((person) =>
    [person.name, person.specialty]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale))
  )
  const projects = resources.overview?.projectRoots ?? []
  const choosePerson = (id: Nullable<string>): void => {
    try {
      actions.setSessionPersonId(id)
      setPersonOpen(false)
    } catch (error) {
      Log.tag('Workbench').caught('选择人员失败', error)
      message.error({
        title: t('workspace.operationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  }
  return (
    <div className={styles.controls} data-tour-id="workbench-tools">
      <Popover open={personOpen} onOpenChange={setPersonOpen}>
        <PopoverAnchor asChild>
          <Button
            size="sm"
            variant="ghost"
            className={styles.resourceButton}
            aria-label={t('workbench.person')}
            onClick={() => setPersonOpen(!personOpen)}
          >
            {selected ? <PersonAvatar name={selected.name} /> : <UserCircleIcon size={18} />}
            <span>
              {selected?.name ?? t(session.personId ? 'workbench.person' : 'workbench.baseSession')}
            </span>
          </Button>
        </PopoverAnchor>
        <PopoverContent align="end" sideOffset={8} className={styles.resourcePanel}>
          <Input
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('workbench.searchPeople')}
            aria-label={t('workbench.searchPeople')}
          />
          <div className={styles.resourceList}>
            <button
              type="button"
              className={styles.resourceRow}
              data-active={session.personId === null}
              onClick={() => choosePerson(null)}
            >
              <UserCircleIcon size={24} />
              <span>{t('workbench.baseSession')}</span>
              {session.personId === null && <CheckIcon size={15} />}
            </button>
            {visible.map((person) => (
              <button
                type="button"
                key={person.id}
                className={styles.resourceRow}
                data-active={person.id === session.personId}
                onClick={() => choosePerson(person.id)}
              >
                <PersonAvatar name={person.name} />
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
          </div>
          {!instances.length && !people.loading && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setPersonOpen(false)
                void navigate('/people')
              }}
            >
              {t('people.addMember')}
            </Button>
          )}
        </PopoverContent>
      </Popover>
      <Button
        size="sm"
        variant="ghost"
        className={styles.resourceButton}
        onClick={() => void resources.showBrowser()}
      >
        <BrowserIcon size={18} />
        <span>{t('workbench.browser')}</span>
      </Button>
      <Popover open={projectsOpen} onOpenChange={setProjectsOpen}>
        <PopoverAnchor asChild>
          <Button
            size="sm"
            variant="ghost"
            className={styles.resourceButton}
            onClick={() => setProjectsOpen(!projectsOpen)}
          >
            <FolderSimpleIcon size={18} />
            <span>
              {t('workbench.projects')}
              {projects.length ? ` · ${projects.length}` : ''}
            </span>
          </Button>
        </PopoverAnchor>
        <PopoverContent align="end" sideOffset={8} className={styles.resourcePanel}>
          <div className={styles.resourceList}>
            {projects.map((project) => (
              <div key={project.path} className={styles.projectRow}>
                <button
                  type="button"
                  className={styles.resourceRow}
                  data-active={project.active}
                  title={project.path}
                  onClick={() => {
                    void resources.selectProject(project.path).then((selected) => {
                      if (selected) onFilesOpenChange(true)
                    })
                    setProjectsOpen(false)
                  }}
                >
                  <FolderSimpleIcon size={18} />
                  <span className={styles.resourceText}>
                    <strong>{projectName(project.path)}</strong>
                    <small>{project.path}</small>
                  </span>
                  {project.active && <CheckIcon size={15} />}
                </button>
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  label={t('workbench.removeProject')}
                  onClick={() => void resources.removeProject(project.path)}
                >
                  <XIcon size={14} />
                </IconButton>
              </div>
            ))}
            {resources.error && (
              <p className={styles.resourceNote} role="alert">
                {translateAppErrorMessage(locale, resources.error)}
              </p>
            )}
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void resources.clearProject().then((cleared) => {
                if (cleared) onFilesOpenChange(true)
              })
              setProjectsOpen(false)
            }}
          >
            {t('workbench.localFiles')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={resources.busy}
            onClick={() => {
              void resources.addProject().then((added) => {
                if (added) onFilesOpenChange(true)
              })
              setProjectsOpen(false)
            }}
          >
            <PlusIcon size={16} />
            {t('workbench.addProject')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onFilesOpenChange(!filesOpen)
              setProjectsOpen(false)
            }}
          >
            {t(filesOpen ? 'workbench.hideFiles' : 'workbench.showFiles')}
          </Button>
        </PopoverContent>
      </Popover>
      <ChatTopBarOverflowMenu
        sessionId={session.currentSessionId}
        sessionStarted={session.hasStartedChatSession}
        debugOpen={debugOpen}
        onToggleDebugPane={onToggleDebugPane}
      />
    </div>
  )
}
