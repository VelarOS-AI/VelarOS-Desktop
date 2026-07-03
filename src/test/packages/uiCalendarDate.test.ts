/**
 * @test-meta
 * title: UI 日历日期工具
 * summary: 组件包 · 表单：本地日期时间字符串转换的纯逻辑。
 * area: packages
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  calendarDateTimeToTimestamp,
  calendarDateValueToDate,
  dateToCalendarDateValue,
  dateToCalendarMonthValue,
  formatCalendarDateDisplay,
  formatCalendarDateTimeDisplay,
  getCalendarMonthValue,
  timestampToCalendarDateValue,
  timestampToCalendarTimeValue,
} from '../../../packages/ui/src/primitives/forms/calendarDate'

test('calendar date display and local timestamp conversion stay minute-precise', () => {
  assert.equal(formatCalendarDateDisplay('2026-07-03'), '2026年07月03日')
  assert.equal(formatCalendarDateDisplay(null), '')
  assert.equal(formatCalendarDateTimeDisplay('2026-07-03', '09:05'), '2026年07月03日 09:05')
  assert.equal(formatCalendarDateTimeDisplay('2026-07-03', ''), '2026年07月03日')

  const timestamp = calendarDateTimeToTimestamp('2026-07-03', '09:05')
  assert.notEqual(timestamp, null)
  assert.equal(timestampToCalendarDateValue(timestamp), '2026-07-03')
  assert.equal(timestampToCalendarTimeValue(timestamp), '09:05')

  assert.equal(calendarDateTimeToTimestamp('', '09:05'), null)
  assert.equal(calendarDateTimeToTimestamp('2026-02-31', '09:05'), null)
  assert.equal(calendarDateTimeToTimestamp('2026-07-03', '25:00'), null)
})

test('calendar date values convert to local dates without depending on calendar grid code', () => {
  const date = calendarDateValueToDate('2026-07-03')

  assert.ok(date)
  assert.equal(date.getFullYear(), 2026)
  assert.equal(date.getMonth(), 6)
  assert.equal(date.getDate(), 3)
  assert.equal(dateToCalendarDateValue(date), '2026-07-03')
  assert.equal(dateToCalendarMonthValue(date), '2026-07-01')
  assert.equal(getCalendarMonthValue('2026-07-03'), '2026-07-01')
  assert.equal(calendarDateValueToDate('2026-02-31'), null)
})
