// 任务列表与实际执行、交付和验收记录；表单只持有尚未提交的字段。
import { type ReactElement, useState } from 'react'
import type { Person, Team, TeamTask } from '@velaros/ipc'
import { useSearchParams } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)
const Unassigned = 'unassigned'

interface TeamTasksPanelProps {
  team: Team
  people: readonly Person[]
  busy: boolean
  failure: Nullable<AppError>
  run(operation: () => Promise<Team>): Promise<Nullable<Team>>
  onOpenExecution(sessionId: string): void
}

export function TeamTasksPanel(props: TeamTasksPanelProps): ReactElement {
  const { team, busy, failure } = props
  const { t } = useI18n()
  const [search, setSearch] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const selected = team.tasks.find((task) => task.id === search.get('task')) ?? team.tasks[0]
  return (
    <>
      <div className={cx('taskLayout')}>
        <nav className={cx('taskList')} aria-label={t('teams.tasks')}>
          <Button disabled={busy || team.archivedAt !== null} onClick={() => setCreating(true)}>
            {t('teams.createTask')}
          </Button>
          {!team.tasks.length && <p className={cx('secondary')}>{t('teams.noTasks')}</p>}
          {team.tasks.map((task) => (
            <Button
              key={task.id}
              variant={selected?.id === task.id ? 'secondary' : 'ghost'}
              className={cx('taskButton')}
              aria-pressed={selected?.id === task.id}
              onClick={() => {
                const next = new URLSearchParams(search)
                next.set('task', task.id)
                setSearch(next)
              }}
            >
              <span>{task.title}</span>
              <Tag variant="outline">{t(`teams.phase.${task.phase}`)}</Tag>
            </Button>
          ))}
        </nav>
        <div className={cx('scrollArea')}>
          <div className={cx('taskDetails')}>
            {!creating && <TeamOperationError error={failure} />}
            {selected && <TeamTaskDetails key={selected.id} {...props} task={selected} />}
          </div>
        </div>
      </div>
      {creating && <TeamTaskCreateDialog {...props} onClose={() => setCreating(false)} />}
    </>
  )
}

