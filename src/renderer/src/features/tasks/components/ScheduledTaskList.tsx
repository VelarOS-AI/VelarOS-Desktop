import { type ReactElement, useState } from 'react'
import { ClockCounterClockwiseIcon, PencilSimpleIcon, PlayIcon, TrashIcon } from '@phosphor-icons/react'

import type { ScheduledTask, ScheduledTaskRun } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Switch } from '@velaros/ui/primitives/forms/Switch'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { formatTimestamp, minuteOfDayToTime } from '../models/scheduleFormat'

import { ScheduledTaskRunHistory } from './ScheduledTaskRunHistory'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface ScheduledTaskListProps {
  tasks: ScheduledTask[]
  onToggleEnabled: (task: ScheduledTask, enabled: boolean) => void
  onRunNow: (task: ScheduledTask) => void
  onEdit: (task: ScheduledTask) => void
  onDelete: (task: ScheduledTask) => void
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
}

export function ScheduledTaskList({
  tasks,
  onToggleEnabled,
  onRunNow,
  onEdit,
  onDelete,
  listRuns,
}: ScheduledTaskListProps): ReactElement {
  const { t } = useI18n()
  const [expandedId, setExpandedId] = useState<Nullable<string>>(null)

  const scheduleSummary = (task: ScheduledTask): string => {
    if (task.schedule.kind === 'interval') {
      const minutes = Math.max(1, Math.round(task.schedule.everyMs / 60_000))
      return t('tasksPage.summaryInterval', { minutes })
    }
    if (task.schedule.kind === 'rrule') {
      const description = task.schedule.description?.trim()
      return description && !description.isBlank ? description : `RRULE：${task.schedule.rrule}`
    }
    return t('tasksPage.summaryDaily', { time: minuteOfDayToTime(task.schedule.minuteOfDay) })
  }

  return (
    <div className={cx('taskList')}>
      {tasks.map((task) => (
        <div key={task.id} className={cx('taskCard')}>
          <div className={cx('taskCardTop')}>
            <div className={cx('taskTitleRow')}>
              <span className={cx('taskName')}>{task.name}</span>
              <span className={cx('taskPrompt')}>{task.prompt}</span>
            </div>
            <div className={cx('enabledControl')}>
              <Switch
                checked={task.enabled}
                onCheckedChange={(checked) => onToggleEnabled(task, checked)}
              />
            </div>
          </div>

          <div className={cx('taskMetaRow')}>
            <span className={cx('taskMetaItem')}>{scheduleSummary(task)}</span>
            <span className={cx('taskMetaItem')}>
              {t('tasksPage.nextRun')}: {formatTimestamp(task.nextRunAt)}
            </span>
            <span className={cx('taskMetaItem')}>
              {t('tasksPage.lastRun')}: {formatTimestamp(task.lastRunAt)}
            </span>
            {isPresent(task.lastRunStatus) ? (
              <Badge
                variant={
                  task.lastRunStatus === 'failed'
                    ? 'destructive'
                    : task.lastRunStatus === 'skipped'
                      ? 'outline'
                      : 'default'
                }
              >
                {t(`tasksPage.runStatus.${task.lastRunStatus}` as Parameters<typeof t>[0])}
              </Badge>
            ) : null}
          </div>

          <div className={cx('taskActions')}>
            <IconButton
              label={t('tasksPage.runNow')}
              title={t('tasksPage.runNow')}
              onClick={() => onRunNow(task)}
            >
              <PlayIcon />
            </IconButton>
            <IconButton
              label={t('tasksPage.runHistory')}
              title={t('tasksPage.runHistory')}
              onClick={() => setExpandedId((current) => (current === task.id ? null : task.id))}
            >
              <ClockCounterClockwiseIcon />
            </IconButton>
            <IconButton
              label={t('common.edit')}
              title={t('common.edit')}
              onClick={() => onEdit(task)}
            >
              <PencilSimpleIcon />
            </IconButton>
            <IconButton
              label={t('common.delete')}
              title={t('common.delete')}
              variant="destructiveGhost"
              onClick={() => onDelete(task)}
            >
              <TrashIcon />
            </IconButton>
          </div>

          {expandedId === task.id ? (
            <ScheduledTaskRunHistory taskId={task.id} listRuns={listRuns} />
          ) : null}
        </div>
      ))}
    </div>
  )
}
