/**
 * 定时任务 schedule 的纯函数转换层。
 *
 * 把 {@link ScheduledTaskSchedule} 与「表单字段」之间互相转换，并生成人类可读摘要。
 * 全部为纯函数，便于在 src/test/renderer 下脱离 React 单测。
 */
import { RRule } from 'rrule'

import type { ScheduledTaskProposal, ScheduledTaskSchedule } from '@velaros/core/types'

/** 表单里 schedule 的三种模式。rrule 由自然语言生成或直接给出，表达力最强。 */
export type ScheduleFormKind = 'interval' | 'daily' | 'rrule'

/** 表单可编辑的 schedule 草稿状态。 */
export interface ScheduleFormDraft {
  kind: ScheduleFormKind
  /** interval 模式：间隔分钟数（>=1）。 */
  intervalMinutes: number
  /** daily 模式：本地时间小时（0–23）。 */
  dailyHour: number
  /** daily 模式：本地时间分钟（0–59）。 */
  dailyMinute: number
  /** rrule 模式：RRULE body（不含 RRULE: 前缀）。 */
  rrule: string
  /** rrule 模式：解释墙钟时间的 IANA 时区。 */
  timezone: string
  /** rrule 模式：人类可读描述（生成结果展示用，可为空）。 */
  rruleDescription: string
  /** rrule 模式：起算锚点（毫秒）；保留既有任务的 startAt，新建时为 null→运行时取 now。 */
  rruleStartAt: Nullable<number>
  /** rrule 模式：结束时间（毫秒，含）；null 表示不限制。需晚于 startAt。 */
  rruleEndAt: Nullable<number>
}

export const MinIntervalMinutes = 1
const MinutesPerHour = 60
const HoursPerDay = 24

/** 解析宿主时区，失败回退 UTC。 */
export function resolveHostTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** 常用时区候选；UI 下拉用，会与宿主时区合并去重。 */
export const CommonTimezones = ['Asia/Shanghai', 'America/Los_Angeles', 'Europe/London', 'UTC']

/** 去掉 `RRULE:` 前缀并裁剪首尾空白。 */
export function stripRRulePrefix(value: string): string {
  return value.trim().replace(/^RRULE:/i, '').trim()
}

/**
 * 客户端语法校验 RRULE body（不含 `RRULE:` 前缀）。
 *
 * 仅做可解析性检查，供输入框即时显示「有效/无效」状态；时区语义仍以主进程
 * {@link computeNextRunAt} 为准。空串视为无效（未填写）。
 */
export function isValidRRuleBody(value: string): boolean {
  const normalized = stripRRulePrefix(value)
  if (normalized.isBlank) return false
  try {
    RRule.fromString(normalized)
    return true
  } catch {
    return false
  }
}

/** 毫秒时间戳 → `<input type="datetime-local">` 的值（宿主本地墙钟，YYYY-MM-DDTHH:mm）。 */
export function timestampToDateTimeLocal(ts: Nullable<number>): string {
  if (!isPresent(ts) || !Number.isFinite(ts)) return ''
  const date = new Date(ts)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`
}

/** `<input type="datetime-local">` 的值 → 毫秒时间戳（宿主本地墙钟）；空/非法返回 null。 */
export function dateTimeLocalToTimestamp(value: string): Nullable<number> {
  if (value.isBlank) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

/** schedule 转换为表单草稿；非法/越界值会被夹紧到合法范围。 */
export function scheduleToFormDraft(schedule: ScheduledTaskSchedule): ScheduleFormDraft {
  const base = defaultScheduleFormDraft()
  if (schedule.kind === 'interval') {
    const minutes = Math.max(MinIntervalMinutes, Math.round(schedule.everyMs / 60_000))
    return { ...base, kind: 'interval', intervalMinutes: minutes }
  }
  if (schedule.kind === 'rrule') return {
      ...base,
      kind: 'rrule',
      rrule: schedule.rrule,
      timezone: schedule.timezone || base.timezone,
      rruleDescription: schedule.description ?? '',
      rruleStartAt: schedule.startAt,
      rruleEndAt: schedule.endAt ?? null,
    }
  const clampedMinuteOfDay = clamp(schedule.minuteOfDay, 0, HoursPerDay * MinutesPerHour - 1)
  return {
    ...base,
    kind: 'daily',
    dailyHour: Math.floor(clampedMinuteOfDay / MinutesPerHour),
    dailyMinute: clampedMinuteOfDay % MinutesPerHour,
  }
}

/** 新建表单的默认草稿：每天 09:00。 */
export function defaultScheduleFormDraft(): ScheduleFormDraft {
  return {
    kind: 'daily',
    intervalMinutes: 30,
    dailyHour: 9,
    dailyMinute: 0,
    rrule: '',
    timezone: resolveHostTimezone(),
    rruleDescription: '',
    rruleStartAt: null,
    rruleEndAt: null,
  }
}

/**
 * rrule 模式草稿是否可提交：RRULE 必须语法有效，且若设置了结束时间需晚于开始时间。
 * 非 rrule 模式（每日/间隔）始终可提交。
 */
export function isScheduleDraftSubmittable(draft: ScheduleFormDraft): boolean {
  if (draft.kind !== 'rrule') return true
  if (!isValidRRuleBody(draft.rrule)) return false
  if (isPresent(draft.rruleEndAt)) {
    const startAt = draft.rruleStartAt ?? Date.now()
    if (draft.rruleEndAt <= startAt) return false
  }
  return true
}

/**
 * 把模型提议（{@link ScheduledTaskProposal}）映射为初始表单草稿 + 自然语言预填值。
 *
 * - 给了 rrule：直接进入 rrule 模式并填入该规则。
 * - 只给了 scheduleText：进入 rrule 模式，把文字预填到「用文字描述」输入框，
 *   等待用户点「生成」转成 RRULE（不替用户隐式调用模型）。
 * - 都没给：回退默认每日草稿。
 */
export function proposalToScheduleDraft(proposal: ScheduledTaskProposal): {
  draft: ScheduleFormDraft
  initialNlInput: string
} {
  const base = defaultScheduleFormDraft()
  const timezone = proposal.timezone?.trim() || base.timezone
  if (!proposal.rrule?.trim().isBlank) return {
      draft: { ...base, kind: 'rrule', rrule: proposal.rrule!.trim(), timezone },
      initialNlInput: proposal.scheduleText?.trim() ?? '',
    }
  if (!proposal.scheduleText?.trim().isBlank) return {
      draft: { ...base, kind: 'rrule', timezone },
      initialNlInput: proposal.scheduleText!.trim(),
    }
  return { draft: base, initialNlInput: '' }
}

/** 表单草稿转换为持久化 schedule；调用方负责保证草稿数值已校验。 */
export function formDraftToSchedule(draft: ScheduleFormDraft): ScheduledTaskSchedule {
  if (draft.kind === 'interval') {
    const minutes = Math.max(MinIntervalMinutes, Math.round(draft.intervalMinutes))
    return { kind: 'interval', everyMs: minutes * 60_000 }
  }
  if (draft.kind === 'rrule') return {
      kind: 'rrule',
      rrule: stripRRulePrefix(draft.rrule),
      timezone: draft.timezone.trim() || resolveHostTimezone(),
      // 保留既有任务锚点；新建（null）时用 now，运行时按规则推算下一次触发。
      startAt: draft.rruleStartAt ?? Date.now(),
      endAt: draft.rruleEndAt ?? null,
      description: draft.rruleDescription.trim() || undefined,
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
