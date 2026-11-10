// 团队目录和团队内导航；执行内容复用唯一工作台，会话选择不拥有另一份运行状态。
import { type ReactElement, useLayoutEffect, useState } from 'react'
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { useSearchParams } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { usePeople } from '@/features/people/usePeople'
import {
  ExecutionWorkbench,
  type ExecutionWorkbenchProps,
} from '@/features/workbench/ExecutionWorkbench'
import { selectTeamExecution, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { TeamCreateDialog } from './TeamCreateDialog'
import { TeamMembersPanel } from './TeamMembersPanel'
import { TeamSettingsDialog } from './TeamSettingsDialog'
import { TeamTasksPanel } from './TeamTasksPanel'
import { useTeams } from './useTeams'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function TeamsSurface(workbenchProps: ExecutionWorkbenchProps): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = useTeams()
  const peopleModel = usePeople(account.status === 'ready')
  const people = peopleModel.catalog?.people ?? []
  const [search, setSearch] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const teams = model.catalog?.teams ?? []
  const team = teams.find((entry) => entry.id === search.get('team'))
  const view =
    search.get('view') === 'tasks' ? 'tasks' : search.get('view') === 'members' ? 'members' : 'work'
  const descriptor = team?.sessions.find(
    (entry) => entry.id === (search.get('session') || team.leaderSessionId)
  )
  const sessionId = view === 'work' && team?.archivedAt === null ? descriptor?.id : undefined
  const cached = useChatStore((state) =>
    state.chat.sessions.some((session) => session.id === sessionId && session.folderId === null)
  )
  const selected = useChatStore((state) => state.executionSelection?.sessionId)
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const teamId = team?.id
  useLayoutEffect(() => {
    selectTeamExecution(teamId && sessionId && cached ? { teamId, sessionId } : null)
    return () => {
      selectTeamExecution(null)
    }
  }, [cached, sessionId, teamId])
  const error = model.error ?? peopleModel.error
  const openExecution = (id: string): void => {
    if (team) setSearch({ team: team.id, view: 'work', session: id })
  }

  return (
    <main className={cx('root')}>
      <header className={cx('header')}>
        <div className={cx('heading')}>
          {team && (
            <IconButton
              size="icon-sm"
              variant="ghost"
              label={t('teams.back')}
              onClick={() => setSearch({})}
            >
              <ArrowLeftIcon size={18} />
            </IconButton>
          )}
          <Title level={2}>{team?.name ?? t('teams.title')}</Title>
          {team && team.archivedAt !== null && <Tag>{t('teams.archived')}</Tag>}
          {team && (
            <Tabs
              value={view}
              onValueChange={(next) => setSearch({ team: team.id, view: next })}
              className={cx('tabs')}
            >
              <TabsList>
                <TabsTrigger value="work">{t('teams.work')}</TabsTrigger>
                <TabsTrigger value="tasks">{t('teams.tasks')}</TabsTrigger>
                <TabsTrigger value="members">{t('teams.members')}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </div>
        {team ? (
          <Button variant="ghost" disabled={model.busy} onClick={() => setSettingsOpen(true)}>
            {t('common.settings')}
          </Button>
        ) : (
          <Button disabled={model.loading || !model.catalog} onClick={() => setCreating(true)}>
            {t('teams.create')}
          </Button>
        )}
      </header>
      {error && (
        <div className={cx('notice')} role="alert">
          <p>{translateAppErrorMessage(locale, error)}</p>
          <Button size="sm" variant="ghost" onClick={model.refresh}>
            {t('common.refresh')}
          </Button>
        </div>
      )}
      {!model.catalog && model.loading ? (
        <Spin spinning />
      ) : !team ? (
        <div className={cx('scrollArea')}>
          <div className={cx('content')}>
            {!teams.length ? (
              <p className={cx('empty')}>{t('teams.emptyTitle')}</p>
            ) : (
              <ul className={cx('teamList')}>
                {teams.map((entry) => (
                  <li key={entry.id}>
                    <Button
                      variant="ghost"
                      className={cx('teamRow')}
                      onClick={() => setSearch({ team: entry.id, view: 'work' })}
                    >
                      <UsersThreeIcon size={20} />
                      <span className={cx('rowIdentity')}>
                        <strong>{entry.name}</strong>
                        <span className={cx('secondary')}>
                          {people.find((person) => person.id === entry.leaderPersonId)?.name ??
                            t('teams.unknownPerson')}
                        </span>
                      </span>
                      <span className={cx('rowCounts')}>
                        {t('teams.members')} {entry.members.length} · {t('teams.tasks')}{' '}
                        {entry.tasks.length}
                      </span>
                      {entry.archivedAt !== null && <Tag>{t('teams.archived')}</Tag>}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <>
          {view === 'work' && descriptor?.purpose === 'task' && (
            <div className={cx('executionNavigation')}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSearch({ team: team.id, view: 'work' })}
              >
                {t('teams.leader')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setSearch({ team: team.id, view: 'tasks', task: descriptor.taskId! })
                }
              >
                {team.tasks.find((task) => task.id === descriptor.taskId)!.title}
              </Button>
            </div>
          )}
          <RenderErrorBoundary
            scope={`team-${team.id}-${view}`}
            selfHeal={renderErrorSelfHealPort}
            fallback={(failure) => <AppShellRenderFailureResult error={failure} />}
          >
            {team.archivedAt !== null && view === 'work' ? (
              <p className={cx('empty')}>{t('teams.archived')}</p>
            ) : view === 'work' ? (
              <div className={cx('workbench')}>
                {hydrated && !descriptor ? (
                  <div className={cx('empty')}>
                    <p>{t('teams.noExecution')}</p>
                    <Button
                      variant="ghost"
                      onClick={() => setSearch({ team: team.id, view: 'work' })}
                    >
                      {t('teams.leader')}
                    </Button>
                  </div>
                ) : hydrated && cached && selected === sessionId ? (
                  <ExecutionWorkbench {...workbenchProps} />
                ) : (
                  <Spin spinning />
                )}
              </div>
            ) : view === 'tasks' ? (
              <TeamTasksPanel
                key={`${team.id}:${model.epoch}`}
                team={team}
                people={people}
                busy={model.busy}
                failure={model.failure}
                run={model.run}
                onOpenExecution={openExecution}
              />
            ) : (
              <TeamMembersPanel
                key={`${team.id}:${model.epoch}`}
                team={team}
                people={people}
                busy={model.busy}
                failure={model.failure}
                run={model.run}
              />
            )}
          </RenderErrorBoundary>
        </>
      )}
      {creating && (
        <TeamCreateDialog
          key={model.epoch}
          people={people}
          busy={model.busy}
          failure={model.failure}
          onCreate={model.run}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false)
            setSearch({ team: created.id, view: 'work' })
          }}
        />
      )}
      {team && settingsOpen && (
        <TeamSettingsDialog
          key={`${team.id}:${model.epoch}`}
          team={team}
          busy={model.busy}
          failure={model.failure}
          run={model.run}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </main>
  )
}
