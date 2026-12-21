/** 查看工作流和每次执行的实际输出，确认后才开放自动调度。 */
import type { ReactElement } from 'react'
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskWorkflow } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'

import { canRunTask, nextScheduledOccurrence } from '@shared/ScheduledTaskSchedule'

import { useI18n } from '@/i18n/core/I18nContext'

import { formatDebugDuration } from '@/utils/debug/debugTurns'

import styles from '@/styles/pages/TasksPage.module.css'

import { TaskRunTrace } from './TaskRunTrace'

interface DetailsProps {
  task: ScheduledTask
  runs: ScheduledTaskRun[]
  view: 'history' | 'workflow'
  pending: boolean
  error: string
  runId?: string
  onChange(view: DetailsProps['view'], runId?: string): void
  onCancel(): void
  onEdit(): void
  onEnable(): void
}

export function TaskSidebar({
  task,
  runs,
  view,
  runId,
  pending,
  error,
  onChange,
  onEnable,
  onEdit,
  onCancel,
}: DetailsProps): ReactElement {
  const { t, locale } = useI18n()
  const selected = runs.find((run) => run.id === runId) ?? runs[0]
  const workflow = canRunTask(task) ? task.workflow : null
  const next = nextScheduledOccurrence(task.schedule, Date.now())
  const running = runs[0]?.status === 'running'
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  const showWorkflow = view === 'workflow' && workflow !== null
  return (
    <div className={styles.sidebar}>
      <div className={styles.tabs}>
        {workflow ? (
          <SegmentedControl<DetailsProps['view']>
            value={view}
            ariaLabel={task.name}
            onChange={onChange}
            options={[
              { value: 'workflow', label: t('tasksPage.workflow') },
              { value: 'history', label: t('tasksPage.runHistory') },
            ]}
          />
        ) : (
          <h3>{t('tasksPage.runHistory')}</h3>
        )}
        {running && (
          <Button variant="destructiveOutline" size="sm" onClick={onCancel} disabled={pending}>
            {t('tasksPage.stop')}
          </Button>
        )}
      </div>
      <div className={styles.details} key={view}>
        {showWorkflow ? (
          <>
            <div className={styles.preview}>
              {next === null ? (
                <span className={styles.error}>{t('errors.scheduledTasks.futureStart')}</span>
              ) : (
                <>
                  {t('tasksPage.nextRun')} <strong>{format.format(task.nextAt ?? next)}</strong>
                </>
              )}
            </div>
            <Workflow workflow={workflow} prompt={task.prompt} />
          </>
        ) : selected ? (
          <>
            <Select
              size="sm"
              value={selected.id}
              onChange={(id) => onChange('history', id)}
              options={runs.map((run) => ({
                value: run.id,
                label: [
                  format.format(run.startedAt),
                  t(`tasksPage.trigger.${run.trigger}`),
                  t(`tasksPage.runStatus.${run.status}`),
                ].join(' · '),
              }))}
            />
            <div className={styles.output}>
              <h3>
                {selected.status === 'running' && selected.trigger === 'trial'
                  ? t(`tasksPage.status.${task.readiness}`)
                  : t(`tasksPage.runStatus.${selected.status}`)}
                {selected.finishedAt !== undefined && (
                  <span>
                    {t('debug.ipc.duration')}{' '}
                    {formatDebugDuration(selected.finishedAt - selected.startedAt)}
                  </span>
                )}
                {selected.workflowVersion && (
                  <span>{t('tasksPage.version', { version: selected.workflowVersion })}</span>
                )}
              </h3>
              {selected.text && <p>{selected.text}</p>}
            </div>
            <TaskRunTrace key={selected.id} run={selected} />
          </>
        ) : (
          <p className={styles.noRuns}>{t('tasksPage.noRuns')}</p>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
      <footer className={styles.footer}>
        <Button size="sm" variant="outline" disabled={pending || running} onClick={onEdit}>
          {t('tasksPage.editTask')}
        </Button>
        {showWorkflow && !task.enabled && (
          <Button size="sm" disabled={pending || running || next === null} onClick={onEnable}>
            {t('tasksPage.enableTask')}
          </Button>
        )}
      </footer>
    </div>
  )
}

function Workflow({
  workflow,
  prompt,
}: {
  workflow: ScheduledTaskWorkflow
  prompt: string
}): ReactElement {
  const { t } = useI18n()
  return (
    <div className={styles.workflow}>
      <h3>{t('tasksPage.fieldPrompt')}</h3>
      <p>{prompt}</p>
      <h3>{t('tasksPage.version', { version: workflow.version })}</h3>
      <p>{workflow.summary}</p>
      <ol>
        {workflow.steps.map((step, index) => (
          <li key={index}>{step}</li>
        ))}
      </ol>
      {workflow.successCriteria.length > 0 && (
        <>
          <h3>{t('tasksPage.successCriteria')}</h3>
          <p>{workflow.successCriteria.join('\n')}</p>
        </>
      )}
      {workflow.blockedConditions.length > 0 && (
        <>
          <h3>{t('tasksPage.blockedConditions')}</h3>
          <p>{workflow.blockedConditions.join('\n')}</p>
        </>
      )}
      <h3>{t('tasksPage.outputContract')}</h3>
      <p>{workflow.outputContract}</p>
    </div>
  )
}
