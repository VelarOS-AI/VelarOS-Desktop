import { type ReactElement, useState } from 'react'
import { PlusIcon } from '@phosphor-icons/react'

import type {
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskUpdateInput,
  SystemBackgroundTaskRecord,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Spin } from '@velaros/ui/primitives/display/Spin'
import { Title } from '@velaros/ui/primitives/display/Title'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { StyleUtils } from '@utils/style/style.utils'
import type { TasksPageModel } from '@/features/tasks/hooks/useTasksPageModel'
import { useI18n } from '@/i18n'

import { BackgroundTaskList } from './components/BackgroundTaskList'
import { ScheduledTaskForm } from './components/ScheduledTaskForm'
import { ScheduledTaskList } from './components/ScheduledTaskList'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

type FormState =
  | { mode: 'closed' }
  | { mode: 'create' }
  | { mode: 'edit'; task: ScheduledTask }

export function TasksPagePresentation({ scheduled, background }: TasksPageModel): ReactElement {
  const { t } = useI18n()
  const [formState, setFormState] = useState<FormState>({ mode: 'closed' })
  const [submitting, setSubmitting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Nullable<ScheduledTask>>(null)
  const [terminateTarget, setTerminateTarget] =
    useState<Nullable<SystemBackgroundTaskRecord>>(null)

  const closeForm = (): void => setFormState({ mode: 'closed' })

  const handleCreate = async (input: ScheduledTaskCreateInput): Promise<void> => {
    setSubmitting(true)
    const ok = await scheduled.createTask(input)
    setSubmitting(false)
    if (ok) closeForm()
  }

  const handleUpdate = async (input: ScheduledTaskUpdateInput): Promise<void> => {
    setSubmitting(true)
    const ok = await scheduled.updateTask(input)
    setSubmitting(false)
    if (ok) closeForm()
  }

  const handleToggleEnabled = (task: ScheduledTask, enabled: boolean): void => {
    void scheduled.updateTask({ id: task.id, enabled })
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    setSubmitting(true)
    const ok = await scheduled.deleteTask(deleteTarget.id)
    setSubmitting(false)
    if (ok) setDeleteTarget(null)
  }

  const confirmTerminate = async (): Promise<void> => {
    if (!terminateTarget) return
    setSubmitting(true)
    const ok = await background.terminate(terminateTarget)
    setSubmitting(false)
    if (ok) setTerminateTarget(null)
  }

  return (
    <main className={cx('root')}>
      <div className={cx('scrollArea')}>
        <div className={cx('content')}>
          <section className={cx('section')}>
            <div className={cx('sectionHeader')}>
              <div className={cx('sectionHeading')}>
                <Title level={3}>{t('tasksPage.scheduledTitle')}</Title>
                <span className={cx('sectionDescription')}>
                  {t('tasksPage.scheduledDescription')}
                </span>
              </div>
              <div className={cx('sectionActions')}>
                <Button
                  size="sm"
                  onClick={() => setFormState({ mode: 'create' })}
                  disabled={formState.mode !== 'closed'}
                >
                  <PlusIcon />
                  {t('tasksPage.newTask')}
                </Button>
              </div>
            </div>

            {formState.mode === 'create' ? (
              <ScheduledTaskForm
                submitting={submitting}
                onSubmitCreate={(input) => {
                  void handleCreate(input)
                }}
                onSubmitUpdate={() => undefined}
                onCancel={closeForm}
              />
            ) : null}
            {formState.mode === 'edit' ? (
              <ScheduledTaskForm
                task={formState.task}
                submitting={submitting}
                onSubmitCreate={() => undefined}
                onSubmitUpdate={(input) => {
                  void handleUpdate(input)
                }}
                onCancel={closeForm}
              />
            ) : null}

            {scheduled.loading ? (
              <div className={cx('loadingRow')}>
                <Spin spinning />
              </div>
            ) : scheduled.tasks.isEmpty ? (
              <div className={cx('emptyState')}>{t('tasksPage.scheduledEmpty')}</div>
            ) : (
              <ScheduledTaskList
                tasks={scheduled.tasks}
                onToggleEnabled={handleToggleEnabled}
                onRunNow={(task) => {
                  void scheduled.runNow(task.id)
                }}
                onEdit={(task) => setFormState({ mode: 'edit', task })}
                onDelete={(task) => setDeleteTarget(task)}
                listRuns={scheduled.listRuns}
              />
            )}
          </section>

          <section className={cx('section')}>
            <div className={cx('sectionHeader')}>
              <div className={cx('sectionHeading')}>
                <Title level={3}>{t('tasksPage.backgroundTitle')}</Title>
                <span className={cx('sectionDescription')}>
                  {t('tasksPage.backgroundDescription')}
                </span>
              </div>
              <div className={cx('sectionActions')}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void background.refresh()
                  }}
                >
                  {t('common.refresh')}
                </Button>
              </div>
            </div>

            {background.loading ? (
              <div className={cx('loadingRow')}>
                <Spin spinning />
              </div>
            ) : background.tasks.isEmpty ? (
              <div className={cx('emptyState')}>{t('tasksPage.backgroundEmpty')}</div>
            ) : (
              <BackgroundTaskList
                tasks={background.tasks}
                onTerminate={(task) => setTerminateTarget(task)}
              />
            )}
          </section>
        </div>
      </div>

      <SettingsPanelDialog
        open={isPresent(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t('tasksPage.deleteDialogTitle', { name: deleteTarget?.name ?? '' })}
        description={t('tasksPage.deleteDialogDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setDeleteTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                void confirmDelete()
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>

      <SettingsPanelDialog
        open={isPresent(terminateTarget)}
        onOpenChange={(open) => {
          if (!open) setTerminateTarget(null)
        }}
        title={t('tasksPage.terminateDialogTitle')}
        description={t('tasksPage.terminateDialogDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setTerminateTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={submitting}
              onClick={() => {
                void confirmTerminate()
              }}
            >
              {t('tasksPage.terminate')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </main>
  )
}
