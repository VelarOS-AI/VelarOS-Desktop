import { Temporal } from '@js-temporal/polyfill'
import { isBlank, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import rrule from 'rrule'

import type { ScheduledTask } from '@velaros/ipc'
import { type ScheduledTaskRRuleSchedule, type ScheduledTaskSchedule } from '@velaros/ipc'

const MinutesPerDay = 24 * 60
const MsPerMinute = 60_000
const MsPerDay = MinutesPerDay * MsPerMinute

/**
 * 计算严格晚于 `fromMs` 的下一次触发时间（毫秒）。纯函数，便于单测。
 *
 * - interval：若设置了未来 `startAt` 则先取 startAt，否则 `fromMs + everyMs`。
 * - daily：本地时间下一个 `minuteOfDay` 时刻；若今天的该时刻已 <= fromMs 则取明天。
 * - rrule：在 schedule.timezone 下推算 RRULE 的下一次触发；无未来触发/规则非法时返回 null。
 */
export function computeNextRunAt(
  schedule: ScheduledTaskSchedule,
  fromMs: number
): Nullable<number> {
  if (schedule.kind === 'interval') {
    const step = schedule.everyMs > 0 ? schedule.everyMs : MsPerMinute
    if (
      isPresent(schedule.startAt) &&
      Number.isFinite(schedule.startAt) &&
      schedule.startAt > fromMs
    )
      return schedule.startAt
    return fromMs + step
  }

  if (schedule.kind === 'rrule') return computeRRuleNextRunAt(schedule, fromMs)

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

/**
 * 归一化 RRULE body：去掉 `RRULE:` 前缀，要求单行，禁止 DTSTART/RDATE/EXDATE
 * （锚点用 startAt 单独存）。非法时抛错。供调度计算与 AI 生成校验共用。
 */
export function normalizeRRuleBody(value: string): string {
  const trimmed = value.trim()
  if (isBlank(trimmed)) throw new AppError('VALIDATION', 'RRULE 不能为空。')
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !isBlank(line))
  if (lines.length !== 1) {
    throw new AppError('VALIDATION', 'RRULE 必须是单行；DTSTART 用 startAt 单独存。')
  }
  const line = lines[0]!
  if (/^(DTSTART|RDATE|EXDATE)/i.test(line)) {
    throw new AppError('VALIDATION', 'RRULE 不得包含 DTSTART/RDATE/EXDATE。')
  }
  return line.replace(/^RRULE:/i, '').trim()
}

/** 校验时区字符串；非法抛错。 */
export function assertValidTimezone(timezone: string): void {
  const tz = timezone.trim()
  if (isBlank(tz)) throw new AppError('VALIDATION', '时区不能为空。')
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(tz)
  } catch (error) {
    throw new AppError('VALIDATION', `非法时区：${timezone}`, error)
  }
}

function computeRRuleNextRunAt(
  schedule: ScheduledTaskRRuleSchedule,
  fromMs: number
): Nullable<number> {
  const timezone = schedule.timezone.trim()
  let body: string
  try {
    assertValidTimezone(timezone)
    body = normalizeRRuleBody(schedule.rrule)
  } catch {
    // arch-guard:silent-catch-ok 调度计算契约要求非法时区/RRULE 降级为 null。
    return null
  }

  // 在「浮动墙钟」空间里用 rrule 推算：把 epoch 按时区转成无时区墙钟后喂给
  // rrule；得到的 occurrence 再由 Temporal 落地到该时区的真实 epoch。
  const startFloating = epochMsToFloatingWallClockMs(schedule.startAt, timezone)
  // 锚点之前的 fromMs 应从锚点开始找；用 max 保证不会早于 startAt。
  const fromFloating = epochMsToFloatingWallClockMs(Math.max(fromMs, schedule.startAt), timezone)

  let rule: ReturnType<typeof rrule.rrulestr>
  try {
    rule = rrule.rrulestr(`RRULE:${body}`, { dtstart: new Date(startFloating) })
  } catch {
    // arch-guard:silent-catch-ok 调度计算契约要求无法解析的 RRULE 降级为 null。
    return null
  }

  let cursorFloating = fromFloating
  while (true) {
    const occurrence = rule.after(new Date(cursorFloating), false)
    if (!occurrence) return null
    const occurrenceFloating = occurrence.getTime()
    const resolved = floatingWallClockMsToEpochMs(occurrenceFloating, timezone)
    if (isPresent(resolved.epochMs)) {
      const { epochMs } = resolved
      if (isPresent(schedule.endAt) && epochMs > schedule.endAt) return null
      if (epochMs > fromMs) return epochMs
      // 区域校正后落到了 fromMs 之前/相等（DST 边界）；推进游标继续找。
    }
    if (resolved.nextCursorFloatingMs <= cursorFloating) return null
    cursorFloating = resolved.nextCursorFloatingMs
  }
}

function epochMsToFloatingWallClockMs(epochMs: number, timezone: string): number {
  return zonedDateTimeToFloatingWallClockMs(
    Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(timezone)
  )
}

function floatingWallClockMsToEpochMs(
  floatingMs: number,
  timezone: string
): { epochMs: Nullable<number>; nextCursorFloatingMs: number } {
  const parts = floatingWallClockMsToParts(floatingMs)
  const zoned = Temporal.ZonedDateTime.from(
    {
      timeZone: timezone,
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: parts.hour,
      minute: parts.minute,
      second: parts.second,
      millisecond: parts.millisecond,
    },
    { disambiguation: 'compatible' }
  )
  const resolvedFloatingMs = zonedDateTimeToFloatingWallClockMs(zoned)
  if (resolvedFloatingMs !== floatingMs)
    return { epochMs: null, nextCursorFloatingMs: resolvedFloatingMs }
  return { epochMs: zoned.epochMilliseconds, nextCursorFloatingMs: floatingMs }
}

function zonedDateTimeToFloatingWallClockMs(zoned: Temporal.ZonedDateTime): number {
  return Date.UTC(
    zoned.year,
    zoned.month - 1,
    zoned.day,
    zoned.hour,
    zoned.minute,
    zoned.second,
    zoned.millisecond
  )
}

function floatingWallClockMsToParts(ms: number): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  millisecond: number
} {
  const date = new Date(ms)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds(),
  }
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
