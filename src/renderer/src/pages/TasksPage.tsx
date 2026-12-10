import { type ReactElement, useEffect, useState } from 'react'
import {
  ClockCounterClockwiseIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  StopIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import type {
  ScheduledTask,
  ScheduledTaskCommand,
  ScheduledTaskDraft,
  ScheduledTaskSnapshot,
} from '@velaros/ipc'

import { Badge } from '@velaros-ai/ui/primitives/display/Badge'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { Result } from '@velaros-ai/velaros/core/result'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/pages/TasksPage.module.css'

interface TaskEditor {
  id?: string
  draft: ScheduledTaskDraft
}

type ScheduleFrequency = ScheduledTaskDraft['schedule']['frequency']

function newDraft(): ScheduledTaskDraft {
  const local = new Date(Date.now() + 5 * 60_000)
  const wall = new Date(local.getTime() - local.getTimezoneOffset() * 60_000)
  return {
    name: '',
    prompt: '',
    enabled: false,
    schedule: { frequency: 'once', start: wall.toISOString().slice(0, 16) },
  }
}

function isTrialReady(task: ScheduledTask): boolean {
  return task.readiness === 'ready' && task.workflow !== null
}

export default function TasksPage(): ReactElement {
  const { t, locale } = useI18n()
  const [snapshot, setSnapshot] = useState<ScheduledTaskSnapshot>()
  const [editor, setEditor] = useState<TaskEditor>()
  const [removing, setRemoving] = useState<ScheduledTask>()
  const [expandedId, setExpandedId] = useState<Nullable<string>>(null)
  const [error, setError] = useState<unknown>()
  const [submitError, setSubmitError] = useState<unknown>()
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let latest = 0
    let disposed = false
    const refresh = async (): Promise<void> => {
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

  const edit = (item?: ScheduledTask): void => {
    setSubmitError(undefined)
    if (!item) {
      setEditor({ draft: newDraft() })
      return
    }
    const { id, nextAt: _nextAt, readiness: _readiness, workflow: _workflow, ...draft } = item
    setEditor({ id, draft })
  }

  const date = (value: number): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(value)

  const updateDraft = (patch: Partial<ScheduledTaskDraft>): void => {
    setEditor((current) => current && { ...current, draft: { ...current.draft, ...patch } })
  }

  return (
    <main className={styles.root}>
      <div className={styles.scrollArea}>
        <div className={styles.content}>
          <section className={styles.section} data-tour-id="scheduled-task-list">
            <div className={styles.sectionHeader}>
              <div className={styles.sectionHeading}>
                <Title level={3}>{t('tasksPage.scheduledTitle')}</Title>
                <span className={styles.sectionDescription}>
                  {t('tasksPage.scheduledDescription')}
                </span>
              </div>
              <Button size="sm" onClick={() => edit()} disabled={Boolean(editor)}>
                <PlusIcon />
                {t('tasksPage.newTask')}
              </Button>
            </div>
            {Boolean(error || (submitError && !editor && !removing)) && (
              <div className={styles.emptyState} role="alert">
                {translateAppErrorMessage(locale, error || submitError)}
              </div>
            )}
            {editor && (
              <form
                className={styles.formCard}
                onSubmit={(event) => {
                  event.preventDefault()
                  void command({ action: 'save', ...editor }).then((ok) => {
                    if (ok) setEditor(undefined)
                  })
                }}
              >
                <div className={styles.formField}>
                  <label className={styles.formLabel} htmlFor="scheduled-task-name">
                    {t('tasksPage.fieldName')}
                  </label>
                  <Input
                    id="scheduled-task-name"
                    required
                    maxLength={120}
                    value={editor.draft.name}
                    placeholder={t('tasksPage.fieldNamePlaceholder')}
                    onChange={(event) => updateDraft({ name: event.target.value })}
                  />
                </div>
                <div className={styles.formField}>
                  <label className={styles.formLabel} htmlFor="scheduled-task-prompt">
                    {t('tasksPage.fieldPrompt')}
                  </label>
                  <Textarea
                    id="scheduled-task-prompt"
                    required
                    maxLength={24000}
                    rows={3}
                    value={editor.draft.prompt}
                    placeholder={t('tasksPage.fieldPromptPlaceholder')}
                    onChange={(event) => updateDraft({ prompt: event.target.value })}
                  />
                </div>
                <div className={styles.formField}>
                  <span className={styles.formLabel}>{t('tasksPage.fieldSchedule')}</span>
                  <SegmentedControl<ScheduleFrequency>
                    ariaLabel={t('tasksPage.fieldSchedule')}
                    value={editor.draft.schedule.frequency}
                    options={[
                      { value: 'once', label: t('tasksPage.scheduleOnce') },
                      { value: 'daily', label: t('tasksPage.scheduleDaily') },
                      { value: 'weekly', label: t('tasksPage.scheduleWeekly') },
                    ]}
                    onChange={(frequency) =>
                      updateDraft({ schedule: { ...editor.draft.schedule, frequency } })
                    }
                  />
                </div>
                <div className={styles.formField}>
                  <label className={styles.formLabel} htmlFor="scheduled-task-start">
                    {t('tasksPage.fieldStartAt')}
                  </label>
                  <Input
                    id="scheduled-task-start"
                    type="datetime-local"
                    required
                    value={editor.draft.schedule.start}
                    onChange={(event) =>
                      updateDraft({
                        schedule: { ...editor.draft.schedule, start: event.target.value },
                      })
                    }
                  />
                </div>
                <div className={styles.formActions}>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setEditor(undefined)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button type="submit" disabled={pending}>
                    {editor.id ? t('common.save') : t('tasksPage.createTask')}
                  </Button>
                </div>
                {Boolean(submitError) && (
                  <p role="alert">{translateAppErrorMessage(locale, submitError)}</p>
                )}
              </form>
            )}
            {!snapshot && !error && (
              <div className={styles.loadingRow}>
                <Spin spinning />
              </div>
            )}
            {snapshot?.tasks.length === 0 && (
              <div className={styles.emptyState}>{t('tasksPage.scheduledEmpty')}</div>
            )}
            {snapshot?.tasks.map((task) => {
              const running = snapshot.runs.some(
                (run) => run.taskId === task.id && run.status === 'running'
              )
              const ready = isTrialReady(task)
              const lastRun = snapshot.runs.find((run) => run.taskId === task.id)
              const next =
                task.nextAt === null
                  ? t(('tasksPage.status.' + task.readiness) as Parameters<typeof t>[0])
                  : date(task.nextAt)
              return (
                <article key={task.id} className={styles.taskCard}>
                  <div className={styles.taskCardTop}>
                    <div className={styles.taskTitleRow}>
                      <span className={styles.taskName}>{task.name}</span>
                      <span className={styles.taskPrompt}>{task.prompt}</span>
                    </div>
                    <Switch
                      checked={task.enabled}
                      disabled={!ready || pending}
                      aria-label={t(
                        task.enabled ? 'tasksPage.disableTask' : 'tasksPage.enableTask'
                      )}
                      onCheckedChange={(enabled) =>
                        void command({ action: enabled ? 'enable' : 'pause', id: task.id })
                      }
                    />
                  </div>
                  <div className={styles.taskMetaRow}>
                    <span className={styles.taskMetaItem}>
                      {t(
                        ('tasksPage.frequency.' + task.schedule.frequency) as Parameters<
                          typeof t
                        >[0]
                      )}
                    </span>
                    <span className={styles.taskMetaItem}>
                      {t('tasksPage.nextRun')}: {next}
                    </span>
                    <span className={styles.taskMetaItem}>
                      {t('tasksPage.lastRun')}:{' '}
                      {lastRun ? date(lastRun.startedAt) : t('tasksPage.noRuns')}
                    </span>
                    <Badge variant={ready ? 'default' : 'outline'}>
                      {t(('tasksPage.status.' + task.readiness) as Parameters<typeof t>[0])}
                    </Badge>
                  </div>
                  <div className={styles.taskActions}>
                    <IconButton
                      label={t(
                        running
                          ? 'tasksPage.stop'
                          : ready
                            ? 'tasksPage.runNow'
                            : 'tasksPage.trialRun'
                      )}
                      title={t(
                        running
                          ? 'tasksPage.stop'
                          : ready
                            ? 'tasksPage.runNow'
                            : 'tasksPage.trialRun'
                      )}
                      disabled={pending}
                      onClick={() =>
                        void command({
                          action: running ? 'cancel' : ready ? 'run' : 'trial',
                          id: task.id,
                        })
                      }
                    >
                      {running ? <StopIcon /> : <PlayIcon />}
                    </IconButton>
                    <IconButton
                      label={t('tasksPage.runHistory')}
                      title={t('tasksPage.runHistory')}
                      onClick={() =>
                        setExpandedId((current) => (current === task.id ? null : task.id))
                      }
                    >
                      <ClockCounterClockwiseIcon />
                    </IconButton>
                    <IconButton
                      label={t('tasksPage.editTask')}
                      title={t('tasksPage.editTask')}
                      onClick={() => edit(task)}
                    >
                      <PencilSimpleIcon />
                    </IconButton>
                    <IconButton
                      label={t('tasksPage.deleteTask')}
                      title={t('tasksPage.deleteTask')}
                      variant="destructiveGhost"
                      disabled={running || pending}
                      onClick={() => {
                        setSubmitError(undefined)
                        setRemoving(task)
                      }}
                    >
                      <TrashIcon />
                    </IconButton>
                  </div>
                  {expandedId === task.id && (
                    <div className={styles.runHistory}>
                      {snapshot.runs
                        .filter((run) => run.taskId === task.id)
                        .map((run) => (
                          <details key={run.id} className={styles.runRow}>
                            <summary>
                              {t(('tasksPage.trigger.' + run.trigger) as Parameters<typeof t>[0])} ·{' '}
                              {date(run.startedAt)} ·{' '}
                              {t(('tasksPage.runStatus.' + run.status) as Parameters<typeof t>[0])}
                            </summary>
                            {run.text && <p className={styles.runDetail}>{run.text}</p>}
                          </details>
                        ))}
                      {!snapshot.runs.some((run) => run.taskId === task.id) && (
                        <span className={styles.sectionDescription}>{t('tasksPage.noRuns')}</span>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </section>
        </div>
      </div>
      <SettingsPanelDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open && !pending) setRemoving(undefined)
        }}
        title={t('tasksPage.deleteDialogTitle', { name: removing?.name ?? '' })}
        description={t('tasksPage.deleteDialogDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => setRemoving(undefined)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => {
                if (removing)
                  void command({ action: 'delete', id: removing.id }).then((ok) => {
                    if (ok) setRemoving(undefined)
                  })
              }}
            >
              {t('tasksPage.deleteTask')}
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
