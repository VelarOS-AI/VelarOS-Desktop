/**
 * @test-meta
 * title: 定时任务 schedule 表单转换
 * summary: 渲染层 · tasks：schedule 与表单草稿互转、HH:MM 渲染、时间戳格式化的纯逻辑。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ScheduleFormDraft } from '../../../../renderer/src/features/tasks/models/scheduleFormat'
import {
  dateTimeLocalToTimestamp,
  defaultScheduleFormDraft,
  formatTimestamp,
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  isValidRRuleBody,
  minuteOfDayToTime,
  scheduleToFormDraft,
  stripRRulePrefix,
  timestampToDateTimeLocal,
} from '../../../../renderer/src/features/tasks/models/scheduleFormat'

/** 构造一个完整草稿，覆盖默认字段后再套用 overrides。 */
function makeDraft(overrides: Partial<ScheduleFormDraft>): ScheduleFormDraft {
  return { ...defaultScheduleFormDraft(), ...overrides }
}

test('scheduleToFormDraft maps an interval schedule to minutes', () => {
  const draft = scheduleToFormDraft({ kind: 'interval', everyMs: 5 * 60_000, startAt: 1_234_000 })
  assert.equal(draft.kind, 'interval')
  assert.equal(draft.intervalMinutes, 5)
  assert.equal(draft.rruleStartAt, 1_234_000)
})

test('scheduleToFormDraft maps a daily schedule to hour/minute', () => {
  const draft = scheduleToFormDraft({ kind: 'daily', minuteOfDay: 9 * 60 + 30 })
  assert.equal(draft.kind, 'daily')
  assert.equal(draft.dailyHour, 9)
  assert.equal(draft.dailyMinute, 30)
})

test('formDraftToSchedule round-trips an interval draft (clamped to >=1 minute)', () => {
  const schedule = formDraftToSchedule(
    makeDraft({ kind: 'interval', intervalMinutes: 0, rruleStartAt: 1_234_000 })
  )
  assert.deepEqual(schedule, { kind: 'interval', everyMs: 60_000, startAt: 1_234_000 })
})

test('scheduleToFormDraft maps a legacy daily schedule to a dated start anchor', () => {
  const draft = scheduleToFormDraft({ kind: 'daily', minuteOfDay: 9 * 60 + 30 })
  assert.equal(draft.kind, 'daily')
  assert.equal(draft.dailyHour, 9)
  assert.equal(draft.dailyMinute, 30)
  assert.ok(isPresent(draft.rruleStartAt))
})

