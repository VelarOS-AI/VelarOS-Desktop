import { type ReactElement, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react'
import { isEmpty, isPresent } from '@velaros-ai/core'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { BackgroundTaskList } from '@/features/tasks/background/BackgroundTaskList'
import { useBackgroundTasksPageModel } from '@/features/tasks/background/useBackgroundTasksPageModel'
import { useI18n } from '@/i18n'

import styles from './TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

export default function TasksPage(): ReactElement {
  const { t } = useI18n()
  const background = useBackgroundTasksPageModel()
  const [terminateTarget, setTerminateTarget] = useState<Nullable<SystemBackgroundTaskRecord>>(null)
  const [submitting, setSubmitting] = useState(false)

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
          <div className={cx('pageHeader')}>
            <Title level={2}>{t('tasksPage.taskTitle')}</Title>
          </div>

          <section className={cx('section')} data-tour-id="background-task-list">
            <div className={cx('sectionHeader')}>
              <div className={cx('sectionHeading')}>
                <Title level={3}>{t('tasksPage.backgroundTitle')}</Title>
                <span className={cx('sectionDescription')}>
                  {t('tasksPage.backgroundDescription')}
                </span>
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

            {background.loading ? (
              <div className={cx('loadingRow')}>
                <Spin spinning />
              </div>
            ) : isEmpty(background.tasks) ? (
              <div className={cx('emptyState')}>{t('tasksPage.backgroundEmpty')}</div>
            ) : (
              <BackgroundTaskList tasks={background.tasks} onTerminate={setTerminateTarget} />
            )}
          </section>
        </div>
      </div>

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
