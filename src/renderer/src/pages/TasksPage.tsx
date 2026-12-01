import { type ReactElement, useEffect, useState } from 'react'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type {
  ScheduledTask,
  ScheduledTaskCommand,
  ScheduledTaskDraft,
  ScheduledTaskSnapshot,
} from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  TaskDetail,
  TaskDetailHeader,
  TaskDetailRow,
  TaskDetailSection,
  TaskDetailSections,
  TaskList,
  TaskListRow,
  TaskWorkspace,
  TaskWorkspacePane,
  TaskWorkspaceRail,
} from '@velaros-ai/ui/product/layout/TaskWorkspace'
import { Result } from '@velaros-ai/velaros/core/result'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/pages/TasksPage.module.css'

interface TaskEditor {
  id?: string
  draft: ScheduledTaskDraft
}

function newDraft(): ScheduledTaskDraft {
  const local = new Date(Date.now() + 5 * 60_000)
  const wall = new Date(local.getTime() - local.getTimezoneOffset() * 60_000)
  return {
    name: '',
    prompt: '',
    workflow: 'compose',
    enabled: true,
    schedule: { frequency: 'once', start: wall.toISOString().slice(0, 16) },
  }
}

export default function TasksPage(): ReactElement {
  const { t, locale } = useI18n()
  const [snapshot, setSnapshot] = useState<ScheduledTaskSnapshot>()
  const [selected, setSelected] = useState<string>()
  const [editor, setEditor] = useState<TaskEditor>()
  const [removing, setRemoving] = useState<ScheduledTask>()
  const [error, setError] = useState<unknown>()
  const [submitError, setSubmitError] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const task = snapshot?.tasks.find(({ id }) => id === selected)

  useEffect(() => {
    let latest = 0
    let disposed = false
    const refresh = async () => {
      const request = ++latest
      try {
        const result = await rendererIpc.scheduledTasks.list()
        if (disposed || latest !== request) return
        setSnapshot(Result.unwrap(result))
        setError(undefined)
      } catch (reason) {
        if (!disposed && latest === request) setError(reason)
      }
    }
    const unsubscribe = rendererIpc.scheduledTasks.onChanged(() => void refresh())
    void refresh()
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [])

  const edit = (item?: ScheduledTask): void => {
    setSubmitError(undefined)
    if (item) {
      const { id, nextAt: _nextAt, ...draft } = item
      setEditor({ id, draft })
    } else setEditor({ draft: newDraft() })
  }
  const command = async (input: ScheduledTaskCommand): Promise<boolean> => {
    setPending(true)
    setSubmitError(undefined)
    try {
      Result.unwrap(await rendererIpc.scheduledTasks.command(input))
      return true
    } catch (reason) {
      setSubmitError(reason)
      return false
    } finally {
      setPending(false)
    }
  }
  const change = (fields: Partial<ScheduledTaskDraft>): void => {
    setEditor((value) => value && { ...value, draft: { ...value.draft, ...fields } })
  }
  const date = (value: number) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(value)

  return (
    <main className={styles.root}>
      <div className={styles.scrollArea}>
        <div className={styles.content}>
          <header className={styles.pageHeader}>
            <div className={styles.pageHeading}>
              <Title level={2}>{t('tasksPage.scheduledTitle')}</Title>
              <span className={styles.pageDescription}>{t('tasksPage.scheduledDescription')}</span>
            </div>
            <Button size="sm" onClick={() => edit()}>
              <PlusIcon size={16} /> {t('tasksPage.add')}
            </Button>
          </header>

          {Boolean(error || (submitError && !editor && !removing)) && (
            <div className={styles.emptyState} role="alert">
              {translateAppErrorMessage(locale, error || submitError)}
            </div>
          )}
          <TaskWorkspace detailOpen={Boolean(task)}>
            <TaskWorkspaceRail>
              <section className={styles.section} data-tour-id="scheduled-task-list">
                {!snapshot && !error && (
                  <div className={styles.loadingRow}>
                    <Spin spinning />
                  </div>
                )}
                {snapshot?.tasks.length === 0 && (
                  <div className={styles.emptyState}>{t('tasksPage.scheduledEmpty')}</div>
                )}
                <TaskList>
                  {snapshot?.tasks.map((item) => {
                    const running = snapshot.runs.some(
                      (run) => run.taskId === item.id && run.status === 'running'
                    )
                    const expired =
                      item.nextAt === null &&
                      item.schedule.frequency === 'once' &&
                      new Date(item.schedule.start).getTime() <= Date.now()
                    const lastScheduledRun = snapshot.runs.find(
                      (run) => run.taskId === item.id && run.trigger === 'scheduled'
                    )
                    const next =
                      item.nextAt !== null
                        ? date(item.nextAt)
                        : t(
                            `tasksPage.status.${expired ? (lastScheduledRun?.status ?? 'expired') : 'paused'}`
                          )
                    return (
                      <TaskListRow
                        key={item.id}
                        leading={<ClockIcon size={18} />}
                        title={item.name}
                        metadata={t(`tasksPage.frequency.${item.schedule.frequency}`)}
                        trailing={running ? t('tasksPage.status.running') : next}
                        selected={task?.id === item.id}
                        subdued={!item.enabled}
                        forceActionsVisible={running}
                        onSelect={() => setSelected(item.id)}
                        actions={
                          <>
                            <IconButton
                              label={t(running ? 'tasksPage.stop' : 'tasksPage.runNow')}
                              variant="ghost"
                              size="icon-sm"
                              disabled={pending}
                              onClick={() =>
                                void command({ action: running ? 'cancel' : 'run', id: item.id })
                              }
                            >
                              {running ? <StopIcon /> : <PlayIcon />}
                            </IconButton>
                            <IconButton
                              label={t(item.enabled ? 'tasksPage.pause' : 'tasksPage.enable')}
                              variant="ghost"
                              size="icon-sm"
                              disabled={pending || expired}
                              onClick={() =>
                                void command({
                                  action: item.enabled ? 'pause' : 'enable',
                                  id: item.id,
                                })
                              }
                            >
                              {item.enabled ? <PauseIcon /> : <ClockIcon />}
                            </IconButton>
                            <IconButton
                              label={t('tasksPage.edit')}
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => edit(item)}
                            >
                              <PencilSimpleIcon />
                            </IconButton>
                            <IconButton
                              label={t('tasksPage.delete')}
                              variant="ghost"
                              size="icon-sm"
                              disabled={running}
                              onClick={() => {
                                setSubmitError(undefined)
                                setRemoving(item)
                              }}
                            >
                              <TrashIcon />
                            </IconButton>
                          </>
                        }
                      />
                    )
                  })}
                </TaskList>
              </section>
            </TaskWorkspaceRail>
            {task && (
              <TaskWorkspacePane ariaLabel={t('tasksPage.history')}>
                <TaskDetail>
                  <TaskDetailHeader>
                    <Title level={3}>{task.name}</Title>
                  </TaskDetailHeader>
                  <TaskDetailSections>
                    <TaskDetailSection>
                      <TaskDetailRow
                        label={t('tasksPage.workflowLabel')}
                        value={t(`tasksPage.workflow.${task.workflow}`)}
                      />
                      <p className={styles.runText}>{task.prompt}</p>
                    </TaskDetailSection>
                    <TaskDetailSection>
                      <Title level={4}>{t('tasksPage.history')}</Title>
                      {snapshot?.runs
                        .filter(({ taskId }) => taskId === task.id)
                        .map((run) => (
                          <details key={run.id} className={styles.runRecord}>
                            <summary>
                              {date(run.startedAt)} · {t(`tasksPage.status.${run.status}`)}
                            </summary>
                            {run.text && <p className={styles.runText}>{run.text}</p>}
                          </details>
                        ))}
                      {!snapshot?.runs.some(({ taskId }) => taskId === task.id) && (
                        <span className={styles.pageDescription}>{t('tasksPage.noRuns')}</span>
                      )}
                    </TaskDetailSection>
                  </TaskDetailSections>
                </TaskDetail>
              </TaskWorkspacePane>
            )}
          </TaskWorkspace>
        </div>
      </div>

      <SettingsPanelDialog
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !pending) setEditor(undefined)
        }}
        title={t(editor?.id ? 'tasksPage.edit' : 'tasksPage.add')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => setEditor(undefined)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="scheduled-task-form" size="sm" disabled={pending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        {editor && (
          <form
            id="scheduled-task-form"
            className={styles.fields}
            onSubmit={(event) => {
              event.preventDefault()
              void command({ action: 'save', ...editor }).then((ok) => {
                if (ok) setEditor(undefined)
              })
            }}
          >
            <label>
              {t('tasksPage.name')}
              <Input
                required
                maxLength={120}
                value={editor.draft.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            </label>
            <label>
              {t('tasksPage.prompt')}
              <textarea
                required
                maxLength={24000}
                rows={5}
                value={editor.draft.prompt}
                onChange={(event) => change({ prompt: event.target.value })}
              />
            </label>
            <label>
              {t('tasksPage.workflowLabel')}
              <select
                value={editor.draft.workflow}
                onChange={(event) =>
                  change({ workflow: event.target.value === 'review' ? 'review' : 'compose' })
                }
              >
                <option value="compose">{t('tasksPage.workflow.compose')}</option>
                <option value="review">{t('tasksPage.workflow.review')}</option>
              </select>
            </label>
            <label>
              {t('tasksPage.frequencyLabel')}
              <select
                value={editor.draft.schedule.frequency}
                onChange={(event) =>
                  change({
                    schedule: {
                      ...editor.draft.schedule,
                      frequency: event.target.value as ScheduledTaskDraft['schedule']['frequency'],
                    },
                  })
                }
              >
                {(['once', 'daily', 'weekly'] as const).map((frequency) => (
                  <option key={frequency} value={frequency}>
                    {t(`tasksPage.frequency.${frequency}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('tasksPage.firstRun')}
              <Input
                type="datetime-local"
                required
                value={editor.draft.schedule.start}
                onChange={(event) =>
                  change({ schedule: { ...editor.draft.schedule, start: event.target.value } })
                }
              />
            </label>
            <label className={styles.checkbox}>
              <input
                type="checkbox"
                checked={editor.draft.enabled}
                onChange={(event) => change({ enabled: event.target.checked })}
              />{' '}
              {t('tasksPage.enabled')}
            </label>
            {Boolean(submitError) && (
              <p role="alert">{translateAppErrorMessage(locale, submitError)}</p>
            )}
          </form>
        )}
      </SettingsPanelDialog>

      <SettingsPanelDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open && !pending) setRemoving(undefined)
        }}
        title={t('tasksPage.delete')}
        description={t('tasksPage.deleteDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setRemoving(undefined)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={pending}
              onClick={() => {
                if (removing)
                  void command({ action: 'delete', id: removing.id }).then((ok) => {
                    if (ok) setRemoving(undefined)
                  })
              }}
            >
              {t('tasksPage.delete')}
            </Button>
          </>
        }
      >
        {Boolean(submitError) && (
          <p role="alert">{translateAppErrorMessage(locale, submitError)}</p>
        )}
      </SettingsPanelDialog>
    </main>
  )
}