test('formDraftToSchedule builds an rrule schedule, preserving timezone and startAt', () => {
  const schedule = formDraftToSchedule(
    makeDraft({
      kind: 'rrule',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
      timezone: 'Asia/Shanghai',
      rruleDescription: '每个工作日早 9 点',
      rruleStartAt: 1_700_000_000_000,
    })
  )
  assert.equal(schedule.kind, 'rrule')
  if (schedule.kind === 'rrule') {
    assert.equal(schedule.rrule, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0')
    assert.equal(schedule.timezone, 'Asia/Shanghai')
    assert.equal(schedule.startAt, 1_700_000_000_000)
    assert.equal(schedule.description, '每个工作日早 9 点')
  }
})

test('scheduleToFormDraft maps a common daily rrule schedule back to the daily button draft', () => {
  const draft = scheduleToFormDraft({
    kind: 'rrule',
    rrule: 'FREQ=DAILY',
    timezone: 'Asia/Shanghai',
    startAt: 123,
    endAt: null,
    description: '每天',
  })
  assert.equal(draft.kind, 'daily')
  assert.equal(draft.rrule, 'FREQ=DAILY')
  assert.equal(draft.timezone, 'Asia/Shanghai')
  assert.equal(draft.rruleStartAt, 123)
  assert.equal(draft.rruleDescription, '每天')
})

test('isScheduleDraftSubmittable rejects an empty rrule but accepts presets', () => {
  assert.equal(isScheduleDraftSubmittable(makeDraft({ kind: 'rrule', rrule: '' })), false)
  assert.equal(isScheduleDraftSubmittable(makeDraft({ kind: 'rrule', rrule: 'FREQ=DAILY' })), true)
  assert.equal(isScheduleDraftSubmittable(makeDraft({ kind: 'daily' })), true)
})

test('defaultScheduleFormDraft is a daily 09:00 draft', () => {
  const draft = defaultScheduleFormDraft()
  assert.equal(draft.kind, 'daily')
  assert.equal(minuteOfDayToTime(draft.dailyHour * 60 + draft.dailyMinute), '09:00')
  assert.ok(isPresent(draft.rruleStartAt))
})

test('formDraftToSchedule maps common frequency buttons to rrule presets with anchors', () => {
  const startAt = new Date(2026, 6, 4, 9, 0).getTime()
  const endAt = new Date(2026, 6, 31, 18, 0).getTime()

  const cases: Array<[ScheduleFormDraft['kind'], string]> = [
    ['once', 'FREQ=DAILY;COUNT=1'],
    ['daily', 'FREQ=DAILY'],
    ['weekday', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'],
    ['weekly', 'FREQ=WEEKLY'],
    ['monthly', 'FREQ=MONTHLY'],
  ]

  for (const [kind, expectedRRule] of cases) {
    const schedule = formDraftToSchedule(
      makeDraft({
        kind,
        timezone: 'Asia/Shanghai',
        rruleStartAt: startAt,
        rruleEndAt: endAt,
      })
    )

    assert.equal(schedule.kind, 'rrule')
    if (schedule.kind === 'rrule') {
      assert.equal(schedule.rrule, expectedRRule)
      assert.equal(schedule.timezone, 'Asia/Shanghai')
      assert.equal(schedule.startAt, startAt)
      assert.equal(schedule.endAt, null)
    }
  }
})

test('minuteOfDayToTime renders zero-padded HH:MM and clamps overflow', () => {
  assert.equal(minuteOfDayToTime(0), '00:00')
  assert.equal(minuteOfDayToTime(75), '01:15')
  assert.equal(minuteOfDayToTime(24 * 60), '23:59')
})

test('formatTimestamp returns an em dash for null/invalid timestamps', () => {
  assert.equal(formatTimestamp(null), '—')
  assert.equal(formatTimestamp(Number.NaN), '—')
})

test('isValidRRuleBody accepts valid bodies (with or without prefix) and rejects junk', () => {
  assert.equal(isValidRRuleBody('FREQ=DAILY'), true)
  assert.equal(isValidRRuleBody('RRULE:FREQ=WEEKLY;BYDAY=MO,FR'), true)
  assert.equal(isValidRRuleBody(''), false)
  assert.equal(isValidRRuleBody('   '), false)
  assert.equal(isValidRRuleBody('not a rule'), false)
})

test('stripRRulePrefix removes the RRULE: prefix and trims', () => {
  assert.equal(stripRRulePrefix('  RRULE:FREQ=DAILY '), 'FREQ=DAILY')
  assert.equal(stripRRulePrefix('FREQ=DAILY'), 'FREQ=DAILY')
})

test('datetime-local <-> timestamp round-trips to minute precision', () => {
  const local = '2026-03-15T08:30'
  const ts = dateTimeLocalToTimestamp(local)
  assert.ok(isPresent(ts))
  assert.equal(timestampToDateTimeLocal(ts), local)
  assert.equal(dateTimeLocalToTimestamp(''), null)
  assert.equal(timestampToDateTimeLocal(null), '')
})

test('formDraftToSchedule carries rruleEndAt through and strips the rrule prefix', () => {
  const schedule = formDraftToSchedule(
    makeDraft({
      kind: 'rrule',
      rrule: 'RRULE:FREQ=DAILY',
      rruleStartAt: 1_700_000_000_000,
      rruleEndAt: 1_700_000_000_000 + 86_400_000,
    })
  )
  assert.equal(schedule.kind, 'rrule')
  if (schedule.kind === 'rrule') {
    assert.equal(schedule.rrule, 'FREQ=DAILY')
    assert.equal(schedule.endAt, 1_700_000_000_000 + 86_400_000)
  }
})

test('isScheduleDraftSubmittable rejects invalid rrule and end<=start', () => {
  assert.equal(isScheduleDraftSubmittable(makeDraft({ kind: 'rrule', rrule: 'garbage' })), false)
  assert.equal(
    isScheduleDraftSubmittable(
      makeDraft({
        kind: 'rrule',
        rrule: 'FREQ=DAILY',
        rruleStartAt: 2_000,
        rruleEndAt: 1_000,
      })
    ),
    false
  )
  assert.equal(
    isScheduleDraftSubmittable(
      makeDraft({
        kind: 'rrule',
        rrule: 'FREQ=DAILY',
        rruleStartAt: 1_000,
        rruleEndAt: 2_000,
      })
    ),
    true
  )
})

test('isScheduleDraftSubmittable ignores hidden rruleEndAt for common presets', () => {
  assert.equal(
    isScheduleDraftSubmittable(
      makeDraft({
        kind: 'weekly',
        rruleStartAt: 2_000,
        rruleEndAt: 1_000,
      })
    ),
    true
  )
})
