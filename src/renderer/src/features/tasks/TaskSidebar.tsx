/** 查看工作流和每次执行的实际输出，确认后才开放自动调度。 */
import { type ReactElement, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { TreeStructureIcon } from '@phosphor-icons/react/dist/csr/TreeStructure'
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskWorkflow } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { canRunTask, nextScheduledOccurrence } from '@shared/ScheduledTaskSchedule'

import { useI18n } from '@/i18n/core/I18nContext'
import { formatDebugDuration } from '@/utils/debug/debugTurns'

import styles from '@/styles/pages/TasksPage.module.css'

import { taskPresentation } from './taskPresentation'
import { TaskRunConversation } from './TaskRunConversation'

interface DetailsProps {
  task: ScheduledTask
  runs: ScheduledTaskRun[]
  view: 'history' | 'workflow'
  pending: boolean
  error: string
  runId?: string
  onChange(view: DetailsProps['view'], runId?: string): void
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
}: DetailsProps): ReactElement {
  const i18n = useI18n()
  const { t, locale } = i18n
  const [infoOpen, setInfoOpen] = useState(true)
  const selected = runs.find((run) => run.id === runId) ?? runs[0]
  const workflow = canRunTask(task) ? task.workflow : null
  const next = nextScheduledOccurrence(task.schedule, Date.now())
  const running = runs[0]?.status === 'running'
  const { cadence, status, state } = taskPresentation(task, running, i18n)
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const timestamp = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'medium',
    hourCycle: 'h23',
  })
  const showWorkflow = view === 'workflow' && workflow !== null
  return (
    <div className={styles.sidebar}>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.split}>
        <div className={styles.historyRail}>
          <div className={styles.info}>
            <button
              type="button"
              className={styles.infoToggle}
              aria-expanded={infoOpen}
              onClick={() => setInfoOpen((open) => !open)}
            >
              <span>{t('tasksPage.information')}</span>
              <span className={styles.status} data-state={state}>
                {status}
              </span>
              {infoOpen ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
            </button>
            {infoOpen && (
              <dl className={styles.fields}>
                <dt>{t('tasksPage.fieldName')}</dt>
                <dd>{task.name}</dd>
                <dt>{t('tasksPage.fieldPrompt')}</dt>
                <dd>{task.prompt}</dd>
                <dt>{t('tasksPage.fieldSchedule')}</dt>
                <dd>
                  {task.schedule.frequency === 'weekly' && t('tasksPage.frequency.weekly') + ' · '}
                  {cadence}
                </dd>
                <dt>{t('tasksPage.fieldStartAt')}</dt>
                <dd>{format.format(new Date(task.schedule.start))}</dd>
                {task.nextAt !== null && (
                  <>
                    <dt>{t('tasksPage.nextRun')}</dt>
                    <dd>{format.format(task.nextAt)}</dd>
                  </>
                )}
              </dl>
            )}
          </div>
          {workflow && (
            <button
              type="button"
              className={styles.workflowLink}
              aria-current={showWorkflow}
              onClick={() => onChange('workflow')}
            >
              <TreeStructureIcon size={15} />
              {t('tasksPage.version', { version: workflow.version })}
              <CaretRightIcon size={13} />
            </button>
          )}
          <h3>{t('tasksPage.runHistory')}</h3>
          <nav className={styles.historyList} aria-label={t('tasksPage.runHistory')}>
            {runs.map((run) => (
              <button
                type="button"
                key={run.id}
                aria-current={!showWorkflow && selected?.id === run.id}
                onClick={() => onChange('history', run.id)}
              >
                <time dateTime={new Date(run.startedAt).toISOString()}>
                  {timestamp.format(run.startedAt)}
                </time>
                <span className={styles.runMeta}>
                  <span>{t(`tasksPage.trigger.${run.trigger}`)}</span>
                  {run.finishedAt !== undefined && (
                    <span>{formatDebugDuration(run.finishedAt - run.startedAt)}</span>
                  )}
                  <span className={styles.result} data-status={run.status}>
                    {run.status === 'running' && run.trigger === 'trial'
                      ? t(`tasksPage.status.${task.readiness}`)
                      : t(`tasksPage.runStatus.${run.status}`)}
                  </span>
                </span>
              </button>
            ))}
          </nav>
        </div>
        <div className={styles.conversation}>
          {showWorkflow ? (
            <>
              <div className={styles.details}>
                <h3>{t('tasksPage.workflow')}</h3>
                {!task.enabled && (
                  <div className={styles.preview}>
                    {next === null ? (
                      <span className={styles.error}>{t('errors.scheduledTasks.futureStart')}</span>
                    ) : (
                      <>
                        {t('tasksPage.nextRun')}{' '}
                        <strong>{format.format(task.nextAt ?? next)}</strong>
                      </>
                    )}
                  </div>
                )}
                <Workflow workflow={workflow} />
              </div>
              {!task.enabled && (
                <footer className={styles.footer}>
                  <Button
                    size="sm"
                    disabled={pending || running || next === null}
                    onClick={onEnable}
                  >
                    {t('tasksPage.enableTask')}
                  </Button>
                </footer>
              )}
            </>
          ) : selected ? (
            <TaskRunConversation key={selected.id} run={selected} />
          ) : (
            <p className={styles.noRuns}>{t('tasksPage.noRuns')}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Workflow({ workflow }: { workflow: ScheduledTaskWorkflow }): ReactElement {
  const { t } = useI18n()
  return (
    <div className={styles.workflow}>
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
