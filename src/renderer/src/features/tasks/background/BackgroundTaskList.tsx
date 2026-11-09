import { type ReactElement, useState } from 'react'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'
import { useInterval } from 'ahooks'

import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { isEmpty, optionalWhenLazy } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'

import {
  formatBackgroundTaskDuration,
  formatBackgroundTaskTimestamp,
} from './backgroundTaskPresentation'

import styles from '@/styles/pages/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface BackgroundTaskListProps {
  tasks: SystemBackgroundTaskRecord[]
  onTerminate: (task: SystemBackgroundTaskRecord) => void
}

export function BackgroundTaskList({ tasks, onTerminate }: BackgroundTaskListProps): ReactElement {
  const { t } = useI18n()
  const [now, setNow] = useState(() => Date.now())

  useInterval(
    () => setNow(Date.now()),
    optionalWhenLazy(!isEmpty(tasks), () => 1000),
    { immediate: true }
  )

  return (
    <div className={cx('taskList')}>
      {tasks.map((task) => (
        <div key={task.id} className={cx('backgroundTaskCard')}>
          <div className={cx('backgroundTaskContent')}>
            <div className={cx('backgroundTaskLine')}>
              <span className={cx('bgTaskCommand')} title={task.command}>
                {task.command}
              </span>
            </div>

            <div className={cx('bgTaskMeta')}>
              <span className={cx('taskMetaItem')}>
                {t('tasksPage.bgSession')}: {task.sessionId ?? '—'}
              </span>
              <span className={cx('taskMetaItem')}>PID: {task.pid}</span>
              <span className={cx('taskMetaItem')}>
                {t('tasksPage.bgDuration')}: {formatBackgroundTaskDuration(task.startedAt, now, t)}
              </span>
              <span className={cx('taskMetaItem')}>
                {t('tasksPage.bgStarted')}: {formatBackgroundTaskTimestamp(task.startedAt)}
              </span>
            </div>
          </div>

          <IconButton
            label={t('tasksPage.terminate')}
            title={t('tasksPage.terminate')}
            variant="destructiveGhost"
            onClick={() => onTerminate(task)}
          >
            <StopIcon />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
