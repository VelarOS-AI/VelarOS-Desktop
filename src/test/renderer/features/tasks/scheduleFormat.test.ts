/**
 * @test-meta
 * title: 定时任务 schedule 表单转换
 * summary: 渲染层 · tasks：schedule 与表单草稿互转、HH:MM 渲染、时间戳格式化的纯逻辑。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  defaultScheduleFormDraft,
  formatTimestamp,
  formDraftToSchedule,
  minuteOfDayToTime,
  scheduleToFormDraft,
} from '../../../../renderer/src/features/tasks/models/scheduleFormat'

test('scheduleToFormDraft maps an interval schedule to minutes', () => {
  const draft = scheduleToFormDraft({ kind: 'interval', everyMs: 5 * 60_000 })
  assert.equal(draft.kind, 'interval')
  assert.equal(draft.intervalMinutes, 5)
})

test('scheduleToFormDraft maps a daily schedule to hour/minute', () => {
  const draft = scheduleToFormDraft({ kind: 'daily', minuteOfDay: 9 * 60 + 30 })
  assert.equal(draft.kind, 'daily')
  assert.equal(draft.dailyHour, 9)
  assert.equal(draft.dailyMinute, 30)
})

test('formDraftToSchedule round-trips an interval draft (clamped to >=1 minute)', () => {
  const schedule = formDraftToSchedule({
    kind: 'interval',
    intervalMinutes: 0,
    dailyHour: 9,
    dailyMinute: 0,
  })
  assert.deepEqual(schedule, { kind: 'interval', everyMs: 60_000 })
})

test('formDraftToSchedule clamps out-of-range daily time', () => {
  const schedule = formDraftToSchedule({
    kind: 'daily',
    intervalMinutes: 30,
    dailyHour: 30,
    dailyMinute: 99,
  })
  assert.deepEqual(schedule, { kind: 'daily', minuteOfDay: 23 * 60 + 59 })
})

test('defaultScheduleFormDraft is a daily 09:00 draft', () => {
  const draft = defaultScheduleFormDraft()
  assert.equal(draft.kind, 'daily')
  assert.equal(minuteOfDayToTime(draft.dailyHour * 60 + draft.dailyMinute), '09:00')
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
