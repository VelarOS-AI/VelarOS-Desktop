// 团队进展只展示真实任务、交付和执行记录，组织操作由负责人对话完成。
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import type { Person, Team, TeamTask } from '@velaros/ipc'
import type { ReactElement } from 'react'
import { useSearchParams } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/teams/TeamProgress.module.css'

const cx = StyleUtils.bindCx(styles)

interface TeamTasksPanelProps {
  team: Team
  people: readonly Person[]
  onOpenExecution(sessionId: string): void
}

export function TeamTasksPanel({
  team,
  people,
  onOpenExecution,
}: TeamTasksPanelProps): ReactElement {
  const { t } = useI18n()
  const [search, setSearch] = useSearchParams()
  const selected = search.has('task')
    ? team.tasks.find((task) => task.id === search.get('task'))
    : team.tasks[0]

  return (
    <section className={cx('root')} aria-label={t('teams.tasks')}>
      <div className={cx('content')}>
        {!team.tasks.length ? (
          <p className={cx('empty')}>{t('teams.noTasks')}</p>
        ) : (
          <ul className={cx('tasks')}>
            {team.tasks.map((task) => {
              const active = selected?.id === task.id
              return (
                <li key={task.id} className={cx('task')}>
                  <Button
                    variant="ghost"
                    className={cx('taskButton')}
                    aria-expanded={active}
                    onClick={() => {
                      const next = new URLSearchParams(search)
                      next.set('task', active ? '' : task.id)
                      setSearch(next)
                    }}
                  >
                    <span className={cx('taskIdentity')}>
                      <strong>{task.title}</strong>
                      <span>
                        {task.assigneePersonId
                          ? (people.find((person) => person.id === task.assigneePersonId)?.name ??
                            t('teams.unknownPerson'))
                          : t('teams.unassigned')}
                      </span>
                    </span>
                    <Tag variant={task.phase === 'accepted' ? 'success' : 'secondary'}>
                      {t(`teams.phase.${task.phase}`)}
                    </Tag>
                    <CaretDownIcon size={16} className={cx('chevron')} data-expanded={active} />
                  </Button>
                  {active && (
                    <TeamTaskDetails team={team} task={task} onOpenExecution={onOpenExecution} />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

function TeamTaskDetails({
  team,
  task,
  onOpenExecution,
}: {
  team: Team
  task: TeamTask
  onOpenExecution(sessionId: string): void
}): ReactElement {
  const { t } = useI18n()
  const dispatch = task.dispatches.at(-1)
  const runtimeStatus = useChatStore(
    (state) =>
      state.chat.sessions.find((session) => session.id === dispatch?.sessionId)?.runtime.status
  )

  return (
    <div className={cx('details')}>
      {dispatch && (
        <div className={cx('execution')}>
          {!dispatch.settled && (
            <Tag variant="outline">
              {runtimeStatus ? t(`teams.run.${runtimeStatus}`) : t('teams.pendingExecution')}
            </Tag>
          )}
          <Button size="sm" variant="outline" onClick={() => onOpenExecution(dispatch.sessionId)}>
            {t('teams.openExecution')}
          </Button>
        </div>
      )}
      <section className={cx('section')}>
        <h4>{t('teams.taskDescription')}</h4>
        <p>{task.description}</p>
      </section>
      <section className={cx('section')}>
        <h4>{t('teams.acceptanceCriteria')}</h4>
        <p>{task.acceptanceCriteria}</p>
      </section>
      {task.dependsOnTaskIds.length > 0 && (
        <section className={cx('section')}>
          <h4>{t('teams.dependsOn')}</h4>
          <Inline gap="sm" wrap="wrap">
            {task.dependsOnTaskIds.map((id) => (
              <Tag key={id} variant="outline">
                {team.tasks.find((entry) => entry.id === id)!.title}
              </Tag>
            ))}
          </Inline>
        </section>
      )}
      {task.inputRefs.length > 0 && (
        <section className={cx('section')}>
          <h4>{t('teams.materials')}</h4>
          <TaskReferences references={task.inputRefs} />
        </section>
      )}
      {task.result && (
        <section className={cx('result')}>
          <h4>{t('teams.result')}</h4>
          <p>{task.result.summary}</p>
          <TaskReferences references={task.result.artifacts} />
        </section>
      )}
      {task.review && (
        <section className={cx('section')}>
          <h4>{t('teams.reviewReason')}</h4>
          <p>{task.review.reason || t(`teams.phase.${task.phase}`)}</p>
        </section>
      )}
      {task.dispatches.length > 0 && (
        <details className={cx('history')}>
          <summary>
            {t('teams.executionHistory')} · {task.dispatches.length}
          </summary>
          <ul>
            {task.dispatches.map((entry) => (
              <ExecutionRecord
                key={entry.inputMessageId}
                entry={entry}
                onOpenExecution={onOpenExecution}
              />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function TaskReferences({ references }: { references: TeamTask['inputRefs'] }): ReactElement {
  return (
    <ul className={cx('references')}>
      {references.map((reference, index) => (
        <li key={`${reference.kind}:${index}`}>
          <span>{reference.label}</span>
          <code>{reference.kind === 'file' ? reference.path : reference.url}</code>
        </li>
      ))}
    </ul>
  )
}

function ExecutionRecord({
  entry,
  onOpenExecution,
}: {
  entry: TeamTask['dispatches'][number]
  onOpenExecution(sessionId: string): void
}): ReactElement {
  const { t, locale } = useI18n()
  const runtimeStatus = useChatStore(
    (state) => state.chat.sessions.find((session) => session.id === entry.sessionId)?.runtime.status
  )
  return (
    <li className={cx('record')}>
      <Button size="sm" variant="ghost" onClick={() => onOpenExecution(entry.sessionId)}>
        {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
          entry.createdAt
        )}
      </Button>
      <Tag variant="outline">
        {entry.settled
          ? t(`teams.outcome.${entry.settled.status}`)
          : runtimeStatus
            ? t(`teams.run.${runtimeStatus}`)
            : t('teams.pendingExecution')}
      </Tag>
      {entry.settled?.reason && <p>{entry.settled.reason}</p>}
    </li>
  )
}
