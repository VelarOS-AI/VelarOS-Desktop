import type { ScheduledTask, ScheduledTaskSchedule } from '@velaros/core/types'

const MinutesPerDay = 24 * 60
const MsPerMinute = 60_000
const MsPerDay = MinutesPerDay * MsPerMinute

/**
 * 计算严格晚于 `fromMs` 的下一次触发时间（毫秒）。纯函数，便于单测。
 *
 * - interval：`fromMs + everyMs`（everyMs 视为已校验为正）。
 * - daily：本地时间下一个 `minuteOfDay` 时刻；若今天的该时刻已 <= fromMs 则取明天。
 */
export function computeNextRunAt(schedule: ScheduledTaskSchedule, fromMs: number): number {
  if (schedule.kind === 'interval') {
    const step = schedule.everyMs > 0 ? schedule.everyMs : MsPerMinute
    return fromMs + step
  }

  const minuteOfDay = clampMinuteOfDay(schedule.minuteOfDay)
  const from = new Date(fromMs)
  const candidate = new Date(
    from.getFullYear(),
    from.getMonth(),
    from.getDate(),
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
    0,
    0
  )
  let next = candidate.getTime()
  if (next <= fromMs) {
    next += MsPerDay
  }
  return next
}

/** 任务此刻是否到期（已启用、有下次触发时间且已到点）。 */
export function isScheduledTaskDue(task: ScheduledTask, nowMs: number): boolean {
  return task.enabled && isPresent(task.nextRunAt) && task.nextRunAt <= nowMs
}

/**
 * 触发一次后推进 nextRunAt：从 `nowMs` 起算下一次，避免错过的周期堆积补跑
 * （catch-up），只对齐到未来最近一次。禁用任务返回 null。
 */
export function advanceNextRunAt(
  schedule: ScheduledTaskSchedule,
  enabled: boolean,
  nowMs: number
): Nullable<number> {
  if (!enabled) return null
  return computeNextRunAt(schedule, nowMs)
}

function clampMinuteOfDay(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.floor(value)
  if (rounded < 0) return 0
  if (rounded > MinutesPerDay - 1) return MinutesPerDay - 1
  return rounded
}
