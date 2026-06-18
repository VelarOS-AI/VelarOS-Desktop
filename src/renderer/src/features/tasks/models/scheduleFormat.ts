/**
 * 定时任务 schedule 的纯函数转换层。
 *
 * 把 {@link ScheduledTaskSchedule} 与「表单字段」之间互相转换，并生成人类可读摘要。
 * 全部为纯函数，便于在 src/test/renderer 下脱离 React 单测。
 */
import type { ScheduledTaskSchedule } from '@velaros/core/types'

/** 表单里 schedule 的两种模式。 */
export type ScheduleFormKind = 'interval' | 'daily'

/** 表单可编辑的 schedule 草稿状态。 */
export interface ScheduleFormDraft {
  kind: ScheduleFormKind
  /** interval 模式：间隔分钟数（>=1）。 */
  intervalMinutes: number
  /** daily 模式：本地时间小时（0–23）。 */
  dailyHour: number
  /** daily 模式：本地时间分钟（0–59）。 */
  dailyMinute: number
}

export const MinIntervalMinutes = 1
const MinutesPerHour = 60
const HoursPerDay = 24

/** schedule 转换为表单草稿；非法/越界值会被夹紧到合法范围。 */
export function scheduleToFormDraft(schedule: ScheduledTaskSchedule): ScheduleFormDraft {
  if (schedule.kind === 'interval') {
    const minutes = Math.max(MinIntervalMinutes, Math.round(schedule.everyMs / 60_000))
    return { kind: 'interval', intervalMinutes: minutes, dailyHour: 9, dailyMinute: 0 }
  }
  // rrule 调度暂无 interval/daily 表单编辑模式（后续阶段补 RRULE/自然语言编辑）；
  // 回退到默认每日草稿，避免在旧表单里编辑 rrule 任务时类型不符或丢值。
  if (schedule.kind === 'rrule') return defaultScheduleFormDraft()
  const clampedMinuteOfDay = clamp(schedule.minuteOfDay, 0, HoursPerDay * MinutesPerHour - 1)
  return {
    kind: 'daily',
    intervalMinutes: 30,
    dailyHour: Math.floor(clampedMinuteOfDay / MinutesPerHour),
    dailyMinute: clampedMinuteOfDay % MinutesPerHour,
  }
}

/** 新建表单的默认草稿：每天 09:00。 */
export function defaultScheduleFormDraft(): ScheduleFormDraft {
  return { kind: 'daily', intervalMinutes: 30, dailyHour: 9, dailyMinute: 0 }
}

/** 表单草稿转换为持久化 schedule；调用方负责保证草稿数值已校验。 */
export function formDraftToSchedule(draft: ScheduleFormDraft): ScheduledTaskSchedule {
  if (draft.kind === 'interval') {
    const minutes = Math.max(MinIntervalMinutes, Math.round(draft.intervalMinutes))
    return { kind: 'interval', everyMs: minutes * 60_000 }
  }
  const hour = clamp(Math.round(draft.dailyHour), 0, HoursPerDay - 1)
  const minute = clamp(Math.round(draft.dailyMinute), 0, MinutesPerHour - 1)
  return { kind: 'daily', minuteOfDay: hour * MinutesPerHour + minute }
}

/** 把分钟时间补零成 HH:MM。 */
export function formatTimeOfDay(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`
}

/** 把 minuteOfDay 渲染为 HH:MM。 */
export function minuteOfDayToTime(minuteOfDay: number): string {
  const clamped = clamp(minuteOfDay, 0, HoursPerDay * MinutesPerHour - 1)
  return formatTimeOfDay(Math.floor(clamped / MinutesPerHour), clamped % MinutesPerHour)
}

/** 把毫秒时间戳渲染为本地化日期时间；null/无效返回占位破折号。 */
export function formatTimestamp(ts: Nullable<number>): string {
  if (!isPresent(ts) || !Number.isFinite(ts)) return '—'
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}
