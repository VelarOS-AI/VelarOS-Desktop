// 团队页面投影组织事实，通过唯一执行选择打开 Leader 或成员工作。
import { type ReactElement, useLayoutEffect, useState } from 'react'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { useSearchParams } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { Grid } from '@velaros-ai/ui/primitives/layout/Grid'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'
import { Result } from '@velaros-ai/velaros/core/result'

import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { usePeople } from '@/features/people/usePeople'
import { ExecutionWorkbench } from '@/features/workbench/ExecutionWorkbench'
import { selectTeamExecution, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { TeamCreateDialog } from './TeamCreateDialog'
import { TeamMembersPanel } from './TeamMembersPanel'
import { TeamRulesDialog } from './TeamRulesDialog'
import { TeamTasksPanel } from './TeamTasksPanel'
import { useTeams } from './useTeams'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)

interface TeamsSurfaceProps {
  conversationRefreshKey: number
  onOpenSettingsLocation?: (tab: 'model', focus: 'provider') => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

export function TeamsSurface(workbenchProps: TeamsSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = useTeams()
  const peopleModel = usePeople(account.status === 'ready')
  const people = peopleModel.catalog?.people ?? []
  const [search, setSearch] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const teams = model.catalog?.teams ?? []
  const team = teams.find((entry) => entry.id === search.get('team'))
  const view =
    search.get('view') === 'tasks' ? 'tasks' : search.get('view') === 'members' ? 'members' : 'work'
  const requestedSessionId = search.get('session')
  const descriptor = team?.sessions.find(
    (entry) => entry.id === (requestedSessionId || team.leaderSessionId)
  )
  const sessionId = view === 'work' && team?.archivedAt === null ? descriptor?.id : undefined
  const cached = useChatStore((state) =>
    state.chat.sessions.some((session) => session.id === sessionId && session.folderId === null)
  )
  const selected = useChatStore((state) => state.executionSelection?.sessionId)
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const teamId = team?.id
  useLayoutEffect(() => {
    if (teamId && sessionId && cached) selectTeamExecution({ teamId, sessionId })
    else selectTeamExecution(null)
    return () => {
      selectTeamExecution(null)
    }
  }, [cached, sessionId, teamId])
  const error = model.failure ?? model.error ?? peopleModel.error
  const showTeam = (id: string): void => {
    setSearch({ team: id, view: 'work' })
  }
  const openExecution = (id: string): void => {
    if (team) setSearch({ team: team.id, view: 'work', session: id })
  }

  return (
    <main className={cx('root')}>
      <header className={cx('header')}>
        <Stack gap="xs">
          <Title level={2}>{team?.name ?? t('teams.title')}</Title>
          <p className={cx('description')}>
            {team
              ? (people.find((person) => person.id === team.leaderPersonId)?.name ??
                t('teams.leader'))
              : t('teams.description')}
          </p>
        </Stack>
        <Inline gap="sm" wrap="wrap">
          {team ? (
            <>
              <Button variant="ghost" onClick={() => setSearch({})}>
                {t('teams.back')}
              </Button>
              <Button variant="outline" disabled={model.busy} onClick={() => setRulesOpen(true)}>
                {t('teams.rules')}
              </Button>
              <Button
                variant="outline"
                disabled={model.busy}
                onClick={() =>
                  void model.run(async () =>
                    Result.unwrap(
                      await rendererIpc.teams.archive({
                        teamId: team.id,
                        expectedRevision: team.revision,
                        archived: team.archivedAt === null,
                      })
                    )
                  )
                }
              >
                {t(team.archivedAt === null ? 'teams.archive' : 'teams.restore')}
              </Button>
            </>
          ) : (
            <Button disabled={model.loading || !model.catalog} onClick={() => setCreating(true)}>
              {t('teams.create')}
            </Button>
          )}
        </Inline>
      </header>
      {error && (
        <div className={cx('notice')} role="alert">
          <ActionCard
            tone="error"
            title={t('teams.operationFailed')}
            description={translateAppErrorMessage(locale, error)}
            actions={
              <Button variant="outline" onClick={model.refresh}>
                {t('common.refresh')}
              </Button>
            }
          />
        </div>
      )}
      {!model.catalog && model.loading ? (
        <Spin spinning />
      ) : !team ? (
        <div className={cx('scrollArea')}>
          <div className={cx('content')}>
            {!teams.length && (
              <ActionCard title={t('teams.emptyTitle')} description={t('teams.emptyDescription')} />
            )}
            <Grid minChildWidth="min(100%, 20rem)">
              {teams.map((entry) => (
                <ActionCard
                  key={entry.id}
                  layout="stack"
                  icon={<UsersThreeIcon size={22} />}
                  title={entry.name}
                  description={
                    people.find((person) => person.id === entry.leaderPersonId)?.name ??
                    t('teams.leader')
                  }
                  actions={
                    <Button variant="outline" onClick={() => showTeam(entry.id)}>
                      {t('teams.open')}
                    </Button>
                  }
                >
                  <Inline gap="sm">
                    <Tag variant="secondary">
                      {t('teams.members')}: {entry.members.length}
                    </Tag>
                    <Tag variant="outline">
                      {t('teams.tasks')}: {entry.tasks.length}
                    </Tag>
                    {entry.archivedAt !== null && <Tag>{t('teams.archived')}</Tag>}
                  </Inline>
                </ActionCard>
              ))}
            </Grid>
          </div>
        </div>
      ) : (
        <>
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
          {view === 'work' && descriptor?.purpose === 'task' && (
            <div className={cx('notice')}>
              <Inline gap="sm">
                <p className={cx('description')}>{t('teams.taskExecutionHint')}</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSearch({ team: team.id, view: 'tasks', task: descriptor.taskId! })
                  }
                >
                  {t('teams.tasks')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSearch({ team: team.id, view: 'work' })}
                >
                  {t('teams.leader')}
                </Button>
              </Inline>
            </div>
          )}
          <RenderErrorBoundary
            scope={`team-${team.id}-${view}`}
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => <AppShellRenderFailureResult error={error} />}
          >
            {team.archivedAt !== null && view === 'work' ? (
              <div className={cx('content')}>{t('teams.archived')}</div>
            ) : view === 'work' ? (
              <div className={cx('workbench')}>
                {hydrated && !descriptor ? (
                  <ActionCard
                    title={t('teams.noExecution')}
                    actions={
                      <Button
                        variant="outline"
                        onClick={() => setSearch({ team: team.id, view: 'work' })}
                      >
                        {t('teams.leader')}
                      </Button>
                    }
                  />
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
            showTeam(created.id)
          }}
        />
      )}
      {team && rulesOpen && (
        <TeamRulesDialog
          key={`${team.id}:${model.epoch}`}
          team={team}
          busy={model.busy}
          failure={model.failure}
          run={model.run}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </main>
  )
}
