/** 定时任务列表与弹窗，执行状态只从主进程快照派生。 */
import { type ReactElement, useState } from 'react'
import { CalendarCheckIcon } from '@phosphor-icons/react/dist/csr/CalendarCheck'
import { CalendarDotsIcon } from '@phosphor-icons/react/dist/csr/CalendarDots'
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type { ScheduledTask, ScheduledTaskCommand, ScheduledTaskRun } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { canRunTask, scheduleDays } from '@shared/ScheduledTaskSchedule'

import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import { WorkbenchStage } from '@/features/workbench/WorkbenchStage'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/pages/TasksPage.module.css'

import { TaskSidebar } from './TaskSidebar'
import { TaskEditorDialog } from './TaskEditorDialog'
import { type TaskDialog, useScheduledTasks } from './useScheduledTasks'

export function ScheduledTasks(): ReactElement {
  const { t } = useI18n()
  const { snapshot, dialog, show, pending, submit, loadError, commandError, refresh } =
    useScheduledTasks()
  const selected =
    dialog && dialog.kind !== 'create'
      ? snapshot?.tasks.find((task) => task.id === dialog.id)
      : undefined
  const sidebar = dialog?.kind === 'workflow' || dialog?.kind === 'history' ? dialog : null
  const open = Boolean(sidebar && selected)
  const [expanded, setExpanded] = useState(false)
  const layout = useWorkbenchStageLayout({ hasStage: open, open, expanded, debugOpen: false })
  const close = (): void => {
    setExpanded(false)
    show(null)
  }
  const runs = Map.groupBy(snapshot?.runs ?? [], (run) => run.taskId)
  const create = (
    <Button size="sm" disabled={pending} onClick={() => show({ kind: 'create' })}>
      <PlusIcon size={16} />
      {t('tasksPage.newTask')}
    </Button>
  )

  const rail = (
    <main className={styles.root}>
      <section className={styles.content} data-tour-id="scheduled-task-list">
        <header className={styles.header}>
          <div>
            <h1>{t('tasksPage.scheduledTitle')}</h1>
            <p>{t('tasksPage.scheduledDescription')}</p>
          </div>
          {Boolean(snapshot?.tasks.length) && create}
        </header>
        {loadError && (
          <div role="alert" className={styles.error}>
            {loadError}
            <Button variant="ghost" size="sm" onClick={() => void refresh()}>
              {t('common.refresh')}
            </Button>
          </div>
        )}
        {!dialog && commandError && (
          <p role="alert" className={styles.error}>
            {commandError}
          </p>
        )}
        {!snapshot && !loadError && (
          <div className={styles.center}>
            <Spin spinning />
          </div>
        )}
        {snapshot?.tasks.length === 0 && (
          <div className={styles.center}>
            <Empty
              image={<CalendarCheckIcon weight="duotone" size={46} />}
              title={t('tasksPage.scheduledEmpty')}
              extra={create}
            />
          </div>
        )}
        {snapshot && snapshot.tasks.length > 0 && (
          <div className={styles.list}>
            {snapshot.tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                selected={sidebar?.id === task.id}
                last={runs.get(task.id)?.[0]}
                pending={pending}
                show={show}
                submit={submit}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  )
  return (
    <>
      <WorkbenchStage
        open={open}
        hasStage={open}
        expanded={expanded}
        onExpand={setExpanded}
        onClose={close}
        layout={layout}
        panelLabel={selected?.name ?? ''}
        resizeLabel={t('tasksPage.resize')}
        expandLabel={t(expanded ? 'tasksPage.restore' : 'tasksPage.expand')}
        closeLabel={t('tasksPage.close')}
        rail={rail}
      >
        {selected && sidebar && (
          <TaskSidebar
            key={selected.id}
            task={selected}
            view={sidebar.kind}
            runs={runs.get(selected.id) ?? []}
            pending={pending}
            error={commandError}
            runId={sidebar.runId}
            onChange={(kind, runId) => show({ kind, id: selected.id, runId })}
            onCancel={() => void submit({ action: 'cancel', id: selected.id })}
            onEdit={() => {
              setExpanded(false)
              show({ kind: 'edit', id: selected.id })
            }}
            onEnable={() => void submit({ action: 'enable', id: selected.id })}
          />
        )}
      </WorkbenchStage>
      {(dialog?.kind === 'create' || (dialog?.kind === 'edit' && selected)) && (
        <TaskEditorDialog
          task={selected}
          pending={pending}
          error={commandError}
          onClose={close}
          onSave={(draft) =>
            void submit({ action: 'save', ...(selected && { id: selected.id }), draft })
          }
        />
      )}
      {selected && dialog?.kind === 'delete' && (
        <SettingsPanelDialog
          open
          chroming="soft"
          title={t('tasksPage.deleteDialogTitle', { name: selected.name })}
          description={t('tasksPage.deleteDialogDescription')}
          onOpenChange={(open) => {
            if (!open) close()
          }}
          footer={
            <>
              <Button size="sm" variant="ghost" disabled={pending} onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={pending || runs.get(selected.id)?.[0]?.status === 'running'}
                onClick={() => void submit({ action: 'delete', id: selected.id })}
              >
                {t('tasksPage.deleteTask')}
              </Button>
            </>
          }
        >
          {commandError && (
            <p role="alert" className={styles.error}>
              {commandError}
            </p>
          )}
        </SettingsPanelDialog>
      )}
    </>
  )
}

interface TaskRowProps {
  task: ScheduledTask
  selected: boolean
  last?: ScheduledTaskRun
  pending: boolean
  show(dialog: TaskDialog): void
  submit(command: ScheduledTaskCommand): Promise<void>
}

function TaskRow({ task, selected, last, pending, show, submit }: TaskRowProps): ReactElement {
  const { t, locale } = useI18n()
  const { id, readiness, schedule } = task
  const running = last?.status === 'running'
  const ready = canRunTask(task)
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const weekly = schedule.frequency === 'weekly'
  const cadence = weekly
    ? scheduleDays(schedule)
        .map((day) => new Date(2024, 0, 7 + day).toLocaleDateString(locale, { weekday: 'short' }))
        .join(' · ')
    : t(`tasksPage.frequency.${schedule.frequency}`)
  const when =
    schedule.frequency === 'once'
      ? format.format(new Date(schedule.start))
      : schedule.start.slice(11)
  const expired =
    ready &&
    !task.enabled &&
    schedule.frequency === 'once' &&
    new Date(schedule.start).getTime() <= Date.now()
  const status =
    expired && !running
      ? t('tasksPage.expired')
      : running && ready
        ? t('tasksPage.runStatus.running')
        : task.enabled
          ? t('tasksPage.active')
          : t(`tasksPage.status.${readiness}`)
  const switchLabel = t(task.enabled ? 'tasksPage.disableTask' : 'tasksPage.enableTask')
  const actionLabel = t(
    running ? 'tasksPage.stop' : ready ? 'tasksPage.runNow' : 'tasksPage.trialRun'
  )
  const next = task.nextAt !== null ? `${t('tasksPage.nextRun')} ${format.format(task.nextAt)}` : ''
  const previous =
    last && !running ? `${t('tasksPage.lastRun')} ${format.format(last.startedAt)}` : ''
  const scheduleLabel = `${cadence} ${when}`
  const summary = [scheduleLabel, next, previous].filter(Boolean).join('  ·  ')
  const compact =
    task.nextAt === null
      ? scheduleLabel
      : `${t('tasksPage.nextRun')} ${new Intl.DateTimeFormat(locale, {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(task.nextAt)}`
  return (
    <article className={styles.row} data-selected={selected}>
      <button
        type="button"
        className={styles.identity}
        aria-pressed={selected}
        onClick={() => show({ id, kind: last ? 'history' : 'edit' })}
      >
        <span className={styles.glyph}>
          <CalendarDotsIcon weight="duotone" size={22} />
        </span>
        <span className={styles.summary}>
          <span className={styles.title}>
            <strong title={task.name}>{task.name}</strong>
            <span
              className={styles.status}
              data-state={running ? 'running' : task.enabled ? 'active' : readiness}
            >
              {status}
            </span>
          </span>
          <span className={styles.meta} title={summary}>
            <ClockIcon size={14} />
            <span className={styles.scheduleSummary}>{summary}</span>
            <span className={styles.compactSchedule}>{compact}</span>
            {last && !running && (
              <span className={styles.result} data-status={last.status}>
                {t(`tasksPage.runStatus.${last.status}`)}
              </span>
            )}
          </span>
        </span>
      </button>
      <div className={styles.actions}>
        <IconButton
          size="icon-sm"
          label={actionLabel}
          title={actionLabel}
          variant={running ? 'destructiveGhost' : 'ghost'}
          disabled={pending}
          onClick={() => void submit({ action: running ? 'cancel' : ready ? 'run' : 'trial', id })}
        >
          {running ? <StopIcon size={16} weight="fill" /> : <PlayIcon size={16} weight="fill" />}
        </IconButton>
        <IconButton
          size="icon-sm"
          variant="ghost"
          label={t('tasksPage.runHistory')}
          title={t('tasksPage.runHistory')}
          onClick={() => show({ kind: 'history', id })}
        >
          <ClockCounterClockwiseIcon size={17} />
        </IconButton>
        <IconButton
          size="icon-sm"
          variant="ghost"
          disabled={pending || running}
          label={t('tasksPage.editTask')}
          title={t('tasksPage.editTask')}
          onClick={() => show({ kind: 'edit', id })}
        >
          <PencilSimpleIcon size={16} />
        </IconButton>
        <IconButton
          size="icon-sm"
          variant="destructiveGhost"
          disabled={running || pending}
          label={t('tasksPage.deleteTask')}
          title={t('tasksPage.deleteTask')}
          onClick={() => show({ kind: 'delete', id })}
        >
          <TrashIcon size={16} />
        </IconButton>
        <div className={styles.toggle}>
          <Switch
            size="sm"
            aria-label={switchLabel}
            title={switchLabel}
            checked={task.enabled}
            disabled={!ready || pending || (running && !task.enabled)}
            onCheckedChange={(enabled) => {
              if (enabled && (readiness !== 'paused' || expired)) show({ kind: 'workflow', id })
              else void submit({ action: enabled ? 'enable' : 'pause', id })
            }}
          />
        </div>
      </div>
    </article>
  )
}
