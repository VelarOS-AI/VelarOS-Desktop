/** 列表与只读详情共用相同的调度和状态文案。 */
import type { ScheduledTask } from '@velaros/ipc'

import { canRunTask, scheduleDays } from '@shared/ScheduledTaskSchedule'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

export function taskPresentation(
  task: ScheduledTask,
  running: boolean,
  { locale, t }: I18nContextValue
) {
  const { schedule, readiness } = task
  const ready = canRunTask(task)
  const weekly = schedule.frequency === 'weekly'
  const cadence = weekly
    ? scheduleDays(schedule)
        .map((day) => new Date(2024, 0, 7 + day).toLocaleDateString(locale, { weekday: 'short' }))
        .join(' · ')
    : t(`tasksPage.frequency.${schedule.frequency}`)
  const expired =
    ready &&
    !task.enabled &&
    schedule.frequency === 'once' &&
    new Date(schedule.start).getTime() <= Date.now()
  const status =
    expired && !running
      ? t('tasksPage.expired')
      : running && ready
        ? t('tasksPage.runStatus.running')
        : task.enabled
          ? t('tasksPage.active')
          : t(`tasksPage.status.${readiness}`)
  return {
    ready,
    expired,
    cadence,
    status,
    state: running ? 'running' : task.enabled ? 'active' : readiness,
  }
}
