import { type ReactElement } from 'react'
import { StopIcon } from '@phosphor-icons/react'

import type {
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskStatus,
} from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Badge } from '@velaros/ui/primitives/display/Badge'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { formatTimestamp } from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const StatusTone: Record<SystemBackgroundTaskStatus, 'default' | 'outline' | 'secondary'> = {
  running: 'default',
  exited: 'secondary',
  unknown: 'outline',
}

interface BackgroundTaskListProps {
  tasks: SystemBackgroundTaskRecord[]
  onTerminate: (task: SystemBackgroundTaskRecord) => void
}

export function BackgroundTaskList({ tasks, onTerminate }: BackgroundTaskListProps): ReactElement {
  const { t } = useI18n()

  const statusLabel = (status: SystemBackgroundTaskStatus): string =>
    t(`tasksPage.bgStatus.${status}` as Parameters<typeof t>[0])

  return (
    <div className={cx('taskList')}>
      {tasks.map((task) => (
        <div key={task.id} className={cx('taskCard')}>
          <div className={cx('taskCardTop')}>
            <div className={cx('taskTitleRow')}>
              <span className={cx('bgTaskCommand')} title={task.command}>
                {task.command}
              </span>
            </div>
            <Badge variant={StatusTone[task.status]}>{statusLabel(task.status)}</Badge>
          </div>

          <div className={cx('bgTaskMeta')}>
            <span className={cx('taskMetaItem')}>
              {t('tasksPage.bgSession')}: {task.sessionId ?? '—'}
            </span>
            <span className={cx('taskMetaItem')}>PID: {task.pid}</span>
            <span className={cx('taskMetaItem')}>
              {t('tasksPage.bgStarted')}: {formatTimestamp(task.startedAt)}
            </span>
          </div>

          <div className={cx('taskActions')}>
            <IconButton
              label={t('tasksPage.terminate')}
              title={t('tasksPage.terminate')}
              variant="destructiveGhost"
              disabled={task.status !== 'running'}
              onClick={() => onTerminate(task)}
            >
              <StopIcon />
            </IconButton>
          </div>
        </div>
      ))}
    </div>
  )
}
