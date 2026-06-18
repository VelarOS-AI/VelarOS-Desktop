import { rrulestr } from 'rrule'

import { AppError } from '@velaros/core/error'
import type {
  ScheduledTask,
  ScheduledTaskRRuleSchedule,
  ScheduledTaskSchedule,
} from '@velaros/core/types'

const MinutesPerDay = 24 * 60
const MsPerMinute = 60_000
const MsPerDay = MinutesPerDay * MsPerMinute
const MaxTzConversionAttempts = 4
const MaxRRuleCursorAttempts = 12

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/**
 * 计算严格晚于 `fromMs` 的下一次触发时间（毫秒）。纯函数，便于单测。
 *
 * - interval：`fromMs + everyMs`（everyMs 视为已校验为正）。
 * - daily：本地时间下一个 `minuteOfDay` 时刻；若今天的该时刻已 <= fromMs 则取明天。
 * - rrule：在 schedule.timezone 下推算 RRULE 的下一次触发；无未来触发/规则非法时返回 null。
 */
export function computeNextRunAt(
  schedule: ScheduledTaskSchedule,
  fromMs: number
): Nullable<number> {
  if (schedule.kind === 'interval') {
    const step = schedule.everyMs > 0 ? schedule.everyMs : MsPerMinute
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
  if (trimmed.isBlank) throw new AppError('VALIDATION', 'RRULE 不能为空。')
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !line.isBlank)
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
  if (tz.isBlank) throw new AppError('VALIDATION', '时区不能为空。')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0)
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
    return null
  }

  // 在「浮动墙钟」空间里用 rrule 推算：把 epoch 按时区取墙钟分量，作为 UTC 浮动日期喂给
  // rrule；得到的浮动 occurrence 的 UTC 分量即目标墙钟，再迭代校正回该时区的真实 epoch。
  const startFloating = partsToFloatingMs(getZonedParts(schedule.startAt, timezone))
  // 锚点之前的 fromMs 应从锚点开始找；用 max 保证不会早于 startAt。
  const fromFloating = partsToFloatingMs(
    getZonedParts(Math.max(fromMs, schedule.startAt), timezone)
  )

  let rule: ReturnType<typeof rrulestr>
  try {
    rule = rrulestr(`RRULE:${body}`, { dtstart: new Date(startFloating) })
  } catch {
    return null
  }

  let cursorFloating = fromFloating
  for (let attempt = 0; attempt < MaxRRuleCursorAttempts; attempt += 1) {
    const occurrence = rule.after(new Date(cursorFloating), false)
    if (!occurrence) return null
    const occurrenceFloating = occurrence.getTime()
    const epoch = zonedPartsToEpochMs(floatingMsToParts(occurrenceFloating), timezone)
    if (epoch !== null) {
      if (isPresent(schedule.endAt) && epoch > schedule.endAt) return null
      if (epoch > fromMs) return epoch
      // 区域校正后落到了 fromMs 之前/相等（DST 边界）；推进游标继续找。
    }
    cursorFloating = occurrenceFloating
  }
  return null
}

function partsToFloatingMs(parts: ZonedParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

function floatingMsToParts(ms: number): ZonedParts {
  const date = new Date(ms)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  }
}

const zonedFormatterCache = new Map<string, Intl.DateTimeFormat>()

function getZonedFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = zonedFormatterCache.get(timezone)
  if (cached) return cached
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  zonedFormatterCache.set(timezone, formatter)
  return formatter
}

const ZonedPartKeys = new Set<string>(['year', 'month', 'day', 'hour', 'minute', 'second'])

function getZonedParts(epochMs: number, timezone: string): ZonedParts {
  const values: Partial<Record<keyof ZonedParts, number>> = {}
  for (const part of getZonedFormatter(timezone).formatToParts(new Date(epochMs))) {
    if (ZonedPartKeys.has(part.type)) {
      values[part.type as keyof ZonedParts] = Number(part.value)
    }
  }
  return {
    year: values.year ?? 0,
    month: values.month ?? 0,
    day: values.day ?? 0,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  }
}

function sameParts(a: ZonedParts, b: ZonedParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  )
}

/** 把「某时区的墙钟分量」映射回真实 epoch；DST 不存在的本地时刻返回 null。 */
function zonedPartsToEpochMs(parts: ZonedParts, timezone: string): Nullable<number> {
  const targetFloating = partsToFloatingMs(parts)
  let epochMs = targetFloating
  for (let attempt = 0; attempt < MaxTzConversionAttempts; attempt += 1) {
    const diff = targetFloating - partsToFloatingMs(getZonedParts(epochMs, timezone))
    if (diff === 0) return epochMs
    epochMs += diff
  }
  return sameParts(getZonedParts(epochMs, timezone), parts) ? epochMs : null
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
