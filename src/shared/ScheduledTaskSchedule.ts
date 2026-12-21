/** 编辑预览和主进程领取共用设备时区的日历规则。 */
import type { ScheduledTask, ScheduledTaskDraft } from '@velaros/ipc'

type Schedule = ScheduledTaskDraft['schedule']
export const TaskNameLimit = 120
export const TaskPromptLimit = 24000

export const ScheduledTaskSessionPrefix = 'scheduled-task:'

export function scheduledTaskSessionId(runId: string): string {
  return `${ScheduledTaskSessionPrefix}${runId}`
}

export function canRunTask(task: Pick<ScheduledTask, 'workflow' | 'readiness'>): boolean {
  return task.workflow !== null && (task.readiness === 'ready' || task.readiness === 'paused')
}

export function scheduleDays(schedule: Schedule): number[] {
  return schedule.weekdays ?? [new Date(schedule.start).getDay()]
}

/** 从当天或起始日向前找一周，逐日按原始墙钟重建，避免夏令时跳时改变后续时间。 */
export function nextScheduledOccurrence(schedule: Schedule, after: number): Nullable<number> {
  const { start, frequency } = schedule
  const first = new Date(start).getTime()
  if (!Number.isFinite(first)) return null
  if (frequency === 'once') return first > after ? first : null

  const base = new Date(Math.max(first, after))
  const [hour, minute] = start.slice(11).split(':').map(Number)
  const days = scheduleDays(schedule)
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(base)
    date.setDate(base.getDate() + offset)
    date.setHours(hour, minute, 0, 0)
    if (date.getTime() <= after || date.getTime() < first) continue
    if (frequency === 'daily' || days.includes(date.getDay())) return date.getTime()
  }
  return null
}
