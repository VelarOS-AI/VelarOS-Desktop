import { type ReactElement, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { isEmpty, isPresent } from '@velaros-ai/velaros/core'

import { BackgroundTaskList } from '@/features/tasks/background/BackgroundTaskList'
import { useBackgroundTasksPageModel } from '@/features/tasks/background/useBackgroundTasksPageModel'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/pages/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface TaskTermination {
  id: symbol
  task: SystemBackgroundTaskRecord
  submitting: boolean
}

export default function TasksPage(): ReactElement {
  const { t, locale } = useI18n()
  const background = useBackgroundTasksPageModel()
  const [termination, setTermination] = useState<Nullable<TaskTermination>>(null)

  const confirmTerminate = async (): Promise<void> => {
    if (!termination || termination.submitting) return
    setTermination((current) =>
      current?.id === termination.id ? { ...current, submitting: true } : current
    )
    const ok = await background.terminate(termination.task)
    setTermination((current) => {
      if (current?.id !== termination.id) return current
      return ok ? null : { ...current, submitting: false }
    })
  }

  return (
    <main className={cx('root')}>
      <div className={cx('scrollArea')}>
        <div className={cx('content')}>
          <div className={cx('pageHeader')}>
            <div className={cx('pageHeading')}>
              <Title level={2}>{t('tasksPage.backgroundTitle')}</Title>
              <span className={cx('pageDescription')}>{t('tasksPage.backgroundDescription')}</span>
            </div>
            <IconButton
              size="icon-sm"
              variant="ghost"
              shape="round"
              label={t('common.refresh')}
              onClick={() => void background.refresh()}
            >
              <ArrowClockwiseIcon size={17} />
            </IconButton>
          </div>

          <section className={cx('section')} data-tour-id="background-task-list">
            {background.error && (
              <div role="alert" className={cx('emptyState')}>
                {translateAppErrorMessage(locale, background.error)}
              </div>
            )}
            {background.loading && isEmpty(background.tasks) ? (
              <div className={cx('loadingRow')}>
                <Spin spinning />
              </div>
            ) : isEmpty(background.tasks) ? (
              !background.error && (
                <div className={cx('emptyState')}>{t('tasksPage.backgroundEmpty')}</div>
              )
            ) : (
              <BackgroundTaskList
                tasks={background.tasks}
                onTerminate={(task) =>
                  setTermination({ id: Symbol('task-termination'), task, submitting: false })
                }
              />
            )}
          </section>
        </div>
      </div>

      <SettingsPanelDialog
        open={isPresent(termination)}
        onOpenChange={(open) => {
          if (!open) setTermination(null)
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
              disabled={termination?.submitting}
              onClick={() => setTermination(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={termination?.submitting}
              onClick={() => void confirmTerminate()}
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
