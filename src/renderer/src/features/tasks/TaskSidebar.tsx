/** 查看工作流和每次执行的实际输出，确认后才开放自动调度。 */
import type { ReactElement } from 'react'
import type {
  ScheduledTask,
  ScheduledTaskCommand,
  ScheduledTaskRun,
  ScheduledTaskWorkflow,
} from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { canRunTask, nextScheduledOccurrence } from '@shared/ScheduledTaskSchedule'

import { useI18n } from '@/i18n/core/I18nContext'

import { formatDebugDuration } from '@/utils/debug/debugTurns'

import styles from '@/styles/pages/TasksPage.module.css'

import { TaskEditButton, TaskRunButton } from './TaskActions'
import { TaskRunConversation } from './TaskRunConversation'

interface DetailsProps {
  task: ScheduledTask
  runs: ScheduledTaskRun[]
  view: 'history' | 'workflow'
  pending: boolean
  error: string
  runId?: string
  onChange(view: DetailsProps['view'], runId?: string): void
  submit(command: ScheduledTaskCommand): Promise<void>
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
  submit,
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
      <div className={styles.historyHeader}>
        <h3>{t(showWorkflow ? 'tasksPage.workflow' : 'tasksPage.runHistory')}</h3>
        {!showWorkflow && (!running || selected?.status === 'running') && (
          <TaskRunButton task={task} running={running} disabled={pending} submit={submit} />
        )}
        <TaskEditButton disabled={pending || running} onClick={onEdit} />
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {showWorkflow ? (
        <>
          <div className={styles.details}>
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
          </div>
          {!task.enabled && (
            <footer className={styles.footer}>
              <Button size="sm" disabled={pending || running || next === null} onClick={onEnable}>
                {t('tasksPage.enableTask')}
              </Button>
            </footer>
          )}
        </>
      ) : selected ? (
        <>
          <nav className={styles.historyList} aria-label={t('tasksPage.runHistory')}>
            {runs.map((run) => (
              <button
                type="button"
                key={run.id}
                aria-current={selected.id === run.id}
                onClick={() => onChange('history', run.id)}
              >
                <span>{format.format(run.startedAt)}</span>
                <span>{t(`tasksPage.trigger.${run.trigger}`)}</span>
                {run.finishedAt !== undefined && (
                  <span className={styles.duration}>
                    {formatDebugDuration(run.finishedAt - run.startedAt)}
                  </span>
                )}
                <span className={styles.result} data-status={run.status}>
                  {run.status === 'running' && run.trigger === 'trial'
                    ? t(`tasksPage.status.${task.readiness}`)
                    : t(`tasksPage.runStatus.${run.status}`)}
                </span>
              </button>
            ))}
          </nav>
          <TaskRunConversation key={selected.id} run={selected} />
        </>
      ) : (
        <p className={styles.noRuns}>{t('tasksPage.noRuns')}</p>
      )}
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