function TeamTaskDetails({
  team,
  task,
  people,
  busy,
  run,
  onOpenExecution,
}: TeamTasksPanelProps & { task: TeamTask }): ReactElement {
  const { t, locale } = useI18n()
  const [reason, setReason] = useState('')
  const dispatch = task.dispatches.at(-1)
  const runtimeStatus = useChatStore(
    (state) =>
      state.chat.sessions.find((session) => session.id === dispatch?.sessionId)?.runtime.status
  )
  const mutating = busy || team.archivedAt !== null
  const unfinished = Boolean(dispatch && !dispatch.settled)
  const canDispatch =
    !mutating &&
    !unfinished &&
    task.phase === 'open' &&
    Boolean(task.assigneePersonId) &&
    task.dependsOnTaskIds.every(
      (id) => team.tasks.find((entry) => entry.id === id)?.phase === 'accepted'
    )
  const dispatchTask = async (): Promise<void> => {
    const updated = await run(
      async () =>
        Result.unwrap(
          await rendererIpc.teams.dispatchTask({
            teamId: team.id,
            expectedRevision: team.revision,
            taskId: task.id,
          })
        ).team
    )
    const sessionId = updated?.tasks
      .find((entry) => entry.id === task.id)
      ?.dispatches.at(-1)?.sessionId
    if (sessionId) onOpenExecution(sessionId)
  }
  const review = async (decision: 'accept' | 'revise'): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.reviewTask({
            teamId: team.id,
            expectedRevision: team.revision,
            taskId: task.id,
            decision,
            reason: reason.trim(),
          })
        )
      )
    )
      setReason('')
  }
  return (
    <>
      <header className={cx('taskHeader')}>
        <div className={cx('heading')}>
          <h3>{task.title}</h3>
          <Tag variant={task.phase === 'accepted' ? 'success' : 'secondary'}>
            {t(`teams.phase.${task.phase}`)}
          </Tag>
          {unfinished && (
            <Tag variant="outline">
              {runtimeStatus ? t(`teams.run.${runtimeStatus}`) : t('teams.pendingExecution')}
            </Tag>
          )}
        </div>
        <Inline gap="sm" wrap="wrap">
          {task.phase === 'open' && !unfinished && (
            <Button disabled={!canDispatch} onClick={() => void dispatchTask()}>
              {t('teams.dispatch')}
            </Button>
          )}
          {dispatch && (
            <Button variant="outline" onClick={() => onOpenExecution(dispatch.sessionId)}>
              {t('teams.openExecution')}
            </Button>
          )}
          {task.phase !== 'accepted' && task.phase !== 'cancelled' && (
            <Button
              variant="ghost"
              disabled={mutating}
              onClick={() =>
                void run(async () =>
                  Result.unwrap(
                    await rendererIpc.teams.cancelTask({
                      teamId: team.id,
                      expectedRevision: team.revision,
                      taskId: task.id,
                    })
                  )
                )
              }
            >
              {t('teams.cancelTask')}
            </Button>
          )}
        </Inline>
      </header>
      <div className={cx('assignee')}>
        <Label htmlFor={`team-task-assignee-${task.id}`}>{t('teams.assignee')}</Label>
        <Select
          id={`team-task-assignee-${task.id}`}
          value={task.assigneePersonId ?? Unassigned}
          disabled={mutating || unfinished || task.phase !== 'open'}
          onChange={(personId) => {
            if (personId !== Unassigned)
              void run(async () =>
                Result.unwrap(
                  await rendererIpc.teams.assignTask({
                    teamId: team.id,
                    expectedRevision: team.revision,
                    taskId: task.id,
                    personId,
                  })
                )
              )
          }}
          options={[
            { value: Unassigned, label: t('teams.unassigned') },
            ...team.members.map((member) => ({
              value: member.personId,
              label:
                people.find((person) => person.id === member.personId)?.name ??
                t('teams.unknownPerson'),
            })),
          ]}
        />
      </div>
      <section className={cx('taskSection')}>
        <h4>{t('teams.taskDescription')}</h4>
        <p className={cx('textBlock')}>{task.description}</p>
      </section>
      <section className={cx('taskSection')}>
        <h4>{t('teams.acceptanceCriteria')}</h4>
        <p className={cx('textBlock')}>{task.acceptanceCriteria}</p>
      </section>
      {task.dependsOnTaskIds.length > 0 && (
        <section className={cx('taskSection')}>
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
      {task.result && (
        <section className={cx('taskSection')}>
          <h4>{t('teams.result')}</h4>
          <p className={cx('textBlock')}>{task.result.summary}</p>
          {task.result.artifacts.map((artifact, index) => (
            <div key={`${artifact.kind}:${index}`} className={cx('artifactRow')}>
              <span>{artifact.label}</span>
              <code className={cx('artifact')}>
                {artifact.kind === 'file' ? artifact.path : artifact.url}
              </code>
            </div>
          ))}
        </section>
      )}
      {task.review && (
        <section className={cx('taskSection')}>
          <h4>{t('teams.reviewReason')}</h4>
          <p className={cx('textBlock')}>{task.review.reason || t(`teams.phase.${task.phase}`)}</p>
        </section>
      )}
      {task.phase === 'review' && (
        <Stack gap="sm">
          <Label htmlFor="team-task-review">{t('teams.reviewReason')}</Label>
          <Textarea
            id="team-task-review"
            rows={3}
            value={reason}
            disabled={mutating}
            onChange={(event) => setReason(event.target.value)}
          />
          <Inline gap="sm">
            <Button disabled={mutating} onClick={() => void review('accept')}>
              {t('teams.accept')}
            </Button>
            <Button
              variant="outline"
              disabled={mutating || !reason.trim()}
              onClick={() => void review('revise')}
            >
              {t('teams.revise')}
            </Button>
          </Inline>
        </Stack>
      )}
      {task.dispatches.length > 0 && (
        <details className={cx('executionHistory')}>
          <summary>
            {t('teams.executionHistory')} · {task.dispatches.length}
          </summary>
          <ul>
            {task.dispatches.map((entry) => (
              <li key={entry.inputMessageId} className={cx('executionRow')}>
                <Button size="sm" variant="ghost" onClick={() => onOpenExecution(entry.sessionId)}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(entry.createdAt)}
                </Button>
                <Tag variant="outline">
                  {entry.settled
                    ? t(`teams.outcome.${entry.settled.status}`)
                    : runtimeStatus
                      ? t(`teams.run.${runtimeStatus}`)
                      : t('teams.pendingExecution')}
                </Tag>
                {entry.settled?.reason && <p className={cx('secondary')}>{entry.settled.reason}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

function TeamTaskCreateDialog({
  team,
  people,
  busy,
  failure,
  run,
  onClose,
}: TeamTasksPanelProps & { onClose(): void }): ReactElement {
  const { t } = useI18n()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('')
  const [assignee, setAssignee] = useState(Unassigned)
  const [dependencies, setDependencies] = useState<string[]>([])
  const create = async (): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.createTask({
            teamId: team.id,
            expectedRevision: team.revision,
            title: title.trim(),
            description: description.trim(),
            acceptanceCriteria: acceptanceCriteria.trim(),
            assigneePersonId: assignee === Unassigned ? null : assignee,
            dependsOnTaskIds: dependencies,
            inputRefs: [],
          })
        )
      )
    )
      onClose()
  }
  return (
    <SettingsPanelDialog
      open
      title={t('teams.createTask')}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={busy || !title.trim() || !description.trim() || !acceptanceCriteria.trim()}
            onClick={() => void create()}
          >
            {t('teams.createTask')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TeamOperationError error={failure} />
        <Stack gap="xs">
          <Label htmlFor="team-task-title">{t('teams.taskTitle')}</Label>
          <Input
            id="team-task-title"
            value={title}
            disabled={busy}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor="team-task-description">{t('teams.taskDescription')}</Label>
          <Textarea
            id="team-task-description"
            value={description}
            disabled={busy}
            onChange={(event) => setDescription(event.target.value)}
            rows={4}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor="team-task-criteria">{t('teams.acceptanceCriteria')}</Label>
          <Textarea
            id="team-task-criteria"
            value={acceptanceCriteria}
            disabled={busy}
            onChange={(event) => setAcceptanceCriteria(event.target.value)}
            rows={3}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor="team-task-assignee">{t('teams.assignee')}</Label>
          <Select
            id="team-task-assignee"
            value={assignee}
            onChange={setAssignee}
            disabled={busy}
            options={[
              { value: Unassigned, label: t('teams.unassigned') },
              ...team.members.map((member) => ({
                value: member.personId,
                label:
                  people.find((person) => person.id === member.personId)?.name ??
                  t('teams.unknownPerson'),
              })),
            ]}
          />
        </Stack>
        {team.tasks.length > 0 && (
          <fieldset className={cx('dependencies')}>
            <legend>{t('teams.dependsOn')}</legend>
            {team.tasks.map((task) => (
              <label key={task.id}>
                <input
                  type="checkbox"
                  checked={dependencies.includes(task.id)}
                  disabled={busy}
                  onChange={(event) =>
                    setDependencies((current) =>
                      event.target.checked
                        ? [...current, task.id]
                        : current.filter((id) => id !== task.id)
                    )
                  }
                />
                <span>{task.title}</span>
              </label>
            ))}
          </fieldset>
        )}
      </Stack>
    </SettingsPanelDialog>
  )
}
