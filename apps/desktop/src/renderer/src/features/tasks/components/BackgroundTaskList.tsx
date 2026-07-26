import { type ReactElement, useState } from 'react'
import { StopIcon } from '@phosphor-icons/react'
import { isEmpty,optionalWhenLazy } from '@velaros-ai/core'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system-tools/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useInterval } from '@hooks/generic'
import { useI18n } from '@/i18n'

import { formatBackgroundTaskDuration } from '../models/backgroundTaskPresentation'
import { formatTimestamp } from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface BackgroundTaskListProps {
  tasks: SystemBackgroundTaskRecord[]
  onTerminate: (task: SystemBackgroundTaskRecord) => void
}

export function BackgroundTaskList({ tasks, onTerminate }: BackgroundTaskListProps): ReactElement {
  const { t } = useI18n()
  const [now, setNow] = useState(() => Date.now())

  useInterval(
    () => {
      setNow(Date.now())
    },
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
                {t('tasksPage.bgDuration')}:{' '}
                {formatBackgroundTaskDuration(task.startedAt, now, t)}
              </span>
              <span className={cx('taskMetaItem')}>
                {t('tasksPage.bgStarted')}: {formatTimestamp(task.startedAt)}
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
